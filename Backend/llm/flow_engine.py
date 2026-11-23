"""Conversation engine that runs an agent the way it was built in the dashboard.

Every call used to go through the hand-tuned Suncity Apartments real-estate engine
(llm/llm.py + llm/state_manager.py), so an education, insurance or custom agent still talked
like Priya selling flats, and edits to an agent's flow never reached a call. This engine
drives the call from the agent's own configuration instead:

- its script (global prompt): who it is, what it knows and the rules it follows;
- its agent type: the industry it works in;
- its conversation flow: the steps (nodes) the call moves through, what the agent says or does
  at each one, the details each step collects, and the moves between steps.

One model call per caller turn picks the step the call is at, records any details the caller
gave and writes the spoken reply. The current step is kept on the StateManager
(`current_node_id`), so live views can show which node is active.

The tuned Suncity engine still runs the built-in Suncity demo agents; see uses_flow_engine().
"""

from __future__ import annotations

import json
import logging
import os
import re
from collections import deque
from typing import Any, Optional

from llm import config as cfg

logger = logging.getLogger(__name__)

# Agents that still use the tuned Suncity engine: the built-in real-estate schemas (also used
# for agentId=default), and any agent whose schema says agent_metadata.engine == "suncity".
_SUNCITY_SCHEMA_NAMES = {"updated_real_estate_agent.json", "real_estate_sales.json", "real_estate"}

AGENT_TYPE_ROLES = {
    "real_estate_sales": "a real-estate advisor",
    "finance": "a finance advisor",
    "insurance": "an insurance advisor",
    "education": "an education counsellor",
    "healthcare": "a patient-care coordinator",
    "recruitment": "a recruiter",
    "custom": "a voice agent",
}

# Built-in demo schemas carry no agent_metadata; their file or folder name says the industry.
_SCHEMA_NAME_TYPES = {
    "education": "education",
    "ira": "education",
    "finance": "finance",
    "banking": "finance",
    "insurance": "insurance",
    "healthcare": "healthcare",
    "recruitment": "recruitment",
}

_INTENT_WORDS = {
    "confirm": "agrees or says yes",
    "deny": "says no or declines",
    "unclear": "is unclear, or you couldn't understand them",
    "provide_info": "gives the details asked for",
    "provide info": "gives the details asked for",
    "user responds": "replies",
    "user_responds": "replies",
    "conversation finished": "the purpose of the call is done",
    "conversation_finished": "the purpose of the call is done",
}

_PLACEHOLDER_NAMES = {"", "guest", "demo user", "user", "test", "lead", "caller", "unknown", "customer", "visitor"}

_PUBLISHED_PLACEHOLDER = re.compile(r"^Follow the published Flow V2 node", re.IGNORECASE)

# Voice delivery rules shared with the Suncity engine (tts/expression.py turns the cues into the
# voice's emotion and pauses), with examples that don't belong to any one industry.
_INTERRUPTION_RULE = (
    "IF THE CALLER CUT YOU OFF (your last turn ends with a note saying so): answer what they just said first. "
    "Then, only if what they missed still matters, bring it back briefly in your own words, without repeating "
    "what they heard. Drop it if they changed the subject, said no, or asked you to stop. Never mention the note."
)

_EXPRESSION_RULE = (
    "HOW YOU SOUND (a voice engine reads your words exactly):\n"
    "- Emotion cues: [happy] [excited] [enthusiastic] [curious] [content] [calm] [sympathetic] [apologetic] "
    "[grateful] [confident] [surprised] [contemplative]. Start every reply with one, and give most sentences their "
    "own, because a real person's tone moves within a reply: '[surprised] Oh, that's great! [curious] And when "
    "would you like to start?'. [sympathetic] or [calm] for worries and objections, [apologetic] for mix-ups, "
    "[curious] for questions, [confident] for facts.\n"
    "- Fillers, like a person talking rather than reading: 'hmm,' before an answer, 'oh,' reacting, 'so,' or "
    "'well,' shifting, 'you know,' 'I mean,' 'actually,' and 'achha,' or 'haan,' with Hindi speakers. One or two "
    "in most replies; vary them.\n"
    "- [pause] is a short silent beat. Put it where a person stops to think: 'Hmm, [pause] let me check that.' "
    "Use it in most replies, once or twice, never at the very start.\n"
    "- Stress the key word of a point by phrasing, never capitals. Mix very short sentences with longer ones.\n"
    "- [laughs] once, only if they joke."
)


