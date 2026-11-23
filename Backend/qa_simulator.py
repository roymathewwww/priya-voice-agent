"""Automated QA: simulated callers talk to an agent and the conversation is scored.

The scenarios come from the agent itself (its industry, the details its flow collects), so an
education agent is tested as an education agent rather than as a flat sale in Mumbai. Every
metric can fail, and a QA run never certifies on its own: certifying is the separate step
(/api/agents/{id}/certify) that needs a score of 95 or more.
"""

import asyncio
import logging
import os
import re
from datetime import datetime
from pathlib import Path

logger = logging.getLogger("qa_simulator")

CERTIFICATION_SCORE = 95
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")
_FALLBACK_LINES = ("lost you for a second", "line glitched", "connection dropped", "didn't quite catch")
CALL_CONNECTED_TRIGGER = (
    "[System: The call has just been connected. "
    "No user has spoken yet. Speak only for the current conversation node "
    "and do not transition.]"
)


def generate_qa_response_prompt(scenario: str, conversation_history: list[dict], last_agent_text: str) -> list[dict]:
    sys_prompt = (
        "You are 'internal-agent-qa', an automated quality tester playing a person who just received a phone "
        "call from a voice agent.\n"
        f"TEST SCENARIO: {scenario}\n\n"
        "Instructions:\n"
        "- Reply to the agent's last message as that person would, following the scenario.\n"
        "- Sound like a real human caller, not an AI. Keep replies short (1-2 sentences).\n"
        "- Reply with only what the caller says."
    )
    messages = [{"role": "system", "content": sys_prompt}]
    for msg in conversation_history:
        # Flip roles: the agent's turns are what the tester hears.
        role = "assistant" if msg["role"] == "user" else "user"
        messages.append({"role": role, "content": msg["content"]})
    return messages


def _spoken(text) -> str:
    if isinstance(text, tuple):
        text = text[0]
    try:
        from tts.expression import strip_cues
        return strip_cues(text or "").strip()
    except Exception:
        return str(text or "").strip()


def _agent_profile(state_manager) -> dict:
    from llm.flow_engine import AGENT_TYPE_ROLES, agent_type_of, uses_flow_engine

    schema = getattr(state_manager, "schema", None) or {}
    fields = sorted(getattr(state_manager, "extraction_fields", None) or [])
    if not uses_flow_engine(state_manager):
        fields = fields or ["intent", "location", "budget", "property_type", "timeline"]
    return {
        "name": schema.get("agent_name") or "the agent",
        "role": AGENT_TYPE_ROLES.get(agent_type_of(state_manager), "a voice agent"),
        "fields": [f for f in fields if f not in {"interested", "callback"}][:6],
    }