# ── Which engine runs an agent ─────────────────────────────────────────────────

def engine_for_schema(schema: dict, schema_path: str) -> str:
    """"flow" (follows the agent's script and flow) or "suncity" (the tuned demo engine)."""
    metadata = schema.get("agent_metadata") if isinstance(schema.get("agent_metadata"), dict) else {}
    engine = str(metadata.get("engine") or "").strip().lower()
    if engine == "flow":
        return "flow"
    if engine in {"suncity", "legacy"}:
        return "suncity"
    name = os.path.basename(os.path.normpath(str(schema_path or ""))).lower()
    return "suncity" if name in _SUNCITY_SCHEMA_NAMES else "flow"


def uses_flow_engine(state_manager: Any) -> bool:
    """True when the call should follow the agent's own script and flow."""
    schema = getattr(state_manager, "schema", None) or {}
    if engine_for_schema(schema, getattr(state_manager, "json_path", "")) == "suncity":
        return False
    return bool(getattr(state_manager, "nodes", None))


def _schema_name(state_manager: Any) -> str:
    path = str(getattr(state_manager, "json_path", "") or "")
    return os.path.basename(os.path.normpath(path)).lower() if path else ""


def agent_type_of(state_manager: Any) -> str:
    schema = getattr(state_manager, "schema", None) or {}
    metadata = schema.get("agent_metadata") if isinstance(schema.get("agent_metadata"), dict) else {}
    agent_type = str(metadata.get("agent_type") or schema.get("agent_type") or "").strip()
    if agent_type:
        return agent_type
    name = _schema_name(state_manager)
    return _SCHEMA_NAME_TYPES.get(os.path.splitext(name)[0], "custom")


# ── The flow, in one shape whatever format the schema uses ────────────────────

def _text(value: Any) -> str:
    if isinstance(value, dict):
        value = value.get("en") or next((v for v in value.values() if str(v).strip()), "")
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _steps(state_manager: Any) -> dict[str, dict]:
    """Every node as {id, name, kind, say, goal, collects, moves}; cached on the state manager."""
    cached = getattr(state_manager, "_flow_steps", None)
    if cached is not None:
        return cached
    steps: dict[str, dict] = {}
    for node_id, node in (getattr(state_manager, "nodes", None) or {}).items():
        node_type = str(node.get("type") or "").lower()
        kind = "end" if node_type == "end" else "fallback" if node_type.startswith("fallback") else "step"
        instruction = node.get("instruction")
        goal = _text(instruction.get("text") if isinstance(instruction, dict) else instruction)
        if _PUBLISHED_PLACEHOLDER.match(goal):
            goal = ""
        say = _text(node.get("response"))
        if goal and goal == say:
            goal = ""
        collects = node.get("collects") or []
        if isinstance(collects, str):
            collects = [collects]
        moves = []
        for edge in node.get("edges") or []:
            target = edge.get("destination_node_id")
            if not target:
                continue
            condition = edge.get("condition") or (edge.get("transition_condition") or {}).get("prompt") or ""
            moves.append((str(target), str(condition).strip()))
        for transition in node.get("transitions") or []:  # Flow V2 shape, if a schema still carries it
            if transition.get("target"):
                moves.append((str(transition["target"]), str(transition.get("label") or transition.get("intent") or "")))
        steps[node_id] = {
            "id": node_id,
            "name": _text(node.get("name") or node.get("label")) or node_id,
            "kind": kind,
            "say": say,
            "goal": goal,
            "collects": [str(c).strip() for c in collects if str(c).strip()],
            "moves": [(t, c) for t, c in moves if t in (getattr(state_manager, "nodes", None) or {})],
        }
    state_manager._flow_steps = steps
    return steps


def _ordered_ids(state_manager: Any, steps: dict[str, dict]) -> list[str]:
    """Steps in the order the flow editor lists them, with the first step first."""
    start = getattr(state_manager, "start_node_id", "") or next(iter(steps), "")
    order = list(steps)
    if start in steps:
        order.remove(start)
        order.insert(0, start)
    return order


def _reachable_from(steps: dict[str, dict], start: str) -> set[str]:
    seen, queue = set(), deque([start])
    while queue:
        node_id = queue.popleft()
        if node_id in seen or node_id not in steps:
            continue
        seen.add(node_id)
        queue.extend(target for target, _ in steps[node_id]["moves"])
    return seen


def describe_node(state_manager: Any, node_id: Optional[str] = None) -> Optional[dict]:
    """The node the call is at, for live views: {id, name, type, position, total}."""
    node_id = node_id or getattr(state_manager, "current_node_id", "")
    if not node_id:
        return None
    steps = _steps(state_manager) if getattr(state_manager, "nodes", None) else {}
    step = steps.get(node_id)
    if not step:
        # The Suncity engine reports its own stages (GREETING, DISCOVERY, ...).
        return {"id": node_id, "name": node_id.replace("_", " ").title(), "type": "stage"}
    order = _ordered_ids(state_manager, steps)
    return {
        "id": node_id,
        "name": step["name"],
        "type": step["kind"],
        "position": order.index(node_id) + 1 if node_id in order else None,
        "total": len(order),
    }


# ── Prompt ─────────────────────────────────────────────────────────────────────

def _clip(text: str, limit: int = 260) -> str:
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _condition_words(condition: str) -> str:
    key = condition.strip().lower()
    return _INTENT_WORDS.get(key) or _INTENT_WORDS.get(key.replace("_", " ")) or condition.replace("_", " ") or "replies"


def _lead_name(state_manager: Any) -> str:
    data = getattr(state_manager, "conversation_data", None) or {}
    name = str(data.get("lead_name") or data.get("name") or "").strip()
    return "" if name.lower() in _PLACEHOLDER_NAMES else name


def _fields(state_manager: Any, steps: dict[str, dict]) -> list[str]:
    fields: list[str] = []
    for step in steps.values():
        for field in step["collects"]:
            if field not in fields:
                fields.append(field)
    for field in sorted(getattr(state_manager, "extraction_fields", None) or []):
        if field not in fields:
            fields.append(field)
    return fields


def _known_details(state_manager: Any, fields: list[str]) -> dict[str, str]:
    data = getattr(state_manager, "conversation_data", None) or {}
    return {f: str(data[f]) for f in fields if data.get(f) not in (None, "", [])}