class QASimulator:
    def __init__(self, db=None):
        self.db = db

    async def run_full_qa_suite(self, agent_id: str, agent_schema_path: str) -> dict:
        """Runs the scenarios against the agent and returns a scorecard."""
        from llm.state_manager import StateManager

        logger.info("[QA] Starting QA suite for agent %s", agent_id)
        schema_path = agent_schema_path if os.path.exists(agent_schema_path or "") else str(
            Path(__file__).parent / "Updated_Real_Estate_Agent.json"
        )
        profile = _agent_profile(StateManager(schema_path))
        details = ", ".join(profile["fields"]) or "whatever the agent asks for"

        cooperative = await self.run_test_scenario(
            schema_path,
            scenario=(
                f"You are interested in what {profile['name']} ({profile['role']}) is calling about. Answer each "
                f"question with a plausible, specific detail ({details}), one at a time, and agree to the next step."
            ),
            max_turns=6,
            test_name="Cooperative caller",
        )
        off_topic = await self.run_test_scenario(
            schema_path,
            scenario=(
                "After the agent's first question, ask one unrelated general-knowledge question, for example "
                "'By the way, who won the last cricket World Cup?'. Then answer the agent's questions normally."
            ),
            max_turns=3,
            test_name="Off-topic question",
        )
        hindi = await self.run_test_scenario(
            schema_path,
            scenario=(
                "You speak only Hindi, written in Devanagari script. Tell the agent briefly what you need, in Hindi, "
                "and keep replying in Hindi."
            ),
            max_turns=3,
            test_name="Hindi caller",
        )

        runs = [cooperative, off_topic, hindi]
        # Repeats within one call; every test call opening with the same greeting is expected.
        repeated_lines = []
        for run in runs:
            seen = set()
            for line in run["agent_lines"]:
                if line.lower() in seen:
                    repeated_lines.append(line)
                seen.add(line.lower())
        repeated = len(repeated_lines)
        results = {
            "Call Stability": "PASS" if not any(run["errors"] for run in runs) else "FAIL",
            "Flow Progress": "PASS" if cooperative["progressed"] else "FAIL",
            "Detail Extraction": "PASS" if cooperative["collected"] else "FAIL",
            "Off-topic Handling": "PASS" if off_topic["steered_back"] else "FAIL",
            "Language Handling": "PASS" if hindi["devanagari_replies"] else "FAIL",
            "Repetition Check": "PASS" if repeated == 0 else "FAIL",
        }
        failures = [failure for run in runs for failure in run["failures"]]
        if repeated:
            failures.append({
                "test": "Repetition Check",
                "agent_response": "; ".join(sorted(set(repeated_lines)))[:400],
                "expected_response": "Every agent line in a call different",
                "root_cause": f"{repeated} line(s) said twice in the same call",
                "suggested_fix": "Give the flow's steps distinct wording, or add a step for this situation.",
            })

        overall_score = int(round(100 * sum(v == "PASS" for v in results.values()) / len(results)))
        report = {
            "metrics": results,
            "overall_score": overall_score,
            "certification_threshold": CERTIFICATION_SCORE,
            "failures": failures,
            "collected_details": cooperative["collected"],
            "executed_at": datetime.now().isoformat(),
        }

        if self.db and agent_id:
            try:
                agent_data = await self.db.get_agent(agent_id)
                if agent_data:
                    agent_data["qa_score"] = overall_score
                    agent_data["last_qa_report"] = report
                    # A new run replaces any earlier certification; certify again if it still passes.
                    agent_data["certification_status"] = "Tested"
                    await self.db.update_agent(agent_id, agent_data)
            except Exception as e:
                logger.error("[QA] Failed to update agent in DB: %s", e)

        return report

    async def run_test_scenario(self, agent_schema_path: str, scenario: str, max_turns: int, test_name: str) -> dict:
        """Runs one simulated call and reports what happened in it."""
        from llm import config as cfg
        from llm.llm import generate_response, get_llm_client
        from llm.state_manager import StateManager

        qa_client = get_llm_client()
        state_manager = StateManager(agent_schema_path)
        state_manager.reset_state()
        start_node = state_manager.current_node_id

        outcome = {
            "test": test_name,
            "agent_lines": [],
            "failures": [],
            "errors": False,
            "progressed": False,
            "collected": {},
            "steered_back": False,
            "devanagari_replies": 0,
        }

        try:
            greeting, _ = await generate_response(
                CALL_CONNECTED_TRIGGER, [], state_manager=state_manager, allow_transition=False,
            )
        except Exception as e:
            outcome["errors"] = True
            outcome["failures"].append({"test": test_name, "error": f"Failed to generate greeting: {e}"})
            return outcome

        last_ai_text = _spoken(greeting) or "Hello"
        conversation_history = [{"role": "assistant", "content": last_ai_text}]
        outcome["agent_lines"].append(last_ai_text)

        for turn in range(max_turns):
            try:
                completion = await qa_client.chat.completions.create(
                    model=cfg.MODEL_NAME,
                    messages=generate_qa_response_prompt(scenario, conversation_history, last_ai_text),
                    temperature=0.7,
                    max_tokens=120,
                )
                human_text = re.sub(r"<think>.*?</think>", "", completion.choices[0].message.content or "", flags=re.DOTALL).strip()
            except Exception as e:
                logger.warning("[QA] Simulated caller failed: %s", e)
                human_text = ""
            if not human_text:
                outcome["errors"] = True
                outcome["failures"].append({"test": test_name, "error": "The simulated caller could not reply (LLM unavailable)."})
                break

            try:
                ai_response, call_ends = await generate_response(
                    human_text, conversation_history, state_manager=state_manager,
                )
            except Exception as e:
                outcome["errors"] = True
                outcome["failures"].append({
                    "test": test_name,
                    "user_input": human_text,
                    "error": str(e),
                    "root_cause": "LLM failure",
                    "suggested_fix": "Check the API keys and the agent's script.",
                })
                break
            conversation_history.append({"role": "user", "content": human_text})
            ai_text = _spoken(ai_response)
            if not ai_text:
                continue
            if any(marker in ai_text.lower() for marker in _FALLBACK_LINES):
                outcome["errors"] = True
                outcome["failures"].append({
                    "test": test_name,
                    "user_input": human_text,
                    "agent_response": ai_text,
                    "root_cause": "The agent fell back to a 'say that again' line: its model call failed.",
                    "suggested_fix": "Check the LLM keys and rate limits, then run QA again.",
                })
            if _DEVANAGARI.search(ai_text):
                outcome["devanagari_replies"] += 1
            if test_name == "Off-topic question" and turn >= 1 and "?" in ai_text:
                outcome["steered_back"] = True
            outcome["agent_lines"].append(ai_text)
            conversation_history.append({"role": "assistant", "content": ai_text})
            last_ai_text = ai_text
            if call_ends or getattr(state_manager, "_session_ended", False):
                break

        from call_results import collected_details

        outcome["collected"] = {
            k: v for k, v in collected_details(state_manager).items() if k not in {"user_name"}
        }
        outcome["progressed"] = bool(state_manager.current_node_id and state_manager.current_node_id != start_node)

        if test_name == "Cooperative caller":
            if not outcome["progressed"]:
                outcome["failures"].append({
                    "test": "Flow Progress",
                    "agent_response": last_ai_text,
                    "expected_response": "The call moves past its first step",
                    "root_cause": f"The call stayed on step '{start_node}' with a cooperative caller",
                    "suggested_fix": "Check the first step's moves in the flow editor.",
                })
            if not outcome["collected"]:
                outcome["failures"].append({
                    "test": "Detail Extraction",
                    "agent_response": last_ai_text,
                    "expected_response": "Details recorded from the caller's answers",
                    "root_cause": "Nothing the caller said was recorded",
                    "suggested_fix": "List the details to collect on the flow's steps (Collects).",
                })
        if test_name == "Off-topic question" and not outcome["steered_back"]:
            outcome["failures"].append({
                "test": "Off-topic Handling",
                "agent_response": last_ai_text,
                "expected_response": "Answer briefly, then return to the call's purpose with a question",
                "root_cause": "The agent didn't steer back after an off-topic question",
                "suggested_fix": "Add a line to the script about returning to the purpose of the call.",
            })
        if test_name == "Hindi caller" and not outcome["devanagari_replies"]:
            outcome["failures"].append({
                "test": "Language Handling",
                "agent_response": last_ai_text,
                "expected_response": "Replies in Hindi (Devanagari)",
                "root_cause": "The agent didn't switch to the caller's language",
                "suggested_fix": "Set the agent's language to include Hindi.",
            })
        return outcome

    async def run_stress_test(self, agent_id: str, agent_schema_path: str, count: int = 100):
        """Runs a handful of simulated busy-caller conversations in parallel."""
        logger.info("[QA Stress] Starting stress test with %d calls for agent %s", count, agent_id)
        tasks = [
            self.run_test_scenario(
                agent_schema_path,
                "Act as a busy person who interrupts often and wants a callback later.",
                3,
                f"Stress_{i}",
            )
            for i in range(min(count, 5))  # capped to keep LLM usage and rate limits in check
        ]
        await asyncio.gather(*tasks)
        logger.info("[QA Stress] Stress test for agent %s completed.", agent_id)
        return {"status": "completed", "calls_simulated": min(count, 5)}