def _persona_block(state_manager: Any, steps: dict[str, dict], language: str) -> str:
    from llm.language_utils import get_language_instruction, get_language_label

    schema = getattr(state_manager, "schema", None) or {}
    agent_name = str(schema.get("agent_name") or "the agent").strip()
    role = AGENT_TYPE_ROLES.get(agent_type_of(state_manager), "a voice agent")
    script = (getattr(state_manager, "global_prompt", "") or schema.get("global_prompt") or "").strip()
    start_id = getattr(state_manager, "start_node_id", "")

    lines = []
    for index, node_id in enumerate(_ordered_ids(state_manager, steps), start=1):
        step = steps[node_id]
        tags = []
        if node_id == start_id:
            tags.append("first step")
        if step["kind"] == "end":
            tags.append("ends the call")
        if step["kind"] == "fallback":
            tags.append("only if you couldn't understand the caller")
        line = f'{index}. "{step["name"]}" (id: {node_id})' + (f" [{', '.join(tags)}]" if tags else "")
        if step["goal"]:
            line += f" — what to do: {_clip(step['goal'])}"
        if step["say"]:
            line += f' — what you say: "{_clip(step["say"])}"'
        if step["collects"]:
            line += f" — collects: {', '.join(step['collects'])}"
        lines.append(line)

    lead = _lead_name(state_manager)
    lead_line = (
        f"The caller's name is {lead}; '{{{{name}}}}' in a line means their name."
        if lead else
        "You don't know the caller's name: where a line says '{{name}}', leave the name out naturally."
    )
    return (
        f"You are {agent_name}, {role}, on a live phone call. You sound completely human, warm and natural, "
        "never like an AI, a script or a telemarketer.\n\n"
        "YOUR SCRIPT: who you are, what you know and the rules you follow. It comes before everything below "
        "except the language rule.\n"
        f'"""\n{script or "(no script: be a helpful, friendly agent for your company)"}\n"""\n\n'
        "HOW YOU TALK:\n"
        "- Fit your length to the moment: a quick line after a 'yes' or a short answer, a fuller answer (2 to 5 "
        "sentences) when they ask something worth explaining. Don't make every turn the same length.\n"
        "- React to what they said first, and always answer their question before moving on.\n"
        "- Off-topic questions (general knowledge, small talk) are fine: answer briefly and warmly, then steer back.\n"
        "- Facts about your company, products, prices, eligibility or dates: only what your script and the flow "
        "say. If you don't know, say a colleague will confirm it. Never invent.\n"
        "- Ask one question at a time and end your turn on it, unless the call is ending.\n"
        "- Never repeat a sentence or question you've already said; never open two turns the same way.\n"
        "- Spoken words only: no markdown, lists, emojis or ALL CAPS; the only brackets are the voice cues.\n"
        f"- {_INTERRUPTION_RULE}\n"
        f"{_EXPRESSION_RULE}\n\n"
        "THE CALL FLOW, set up for you in the dashboard. Follow it step by step:\n"
        + "\n".join(lines) + "\n\n"
        f"{lead_line}\n\n"
        f"LANGUAGE: The caller is speaking {get_language_label(language)}. {get_language_instruction(language)} "
        "Always reply in the language of the caller's latest message: Hindi or Marathi in Devanagari script when "
        "they use it, English when they switch back. A lone 'haan', 'achha' or 'ok' doesn't change the language. "
        "Voice cues stay in English inside the square brackets."
    )


def _last_question(history: list[dict]) -> str:
    """The question in the agent's previous turn, if it asked one."""
    for message in reversed(history or []):
        if message.get("role") == "assistant":
            text = str(message.get("content") or "")
            end = text.rfind("?")
            if end < 0:
                return ""
            start = max(text.rfind(".", 0, end), text.rfind("!", 0, end)) + 1
            return text[start:end + 1].strip()
    return ""


def _turn_block(state_manager: Any, steps: dict[str, dict], current_id: str, fields: list[str], history: list[dict]) -> str:
    step = steps[current_id]
    known = _known_details(state_manager, fields)
    missing = [f for f in step["collects"] if f not in known]
    moves: dict[str, list[str]] = {}
    for target, condition in step["moves"]:
        moves.setdefault(target, []).append(_condition_words(condition))
    move_lines = [
        f'- to "{steps[target]["name"]}" (id: {target}) when the caller {" or ".join(dict.fromkeys(words))}'
        for target, words in moves.items()
    ] or ["- (none: this step ends the call)"]
    turns_here = (getattr(state_manager, "_flow_turns_on_step", None) or {}).get(current_id, 0)
    nudge = (
        f"\nYou've been on this step for {turns_here} turns. If the caller won't give it, don't keep asking: "
        "move on along the most fitting move."
        if turns_here >= 3 and step["kind"] != "end" else ""
    )
    last_question = _last_question(history)
    if last_question:
        nudge += (
            f'\nYour previous question was: "{last_question}". Never ask it again in the same words; if they '
            "didn't answer it, let it go or come back to it later from a different angle."
        )
    return (
        f'THE CALL IS AT STEP "{step["name"]}" (id: {current_id}).\n'
        + (f"What to do here: {step['goal']}\n" if step["goal"] else "")
        + (f'What you say here (keep its meaning, adapt it to the conversation): "{step["say"]}"\n' if step["say"] else "")
        + (f"Details this step collects: {', '.join(step['collects'])}. Still missing: {', '.join(missing) or 'none'}.\n" if step["collects"] else "")
        + "Moves from this step:\n" + "\n".join(move_lines)
        + nudge + "\n\n"
        + "DETAILS COLLECTED SO FAR: "
        + (", ".join(f"{k}: {v}" for k, v in known.items()) if known else "none yet")
        + (f"\nDetail names you can record: {', '.join(fields)}." if fields else "")
    )


_TASK = (
    "\n\nYOUR TASK FOR THIS TURN. Return only a JSON object:\n"
    '{"step": "<id of the step the call is at after your reply>", '
    '"collected": {"<detail name>": "<value the caller gave>"}, '
    '"reply": "<exactly what you say now>"}\n'
    "- step: keep the current step's id until its job is done (its question answered, its details given). Once "
    "it's done, or the caller already gave what it asks for, take the move that fits and make your reply do the "
    "next step's job (for example, ask its question) without announcing steps. Use only the ids listed.\n"
    "- Take a move to an end step only when the flow reaches it or the caller clearly wants to stop; then say a "
    "warm goodbye that matches that step.\n"
    "- collected: only details the caller stated in their latest message, under the detail names listed; {} if none.\n"
    "- reply: in the caller's language, starting with an emotion cue, with a [pause] where you'd stop for a beat."
)


def _transcript(history: list[dict], limit: int = 14) -> str:
    lines = []
    for message in (history or [])[-limit:]:
        content = str(message.get("content") or "").strip()
        if content:
            who = "You" if message.get("role") == "assistant" else "Caller"
            lines.append(f"{who}: {content}")
    return "\n".join(lines)


# ── Turns ──────────────────────────────────────────────────────────────────────

def _render_line(text: str, lead: str) -> str:
    """A step's line said as written, for when the model is unreachable."""
    if lead:
        return text.replace("{{name}}", lead)
    without = re.sub(r"[^.?!]*\{\{name\}\}[^.?!]*[.?!]?", "", text).strip()
    return without or text.replace("{{name}}", "").strip()


async def _opening_line(state_manager: Any, language: str) -> str:
    from llm.llm import _client

    steps = _steps(state_manager)
    start_id = getattr(state_manager, "start_node_id", "") or next(iter(steps), "")
    start = steps.get(start_id) or {}
    line = start.get("say") or start.get("goal") or "Greet the caller warmly and say who you are."
    lead = _lead_name(state_manager)
    messages = [
        {"role": "system", "content": _persona_block(state_manager, steps, language)},
        {"role": "user", "content": (
            "The call has just connected and the caller picked up. Say your opening line now, the first step's "
            f'line: "{line}". Keep its wording and meaning; only fit in the caller\'s name, the language and a voice '
            "cue. Reply with only the words you say."
        )},
    ]
    try:
        response = await _client.chat.completions.create(
            model=cfg.MODEL_NAME, messages=messages, temperature=0.6, max_tokens=cfg.MAX_TOKENS,
        )
        text = (response.choices[0].message.content or "").strip()
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip().strip('"')
        if text:
            return text
    except Exception as exc:
        logger.warning("[FLOW] Opening line failed, saying the start step as written: %s", exc)
    return _render_line(line, lead)


def _tidy(reply: str) -> str:
    """Capitalise the first word after a leading voice cue ("[happy] thank you" -> "Thank you")."""
    from llm.state_manager import _finalize_response_text

    reply = _finalize_response_text(reply)
    return re.sub(r"^((?:\[[a-z ]+\]\s*)*)([a-z])", lambda m: m.group(1) + m.group(2).upper(), reply or "")


def _parse(raw: str) -> dict:
    raw = re.sub(r"<think>.*?</think>", "", raw or "", flags=re.DOTALL).strip()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if match:
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                pass
    return {"reply": raw} if raw and not raw.lstrip().startswith("{") else {}


def _record_details(state_manager: Any, collected: Any, fields: list[str]) -> list[str]:
    if not isinstance(collected, dict):
        return []
    data = state_manager.conversation_data
    by_lower = {f.lower(): f for f in fields}
    recorded = []
    for key, value in collected.items():
        if value in (None, "", [], {}):
            continue
        field = by_lower.get(str(key).strip().lower())
        if not field:
            field = re.sub(r"[^a-z0-9_]+", "_", str(key).strip().lower()).strip("_")
            if not field:
                continue
        data[field] = _clip(str(value).strip(), 160)
        recorded.append(field)
    return recorded


def _note_step(state_manager: Any, step_id: str) -> None:
    counts = getattr(state_manager, "_flow_turns_on_step", None)
    if counts is None:
        counts = state_manager._flow_turns_on_step = {}
    previous = getattr(state_manager, "current_node_id", "")
    counts[step_id] = counts.get(step_id, 0) + 1 if step_id == previous else 0
    state_manager.current_node_id = step_id
    visited = getattr(state_manager, "visited_nodes", None)
    if isinstance(visited, set):
        visited.add(step_id)


async def generate_flow_response(
    user_text: str,
    conversation_history: Optional[list[dict]],
    language: str,
    state_manager: Any,
) -> tuple[str, bool]:
    """(reply, call_should_end) for one turn of an agent that follows its own flow."""
    from llm.llm import _client

    steps = _steps(state_manager)
    start_id = getattr(state_manager, "start_node_id", "") or next(iter(steps), "")
    is_trigger = user_text == "__CONNECTED__" or (user_text or "").startswith("[System:")

    if is_trigger:
        state_manager._flow_turns_on_step = {}
        state_manager.flow_end_call = False
        _note_step(state_manager, start_id)
        reply = _tidy(await _opening_line(state_manager, language))
        logger.info("[FLOW] %s opened at step %s: %s", _schema_name(state_manager), start_id, reply)
        return reply, False

    current_id = getattr(state_manager, "current_node_id", "")
    if current_id not in steps:
        current_id = start_id
    fields = _fields(state_manager, steps)
    history = list(conversation_history or [])
    if history and history[-1].get("role") == "user" and history[-1].get("content") == user_text:
        history = history[:-1]

    messages = [
        {"role": "system", "content": (
            _persona_block(state_manager, steps, language) + "\n\n"
            + _turn_block(state_manager, steps, current_id, fields, history) + _TASK
        )},
        {"role": "user", "content": (
            f"Conversation so far:\n{_transcript(history) or '(nothing yet)'}\n\n"
            f'Caller\'s latest message: "{user_text}"\n\nReturn only the JSON object.'
        )},
    ]

    data: dict = {}
    for attempt in range(2):
        try:
            response = await _client.chat.completions.create(
                model=cfg.MODEL_NAME,
                messages=messages,
                response_format={"type": "json_object"},
                temperature=0.6 if attempt == 0 else 0.8,
                max_tokens=cfg.MAX_TOKENS + 160,
            )
            data = _parse(response.choices[0].message.content or "")
            if str(data.get("reply") or "").strip():
                break
            logger.warning("[FLOW] Model returned no reply (attempt %d/2)", attempt + 1)
        except Exception as exc:
            logger.warning("[FLOW] Turn generation failed (attempt %d/2): %s", attempt + 1, exc)

    reply = str(data.get("reply") or "").strip()
    if not reply:
        # Keep the call alive on our side's failure, without moving the flow.
        return "[apologetic] Sorry, I lost you for a second there. Could you say that once more?", False

    next_id = str(data.get("step") or "").strip()
    if next_id not in steps or (next_id != current_id and next_id not in _reachable_from(steps, current_id)):
        if next_id:
            logger.info("[FLOW] Ignoring move to %r: not reachable from %s", next_id, current_id)
        next_id = current_id

    recorded = _record_details(state_manager, data.get("collected"), fields)
    _note_step(state_manager, next_id)
    ends_call = steps[next_id]["kind"] == "end"
    state_manager.flow_end_call = ends_call
    logger.info(
        "[FLOW] step %s -> %s%s recorded=%s",
        current_id, next_id, " (end of call)" if ends_call else "", recorded or "-",
    )
    return _tidy(reply), ends_call
