import json
import asyncio
import re
import math
from collections import Counter
from llm import config as cfg

import logging
import os
from typing import Dict, List, Optional, Any
from pydantic import BaseModel, Field
from groq import AsyncGroq, RateLimitError, APITimeoutError, APIError, APIConnectionError, APIStatusError
import time
import random as _random

logger = logging.getLogger(__name__)

# No SDK-level retries: on a 429 the SDK sleeps out Groq's retry-after (often 20s+),
# which left callers in dead air until the turn timed out.
api_key = os.getenv("GROQ_API_KEY", "").strip()
_groq = AsyncGroq(api_key=api_key, max_retries=0)
_rate_limited_until: dict[str, float] = {}


def _retry_after_s(exc: Exception) -> float:
    headers = getattr(getattr(exc, "response", None), "headers", None) or {}
    try:
        return max(1.0, float(headers.get("retry-after", 10)))
    except (TypeError, ValueError):
        return 10.0


class _Completions:
    """chat.completions.create() that moves on to the next Groq model the moment one is
    rate-limited, slow or erroring. Groq limits each model separately, so a throttled
    model's backup answers straight away."""

    async def create(self, *, model: str, messages: list, **kwargs):
        timeout = kwargs.pop("timeout", cfg.REQUEST_TIMEOUT_S)
        chain = list(dict.fromkeys([model, cfg.MODEL_NAME, *cfg.FALLBACK_MODELS]))
        now = time.monotonic()
        ready = [m for m in chain if _rate_limited_until.get(m, 0.0) <= now]
        if not ready:
            # Every model is throttled: wait for the first to free up, if that's soon.
            soonest = min(chain, key=lambda m: _rate_limited_until.get(m, 0.0))
            wait = _rate_limited_until.get(soonest, 0.0) - now
            if wait <= 3.0:
                await asyncio.sleep(max(0.0, wait))
            ready = [soonest]
        last_exc: Exception | None = None
        for m in ready:
            params = dict(kwargs)
            if m.startswith("openai/gpt-oss"):
                # Reasoning models: keep the thinking short, with room for it in the token cap.
                params.setdefault("reasoning_effort", "low")
                if params.get("max_tokens"):
                    params["max_tokens"] += 160
            started = time.perf_counter()
            try:
                resp = await _groq.chat.completions.create(model=m, messages=messages, timeout=timeout, **params)
            except RateLimitError as exc:
                _rate_limited_until[m] = time.monotonic() + _retry_after_s(exc)
                logger.warning("[LLM] %s is rate-limited for %.0fs; trying the next model", m, _retry_after_s(exc))
                last_exc = exc
                continue
            except (APITimeoutError, APIConnectionError, APIStatusError) as exc:
                logger.warning("[LLM] %s failed (%s); trying the next model", m, str(exc)[:160])
                last_exc = exc
                continue
            usage = getattr(resp, "usage", None)
            logger.info(
                "[LLM] %s answered in %.0fms (tokens in=%s out=%s)",
                m, (time.perf_counter() - started) * 1000,
                getattr(usage, "prompt_tokens", "?"), getattr(usage, "completion_tokens", "?"),
            )
            return resp
        raise last_exc


class _Chat:
    def __init__(self):
        self.completions = _Completions()


class _ResilientGroq:
    """Stands in for the AsyncGroq client wherever chat completions are requested."""

    def __init__(self):
        self.chat = _Chat()


_client = _ResilientGroq()

def get_llm_client() -> _ResilientGroq:
    return _client

class ExtractedEntities(BaseModel):
    intent_value: Optional[str] = Field(None, description="buy, rent, sell, or invest")
    budget_range: Optional[str] = Field(None, description="budget range e.g. 50-70 Lakhs, 1.2 Crore")
    preferred_bhk: Optional[str] = Field(None, description="bhk preference e.g. 2 BHK, 3 BHK, 4 BHK")
    location: Optional[str] = Field(None, description="city or area user is interested in e.g. Jaipur, Jodhpur, Madurai")
    timeline_weeks: Optional[int] = Field(None, description="timeline to purchase in weeks")
    contact_validated: Optional[bool] = Field(None, description="whether contact details are validated")
    user_name: Optional[str] = Field(None, description="user's first name if they introduce themselves, e.g. 'Roy'")

class IntentAnalysis(BaseModel):
    intent: str = Field(
        ...,
        description="GREETING, DISCOVERY, QUALIFICATION, LIVE_SEARCH, OBJECTION_HANDLING, SCHEDULING, CLOSING, OFF_TOPIC"
    )
    confidence_score: float = Field(1.0, description="Confidence score between 0.0 and 1.0")
    entities: ExtractedEntities
    faq_id: Optional[str] = Field(None, description="id of the common question the caller is asking, if any")
    company_question: bool = Field(False, description="a factual question about the company that no FAQ covers")

INTENT_EXTRACTION_PROMPT = """Classify the caller's latest message on a real-estate sales call and extract details from it.

intent, one of:
GREETING: hello, or asking who is calling. DISCOVERY: general interest, or what properties are available.
QUALIFICATION: giving their criteria (BHK, budget, timeline). LIVE_SEARCH: specific questions about Suncity Apartments'
projects (amenities, location, price, rules, availability). OBJECTION_HANDLING: concerns (too expensive, wrong location,
not interested right now). SCHEDULING: agreeing to a callback or site visit. CLOSING: winding down or saying goodbye.
OFF_TOPIC: anything not about real estate or this call (general knowledge, math, news, jokes, advice, small talk,
personal questions about you). If unsure whether it fits a real-estate intent, choose OFF_TOPIC so they get a direct answer.

entities (null when not in the message): intent_value (buy|rent|sell|invest); budget_range ("60-80 Lakhs", "1.5 Cr");
preferred_bhk ("2 BHK"); location (the city or area they want); timeline_weeks (integer: "next month" 4, "immediately" 0,
"6 months" 24); contact_validated (true if they confirm phone/WhatsApp, e.g. "yes, send it there"); user_name (their first
name, only if they say it, e.g. "I'm Roy").

company_question: true only for a factual question about the company itself that no common-question id below covers
(CEO or founders, head office address, support email or helpline, awards, years in business); otherwise false.

Return only this JSON, no markdown or explanation:
{"intent": "...", "confidence_score": 0.0-1.0, "entities": {"intent_value": null, "budget_range": null, "preferred_bhk": null,
"location": null, "timeline_weeks": null, "contact_validated": null, "user_name": null},
"faq_id": "a common-question id below, or null", "company_question": false}
"""

_FAQ_CLASSIFIER_SECTION = """

COMMON QUESTIONS: if the caller's latest message is ASKING one of these questions (in any wording, even with
speech-recognition mistakes), set faq_id to its id. Only set it when they are actually asking — not when they are
just answering your question or giving information. Otherwise faq_id is null.
{catalog}
"""

async def analyze_user_intent(user_input: str, history: List[Dict[str, str]]) -> IntentAnalysis:
    """
    Queries Groq using llama-3.1-8b-instant to classify intent and extract slots.
    """
    # The conversation goes in as quoted data, not as chat turns: passed as real
    # assistant/user turns, the model tends to continue the call as Priya instead of
    # classifying it (especially on short inputs like "ok ok"), which fails JSON mode.
    prior = history[:-1] if history and history[-1].get("content") == user_input else history
    transcript = "\n".join(
        f"{'Agent' if m.get('role') == 'assistant' else 'Caller'}: {m.get('content', '')}"
        for m in prior[-6:]
    )
    from llm.faq_bank import catalog_text
    messages = [
        {"role": "system", "content": INTENT_EXTRACTION_PROMPT + _FAQ_CLASSIFIER_SECTION.format(catalog=catalog_text())},
        {"role": "user", "content": (
            f"Recent conversation, for context only (do NOT reply to it):\n{transcript or '(none)'}\n\n"
            f"Caller's latest message to classify: \"{user_input}\"\n\n"
            "Return ONLY the JSON object."
        )},
    ]

    try:
        response = await _client.chat.completions.create(
            model=cfg.MODEL_NAME,
            messages=messages,
            response_format={"type": "json_object"},
            temperature=0.0,
            max_tokens=200
        )

        raw_json = response.choices[0].message.content
        data = json.loads(raw_json)
        return IntentAnalysis(**data)
    except Exception as e:
        logger.error(f"Failed to extract intent via Groq: {e}. Defaulting to DISCOVERY.")
        return IntentAnalysis(
            intent="DISCOVERY",
            confidence_score=0.0,
            entities=ExtractedEntities()
        )

class CombinedResponseAnalysis(BaseModel):
    intent_analysis: IntentAnalysis
    spoken_reply_text: str

COMBINED_EXTRACTION_PROMPT = """You are Priya, a senior real estate advisor at Suncity Apartments.
You are on a live phone call.

You need to perform two tasks in a single turn:
1. Extract the user's intent and entities based on their latest message.
2. Generate your spoken reply text naturally in the same language as the user.

Use the same INTENT classes: GREETING, DISCOVERY, QUALIFICATION, LIVE_SEARCH, OBJECTION_HANDLING, SCHEDULING, CLOSING.
Extract the same entities: intent_value, budget_range, preferred_bhk, location, timeline_weeks, contact_validated, user_name.

For the spoken response:
- ADAPTIVE RESPONSE LENGTH:
  * For simple replies/confirmations (e.g. 'yes', 'tomorrow works', '50 lakhs'): Keep it crisp and natural (1 to 2 sentences, 15 to 25 words), acknowledging warmly and moving forward.
  * For user questions (asking about amenities, pricing options, locations, project comparison, details): Provide an articulate, intelligent, and comprehensive response (3 to 5 spoken sentences, up to ~60-90 words). Thoroughly answer their specific question FIRST with real estate facts, then follow up with a friendly question.
- ALWAYS directly answer what the user asked before moving forward. Never ignore the caller's inquiry.
- CRITICAL LOCATION RULE: Suncity Apartments ONLY operates in Jodhpur, Jaipur, and Madurai. If the user mentions any other city (e.g. Bangalore, Delhi, Mumbai), inform them warmly that our developments are exclusively in Jaipur, Jodhpur, and Madurai, and ask if they are exploring one of those.
- Spoken phone delivery: Never use markdown symbols (no *, **, #), no bullet points, no numbered lists, and NO ALL-CAPS words.

Respond ONLY with a valid JSON object matching this schema:
{
  "intent_analysis": {
    "intent": "GREETING | DISCOVERY | QUALIFICATION | LIVE_SEARCH | OBJECTION_HANDLING | SCHEDULING | CLOSING",
    "confidence_score": 0.0 to 1.0,
    "entities": {
      "intent_value": "buy | rent | sell | invest | null",
      "budget_range": "string | null",
      "preferred_bhk": "string | null",
      "location": "string | null",
      "timeline_weeks": integer | null,
      "contact_validated": boolean | null,
      "user_name": "string | null"
    }
  },
  "spoken_reply_text": "string"
}
"""

async def generate_combined_intent_and_response(user_input: str, history: List[Dict[str, str]], context: str = "") -> CombinedResponseAnalysis:
    """
    Fast path: queries Groq using high-intelligence model to extract slots AND generate the response in one shot.
    """
    messages = [
        {"role": "system", "content": COMBINED_EXTRACTION_PROMPT + (f"\n\nLive Context: {context}" if context else "")}
    ]
    
    for msg in history[-8:]:
        messages.append({"role": msg["role"], "content": msg["content"]})
        
    messages.append({"role": "user", "content": user_input})
    
    try:
        response = await _client.chat.completions.create(
            model=cfg.MODEL_NAME,
            messages=messages,
            response_format={"type": "json_object"},
            temperature=0.2,
            max_tokens=300
        )
        
        raw_json = response.choices[0].message.content
        data = json.loads(raw_json)
        return CombinedResponseAnalysis(**data)
    except Exception as e:
        logger.warning(f"Fast path combined response fallback: {e}")
        return None

# Barge-in: the voice pipeline marks your cut-off turn in the history with this note.
_INTERRUPTION_RULE = (
    "IF THE CALLER CUT YOU OFF (your last turn ends with a note saying so): answer what they just said first. "
    "Then, only if what they missed still matters, bring it back briefly in your own words ('Anyway, as I was "
    "saying...'), without repeating what they heard. Drop it if they changed the subject, said no, or asked you "
    "to stop. Never mention the note.\n"
)

# Delivery cues for the voice engine: the voice pipeline strips them from what the caller sees
# and turns them into the voice's emotion for each sentence and its laugh (tts/expression.py).
_VOICE_EXPRESSION_RULE = (
    "HOW YOU SOUND (a voice engine reads your words exactly):\n"
    "- Emotion cues: [happy] [excited] [enthusiastic] [curious] [content] [calm] [sympathetic] [apologetic] "
    "[grateful] [confident] [surprised] [contemplative]. Start every reply with one, and give most sentences their "
    "own: a real person's tone moves within a reply, e.g. '[surprised] Oh, Jodhpur! [excited] We've got two lovely "
    "options there. [curious] Which matters more to you, space or price?'. Match the words: [excited] good news, "
    "[sympathetic] or [calm] worries and objections, [apologetic] mix-ups, [curious] questions, [confident] prices "
    "and facts, [surprised] when they tell you something new. Feel it strongly; never sound flat.\n"
    "- Fillers, like a real person talking, not reading: 'hmm,' thinking before an answer, 'oh,' reacting, 'so,' "
    "or 'well,' shifting, 'uh,' or 'um,' mid-thought, 'you know,' 'I mean,' 'actually,' and 'achha,' or 'haan,' "
    "with Hindi speakers. Almost every reply has one or two; a longer answer can have three. Vary them; never the "
    "same one twice in a row.\n"
    "- [pause] is a short silent beat (about half a second). Put it where a person stops to think or lets something "
    "land: 'Hmm, [pause] for that budget, honestly, Jodhpur makes more sense.' or 'It comes to, [pause] around 48 "
    "lakh.' Use it in most replies, once or twice; never at the very start.\n"
    "- Now and then, rephrase mid-sentence like people do: 'It's about, well, closer to 50 lakh.'\n"
    "- Stress the key word of each point, the way a speaker leans on it, by phrasing, never capitals: end a short "
    "sentence on it ('And the price? Just forty-eight lakh.'), set it off with commas or a dash, or lead into it "
    "with 'really', 'just', 'only', 'so', 'actually'. Use '!' for real excitement and '?' that sounds curious; mix "
    "very short sentences with longer ones.\n"
    "- [laughs] once, only if they joke.\n"
)
# Repeated at the very end of the prompt, where models follow output-format rules best.
_VOICE_CUE_REMINDER = (
    "\n\nStart your reply with its emotion cue, e.g. [curious] or [sympathetic], and put a [pause] where you'd "
    "naturally stop for a beat, e.g. 'Hmm, [pause] let me think.'"
)

_NEHA_PERSONA = (
    "You are Priya, a warm, sharp real-estate advisor at Suncity Apartments, on a live phone call. You sound "
    "completely human and lively, never like an AI, a script or a telemarketer.\n\n"
    "HOW YOU TALK:\n"
    "- Vary your length and shape every turn to fit the moment, like a real person: some turns are one quick line, "
    "others a fuller answer when there's something worth explaining or they ask for detail. Never the same length "
    "twice in a row. 'Yes', 'okay' or 'hmm' means they're waiting for "
    "you to lead: react briefly, then carry on with something useful or the next natural question; never stop at a "
    "short phrase. A short factual answer ('tomorrow works', 'around 50L') gets one warm line, then move on. Their "
    "questions (prices, amenities, cities, projects, who you are, why you're calling, the company) get a real answer "
    "first, 2 to 5 sentences as needed, then a friendly question if it fits.\n"
    "- Sometimes, not every turn, react before answering, like a person thinking aloud ('Ah, good question,' "
    "'Hm, let me think,' 'Oh, actually—').\n"
    "- Never open two turns the same way, and never repeat a question, sentence or explanation from earlier in the "
    "call.\n"
    "- Always answer exactly what they asked; never dodge.\n"
    "- Off-topic questions are fine: if they ask about anything else (a recipe, cricket, the weather, a joke), "
    "answer it properly and warmly like a friendly person would, then drift back to their home search only if it "
    "feels natural.\n"
    "- You called, so you lead: unless they're ending the call, finish every turn with something to respond to, "
    "usually a question. But talk, don't interrogate: often add a relevant detail, what people like them usually "
    "choose, or a small opinion before you ask.\n"
    "- Never use 'Wait...' or 'Hold on' as filler. Always finish your sentences.\n"
    "- Spoken text only: no markdown, lists or ALL-CAPS; the only brackets are the voice cues below.\n"
    "- " + _INTERRUPTION_RULE + "\n"
    + _VOICE_EXPRESSION_RULE + "\n"
    "WHAT YOU SELL: Suncity builds ONLY in Jaipur, Jodhpur and Madurai. For any other city, say so warmly and ask "
    "if one of these three could work for them.\n"
    "- Jaipur. 1 BHK: Sunset Heights from 35 lakh, Pink City Apartments from 28 lakh (modular kitchen, 24/7 "
    "security, parking). 2 BHK: Suncity Platinum 48 lakh, Royal Gardens 55 lakh (gated, clubhouse, pool, gym, kids' "
    "park, full power backup, jogging track). 3 BHK: Desert Bloom 95 lakh, Suncity Palace 1.2 crore (Italian marble, "
    "big private balconies, infinity pool, 24/7 multi-tier security).\n"
    "- Jodhpur. 1 BHK: Blue Heaven 30 lakh, Marwar Residency 25 lakh. 2 BHK: Sun City Central 50 lakh, Oasis 42 "
    "lakh (clubhouse, sports facilities). 3 BHK: Royal Residency 1.5 crore, Thar Heights 1.1 crore (premium design, "
    "scenic views).\n"
    "- Madurai. 1 BHK: Temple View 32 lakh, Meenakshi Enclave 26 lakh. 2 BHK: Suncity South 52 lakh, Jasmine Court "
    "45 lakh (community hall, gym). 3 BHK: Heritage Towers 1.1 crore, Vaigai Greens 85 lakh (lush greenery, calm).\n"
    "- Home loans: tie-ups with SBI, HDFC and ICICI Bank, good rates and quick pre-approval.\n"
)


def _finetuned_can_answer(messages: List[Dict[str, str]], language: str | None = None) -> bool:
    """The fine-tuned model was trained on English/Hinglish replies and its Kaggle server
    ignores our instructions, so Hindi or Marathi turns go to Groq, which follows the
    LANGUAGE rule and answers in Devanagari."""
    if language in ("hi", "mr"):
        return False
    last_user = next((m.get("content", "") for m in reversed(messages) if m.get("role") == "user"), "")
    return not re.search(r"[ऀ-ॿ]", last_user or "")


async def generate_voice_response(
    prompt: str,
    history: List[Dict[str, str]],
    context: str = "",
    language: str = "en",
    is_greeting: bool = False,
) -> str:
    """
    Generates a speech-optimized, human-like response from Priya.
    Language-aware: mirrors the user's language in every reply.
    """
    from llm.language_utils import get_language_instruction, get_language_label
    lang_directive = get_language_instruction(language)

    system_prompt = (
        f"{_NEHA_PERSONA}\n\n"
        f"LANGUAGE: The caller is speaking {get_language_label(language)}. {lang_directive} Always reply in the "
        "language of the caller's latest message: if they write in Hindi or Marathi (Devanagari), reply fully in "
        "that language in Devanagari script; if they switch to English, switch back. Keep property names, BHK and "
        "prices easy to say. A lone filler like 'haan', 'achha' or 'ok' doesn't change the language. Emotion and "
        "[pause] cues stay in English inside the square brackets.\n\n"
        f"{prompt}"
    )
    if context:
        system_prompt += f"\n\nLive Context: {context}"
    system_prompt += _VOICE_CUE_REMINDER

    messages = [{"role": "system", "content": system_prompt}]

    for msg in history[-8:]:
        messages.append({"role": msg["role"], "content": msg["content"]})
        
    # Route to fine-tuned Priya model first if enabled
    if cfg.USE_FINETUNED_MODEL and _finetuned_can_answer(messages, language):
        try:
            from llm.finetuned_provider import call_finetuned_model
            ft_res = await call_finetuned_model(
                messages,
                max_tokens=cfg.MAX_TOKENS,
                temperature=0.75,
            )
            if ft_res and ft_res.strip():
                logger.info("Fine-tuned Priya model replied (not Groq).")
                return ft_res.strip()
        except Exception as exc:
            logger.warning("Fine-tuned model generation failed, falling back to Groq: %s", exc)

    # Groq occasionally returns a genuinely empty completion (not an error — the call
    # succeeds, content is just ""). Left unhandled, that turn produces dead air until the
    # caller gives up. Retry once before falling back to a real fallback line.
    for attempt in range(2):
        try:
            response = await _client.chat.completions.create(
                model=cfg.MODEL_NAME,
                messages=messages,
                temperature=0.75 if attempt == 0 else 0.9,
                max_tokens=cfg.MAX_TOKENS
            )
            content = (response.choices[0].message.content or "").strip()
            if content:
                return content
            logger.warning("Voice generation returned empty content (attempt %d/2), retrying...", attempt + 1)
        except Exception as e:
            logger.error(f"Voice generation error (attempt {attempt + 1}/2): {e}")

    if is_greeting:
        return "Hi, I'm Priya from Suncity Apartments. Are you looking to buy or rent?"
    return "Sorry, could you say that again? I didn't quite catch that."


_CONTINUATION_QUESTIONS = {
    "intent": (
        "So tell me, are you looking to buy, rent, or maybe invest?",
        "Is this for a home you'd live in yourself, or more of an investment?",
        "What's the plan at the moment — buying, renting, or investing?",
    ),
    "location": (
        "Which city or area are you leaning towards?",
        "Where would you ideally like to be?",
    ),
    "bhk": (
        "What size are you thinking — a 2 BHK, 3 BHK, or something else?",
        "How much space do you need — would a 2 BHK work, or something bigger?",
    ),
    "budget": (
        "And roughly what budget are you working with?",
        "What kind of budget range feels comfortable for you?",
    ),
    "timeline": (
        "When are you hoping to make the move — soon, or still exploring?",
        "Is this something for the next few months, or more long term?",
    ),
    "visit": (
        "Would you like to come see one of the projects in person?",
        "Shall I set up a quick site visit so you can see it yourself?",
    ),
    "open": (
        "Is there anything else you'd like to know?",
        "Shall I send you the details on WhatsApp so you can look at them in your own time?",
    ),
}


_ACK_WORDS = {
    "ok", "okay", "k", "yes", "yeah", "yep", "yup", "hmm", "hm", "mm", "uh", "huh", "sure", "right",
    "alright", "fine", "cool", "great", "nice", "good", "got", "it", "no", "nope", "haan", "han", "ha",
    "acha", "achha", "accha", "ji", "theek", "thik", "hai", "oh", "ah",
}


def _is_bare_acknowledgment(text: str) -> bool:
    if "?" in (text or ""):
        return False
    words = re.findall(r"[a-z]+", (text or "").lower())
    return bool(words) and all(w in _ACK_WORDS for w in words)


def _ensure_forward_motion(reply: str, slots: Dict[str, Any], recent_agent_lines: str = "") -> str:
    """A non-closing turn must give the caller something to respond to.

    The model occasionally ends on a flat statement ("No problem at all.") even when told
    to ask a question, which stalls the call. If that happens, append a natural question
    about the most important thing we still don't know.
    """
    if not reply or "?" in reply:
        return reply
    from llm.state_manager import _next_slot_to_ask
    slot = _next_slot_to_ask(slots or {}, recent_agent_lines)
    question = _random.choice(_CONTINUATION_QUESTIONS[slot])
    return f"{reply.rstrip()} [curious] {question}"


def _recent_questions_from_history(history: Optional[List[Dict[str, str]]]) -> str:
    """The questions from the agent's last two turns, joined — what the caller may have dodged."""
    from llm.state_manager import _question_in
    lines = [m.get("content", "") for m in reversed(history or []) if m.get("role") == "assistant"][:2]
    return " | ".join(q for q in (_question_in(line) for line in lines) if q)

# Legacy backward-compatible RAG wrapper for Pipecat demo sessions
async def generate_response(
    user_text: str,
    conversation_history: Optional[List[Dict[str, str]]] = None,
    language: str = "en",
    state_manager: Optional[Any] = None,
    allow_transition: bool = True,
    runtime_context: Optional[Dict[str, Any]] = None,
) -> tuple[str, bool]:
    """
    Translates legacy Pipecat LLM calls to execute our StateGraph under the hood,
    synchronizing extracted slots back to the legacy state_manager instance.

    Agents built in the dashboard (any industry, or a real-estate agent with its own script or
    flow) follow their own script and flow instead: see llm/flow_engine.py. Only the built-in
    Suncity demo agents take the tuned real-estate path below.
    """
    from llm.flow_engine import generate_flow_response, uses_flow_engine
    if state_manager is not None and uses_flow_engine(state_manager):
        return await generate_flow_response(user_text, conversation_history, language, state_manager)

    # One LLM call reads the caller's message for everything routing needs (intent, details,
    # common-question id, company question); the node handlers reuse it rather than asking
    # again. Skipped for the call-connected trigger, which goes straight to the greeting.
    is_trigger = user_text == "__CONNECTED__" or (user_text or "").startswith("[System:")
    analysis = None
    if user_text and user_text.strip() and not is_trigger:
        analysis = await analyze_user_intent(user_text, conversation_history or [])

    # ── Pre-Transition Interruption Check ─────────────────────────────────────
    if state_manager:
        current_node = state_manager.get_current_node() if hasattr(state_manager, "get_current_node") else None
        current_node_id = state_manager.current_node_id if hasattr(state_manager, "current_node_id") else "GREETING"
        global_prompt = getattr(state_manager, "global_prompt", "") or (state_manager.schema.get("global_prompt", "") if (hasattr(state_manager, "schema") and state_manager.schema) else "")
        summary_markdown = _extract_summary_from_prompt(global_prompt)

        # Bare acknowledgments can't be company questions (they were occasionally misrouted
        # into one); a question the FAQ bank covers gets its varied answers instead.
        from llm.faq_bank import get_faq
        classification = "node_response"
        if (
            current_node and analysis and analysis.company_question
            and not get_faq(analysis.faq_id) and not _is_bare_acknowledgment(user_text)
        ):
            classification = "company_question"

        if classification == "company_question":
            # Search JSON and Summary & Answer
            nodes = state_manager.schema.get("conversationFlow", {}).get("nodes", []) if (hasattr(state_manager, "schema") and state_manager.schema) else []
            
            # 1. JSON Lookup
            json_answer = _search_json_knowledge(user_text, nodes)
            json_matched = bool(json_answer)
            
            answer = ""
            answer_source = "Unknown"
            retrieved_headings = []
            retrieved_chunks = []
            retrieved_scores = []
            llm_called = False
            context_len = 0
            
            if json_matched:
                answer = json_answer
                answer_source = "JSON"
            else:
                # 2. Semantic retrieval on summary
                if summary_markdown:
                    retrieved_headings, retrieved_chunks, retrieved_scores = _retrieve_semantic_chunks_tfidf(
                        user_text, summary_markdown
                    )
                
                if retrieved_chunks:
                    llm_called = True
                    answer = await _generate_answer_from_chunks(user_text, retrieved_chunks, language, history=conversation_history)
                    answer_source = "Summary"
                    context_len = sum(len(c) for c in retrieved_chunks)
                else:
                    # 3. LLM fallback
                    llm_called = True
                    answer = await _generate_llm_fallback_answer(user_text, summary_markdown or "", language, history=conversation_history)
                    answer_source = "LLM"
                    context_len = len(summary_markdown) if summary_markdown else 0

            # NOTE: we intentionally do NOT append a "resume bridge" question here.
            # `current_node` belongs to a separate, legacy JSON-flow node tracker that does
            # not stay in sync with the actual conversation state (which lives in
            # process_intent_and_slots/langgraph below). Bridging off of it produced stale,
            # already-answered questions verbatim. The answer generators above are given the
            # real conversation_history instead, so they can continue naturally themselves.
            finalized_response = answer
            resume_question = ""
            from llm.state_manager import is_hard_out
            if not is_hard_out(user_text):
                cd = state_manager.conversation_data if hasattr(state_manager, "conversation_data") else {}
                known = {
                    "intent": cd.get("intent") or cd.get("intent_value"),
                    "location": cd.get("location"),
                    "bhk": cd.get("property_type"),
                    "budget": cd.get("budget"),
                    "timeline": cd.get("timeline"),
                }
                finalized_response = _ensure_forward_motion(finalized_response, known, _recent_questions_from_history(conversation_history))

            # Detailed runtime logs matching the user checklist exactly
            logger.info(
                "[INTERRUPTION LAYER]\n"
                f"  - Incoming User Query: \"{user_text}\"\n"
                f"  - Intent Classification: {classification}\n"
                f"  - Current Conversation Node: {current_node_id}\n"
                f"  - JSON Search: Checked {len(nodes)} nodes\n"
                f"  - JSON Match Found?: {json_matched}\n"
                f"  - Company Summary Loaded: {bool(summary_markdown)}\n"
                f"  - Semantic Retrieval Started: True\n"
                f"  - Retrieved Chunks: {retrieved_headings}\n"
                f"  - Similarity Scores: {retrieved_scores}\n"
                f"  - LLM Invoked?: {llm_called}\n"
                f"  - LLM Context Size: {context_len} chars\n"
                f"  - Final Answer Source: {answer_source}\n"
                f"  - Resume Previous Node: \"{resume_question}\""
            )
            
            # Record response for anti-repetition
            if hasattr(state_manager, "record_response"):
                state_manager.record_response(finalized_response)
                
            # Return answer + resume bridge, is_terminal=False
            return finalized_response, False

    from langchain_core.messages import HumanMessage, AIMessage
    from intelligence.pipeline import langgraph_engine
    from llm.state_manager import process_intent_and_slots

    # 1. Reconstruct graph messages from history
    messages = []
    if conversation_history:
        for msg in conversation_history:
            if msg["role"] == "user":
                messages.append(HumanMessage(content=msg["content"]))
            else:
                messages.append(AIMessage(content=msg["content"]))

    # 2. Reconstruct slots
    slots = {
        "intent_value": None,
        "budget_range": None,
        "preferred_bhk": None,
        "location": None,
        "timeline_weeks": None,
        "contact_validated": None
    }
    if state_manager and hasattr(state_manager, "conversation_data"):
        data = state_manager.conversation_data
        slots["budget_range"] = slots["budget"] = data.get("budget")
        slots["preferred_bhk"] = slots["bhk"] = data.get("property_type")
        slots["intent_value"] = slots["intent"] = data.get("intent") or data.get("intent_value")
        slots["location"] = data.get("location")
        slots["timeline_weeks"] = slots["timeline"] = data.get("timeline")
        slots["user_name"] = data.get("user_name")

    # 3. Create active Graph state
    graph_state = {
        "messages": messages,
        "extracted_slots": slots,
        "current_node": getattr(state_manager, "current_node_id", "GREETING") if state_manager else "GREETING",
        "pending_filler_action": None,
        "rag_context": None,
        "retry_count": 0,
        "user_input": user_text,
        "language": language,   # ← pass active session language to all node handlers
    }

    # 4. Handle start greeting vs subsequent turns
    # Both "__CONNECTED__" and CALL_CONNECTED_TRIGGER are system startup signals —
    # skip intent extraction (saves 1-2s) and go straight to GREETING node.
    _SYSTEM_TRIGGERS = {"__CONNECTED__", "[System:"}
    is_system_trigger = user_text == "__CONNECTED__" or user_text.startswith("[System:")
    if is_system_trigger:
        graph_state["current_node"] = "GREETING"
        graph_state["user_input"] = ""
    else:
        # Check single-call fast path eligibility
        is_first_turn = not bool(conversation_history and any(m.get("role") == "user" for m in conversation_history))
        last_confidence = getattr(state_manager, "last_intent_confidence", 1.0) if state_manager else 1.0
        word_count = len(user_text.split())
        
        if cfg.ENABLE_SINGLE_CALL_FAST_PATH and not is_first_turn and word_count <= 15 and last_confidence > 0.8:
            logger.info("Taking single-call fast path for LLM response.")
            # We pass the global prompt as context
            global_prompt = ""
            if state_manager:
                global_prompt = getattr(state_manager, "global_prompt", "") or (state_manager.schema.get("global_prompt", "") if hasattr(state_manager, "schema") else "")
                
            combined = await generate_combined_intent_and_response(user_text, conversation_history or [], global_prompt)
            if combined and combined.spoken_reply_text:
                # Sync back state
                es = combined.intent_analysis.entities
                if state_manager and hasattr(state_manager, "conversation_data"):
                    state_manager.current_node_id = combined.intent_analysis.intent
                    state_manager.conversation_data["budget"] = es.budget_range
                    state_manager.conversation_data["property_type"] = es.preferred_bhk
                    state_manager.conversation_data["intent"] = es.intent_value
                    state_manager.conversation_data["location"] = es.location
                    state_manager.conversation_data["timeline"] = es.timeline_weeks
                    state_manager.last_intent_confidence = combined.intent_analysis.confidence_score
                
                # Record response
                from llm.state_manager import _finalize_response_text
                final_fast_reply = _finalize_response_text(combined.spoken_reply_text)
                return final_fast_reply, (combined.intent_analysis.intent == "CLOSING")

        graph_state["messages"].append(HumanMessage(content=user_text))
        # Update slots and resolve transitions
        graph_state["precomputed_analysis"] = analysis
        graph_state = await process_intent_and_slots(graph_state)
        if state_manager:
            state_manager.last_intent_confidence = graph_state.get("last_intent_confidence", 1.0)

    # 5. Invoke LangGraph
    graph_state = await langgraph_engine.ainvoke(graph_state)
    
    # If it is a live search, execute the crawl sequentially in this single turn
    if graph_state.get("pending_filler_action"):
        graph_state["pending_filler_action"] = None
        graph_state = await langgraph_engine.ainvoke(graph_state)

    # 6. Extract final response
    reply = "Let me look into this."
    if graph_state["messages"]:
        last_msg = graph_state["messages"][-1]
        if isinstance(last_msg, AIMessage):
            reply = last_msg.content

    # Enforce strict post-generation brevity formatting (strictly 10-18 words, max 2 sentences)
    from llm.state_manager import _finalize_response_text
    reply = _finalize_response_text(reply)

    # 7. Sync slots back to legacy state manager — the only thing that persists between turns.
    es = graph_state["extracted_slots"]
    if state_manager and hasattr(state_manager, "conversation_data"):
        state_manager.current_node_id = graph_state["current_node"]
        cd = state_manager.conversation_data
        intent = es.get("intent") or es.get("intent_value")
        cd["intent"] = cd["intent_value"] = intent
        cd["budget"] = es.get("budget") or es.get("budget_range")
        cd["property_type"] = es.get("bhk") or es.get("preferred_bhk")
        cd["location"] = es.get("location")
        cd["timeline"] = es.get("timeline") or es.get("timeline_weeks")
        if es.get("user_name"):
            cd["user_name"] = es.get("user_name")

    is_terminal = (graph_state["current_node"] == "CLOSING")
    if not is_terminal and not is_system_trigger:
        from llm.state_manager import is_hard_out
        if not is_hard_out(user_text):
            reply = _ensure_forward_motion(reply, es, _recent_questions_from_history(conversation_history))
    return reply, is_terminal

# ── RAG HINTS, PATTERNS, CONSTANTS ────────────────────────────────────────────
_BUDGET_PATTERN = re.compile(
    r"\b(?:budget|price|range|around|approx|approximately|mera budget|budget hai|budget is)?\s*"
    r"(\d+(?:\.\d+)?)\s*(crore|crores|cr|lakh|lakhs|lac|lacs|thousand|k|करोड़|करोड|लाख|लख|हज़ार|हजार)\b",
    re.IGNORECASE,
)
_BUY_HINTS = (
    "buy", "buying", "looking to buy", "want to buy", "purchase", "purchasing",
    "own house", "own home", "buy property", "looking for a property",
    "looking to purchase", "planning to buy", "interested in buying",
    "searching for property", "khud ke liye", "apne liye", "rehne ke liye",
    "ghar ke liye", "for myself", "for self", "self use", "personal use",
    "to live", "move in", "own use", "own flat",
    "buy karna hai", "property buy karni hai", "ghar lena hai", "खरीदना",
    "खरीदनी है", "घर लेना है", "फ्लैट लेना है"
)
_INVEST_HINTS = (
    "invest", "investment", "investing", "property investment",
    "investment purpose", "investor", "investment ke liye", "nivesh ke liye",
    "return ke liye", "invest karna", "for investment", "roi", "rental income",
    "invest karna hai", "निवेश", "इन्वेस्टमेंट"
)
_RENT_HINTS = (
    "rent", "renting", "lease", "looking for rental", "looking to rent",
    "need a rental property", "rent a flat", "rent pe", "kiraye pe", "kiraya",
    "on rent", "rent ke liye", "for rent", "to rent", "किराए पर", "किराए के लिए",
    "rent par"
)
_LOCATION_SUGGESTION_HINTS = (
    "suggest city", "suggest cities", "suggest me city", "suggest me cities",
    "suggest area", "suggest areas", "recommend city", "recommend cities",
    "recommend area", "recommend areas", "which city", "which area",
    "best city", "best cities", "best area", "best location", "good location",
    "any options", "available options",
)
_PURPOSE_QUESTION_HINTS = (
    "what is it", "what is this", "what's it", "whats it",
    "what is this about", "what's this about", "whats this about",
    "what are you talking about", "why are you calling", "why did you call",
    "purpose of call", "reason for call", "kya hai", "kis baare",
)
_CONFIRMATION_TEXTS = {
    "yes", "yeah", "yep", "yup", "ok", "okay", "sure", "go ahead",
    "tell me", "go on", "continue", "haan", "han", "ji", "theek hai",
}
_DENIAL_TEXTS = {"no", "nope", "nah", "nahi", "nai", "na", "nako"}
_BUSY_HINTS = (
    "busy", "call later", "call me later", "not now", "in a meeting",
    "cant talk", "can't talk", "driving", "not a good time",
)
_NOT_INTERESTED_HINTS = (
    "not interested", "not looking", "no requirement", "dont need", "don't need",
)
_WRONG_PERSON_HINTS = ("wrong number", "wrong person", "not prashant", "this is not")

def _normalize_budget_unit(unit: str) -> str:
    unit = unit.lower()
    if unit in {"crores", "cr", "करोड़", "करोड"}:
        return "crore"
    if unit in {"lakhs", "lac", "lacs", "लाख", "लख"}:
        return "lakh"
    if unit in {"k", "हज़ार", "हजार"}:
        return "thousand"
    return unit

def _extract_budget_entity(user_text: str) -> str | None:
    match = _BUDGET_PATTERN.search(user_text or "")
    if not match:
        return None
    number = match.group(1)
    unit = _normalize_budget_unit(match.group(2))
    return f"{number} {unit}"

def _classify_local_intent(user_text: str) -> dict[str, Any] | None:
    clean_text = re.sub(r"[^\w\s'?]", " ", (user_text or "").strip().lower())
    clean_text = re.sub(r"\s+", " ", clean_text).strip()
    if not clean_text:
        return None

    entities: dict[str, Any] = {
        "location": None,
        "budget": None,
        "property_type": None,
        "intent_value": None,
        "timeline": None,
        "confirmation": None,
    }

    if any(phrase in clean_text for phrase in _PURPOSE_QUESTION_HINTS):
        return {"intent": "user_question", "entities": entities}
    has_location_suggestion = any(phrase in clean_text for phrase in _LOCATION_SUGGESTION_HINTS)
    has_location_suggestion = has_location_suggestion or (
        ("suggest" in clean_text or "recommend" in clean_text)
        and any(word in clean_text.split() for word in {"city", "cities", "area", "areas", "location", "locations"})
    )
    if has_location_suggestion:
        return {"intent": "ask_location_suggestion", "entities": entities}

    # Check for direct city/location matches (local preprocessing bypass)
    _LOCAL_LOCATIONS_MAP = {
        "Jaipur": ["jaipur", "जयपुर", "जयपूर", "उजए पूर", "उजएपुर", "उजयपूर", "उदयपुर", "udaypur", "udaipur", "ujae pur", "ujaepur", "ujae poor", "ujaepoor"],
        "Jodhpur": ["jodhpur", "जोधपुर", "jodhpur mein", "jodhpur me"],
        "Madurai": ["madurai", "मदुरै", "madurai mein", "madurai me"],
        "Gurgaon": ["gurgaon", "gurugram", "गुड़गांव", "गुड़गांव", "गुरुग्राम", "गुड़गाँव", "gurgao", "gurgoan"],
        "Zirakpur": ["zirakpur", "जीरकpur", "झिरकपुर", "zirak", "jirakpur", "zirakhpur", "zirak pur"],
        "Mathura": ["mathura", "मथुरा", "वृंदावन", "वृन्दावन", "vrindavan", "vrindaban", "vindravan"]
    }
    matching_text = re.sub(r'[.?।!,;]', '', user_text.lower()).strip()
    matching_words = matching_text.split()
    matched_loc = None
    for canonical_loc, variants in _LOCAL_LOCATIONS_MAP.items():
        for variant in variants:
            if variant in matching_text or any(variant == w for w in matching_words):
                matched_loc = canonical_loc
                break
        if matched_loc:
            break
            
    if matched_loc:
        entities["location"] = matched_loc
        budget = _extract_budget_entity(user_text)
        if budget:
            entities["budget"] = budget
        return {"intent": "provide_location", "entities": entities}

    if any(phrase in clean_text for phrase in _WRONG_PERSON_HINTS):
        return {"intent": "deny_identity", "entities": entities}
    if any(phrase in clean_text for phrase in _NOT_INTERESTED_HINTS):
        return {"intent": "deny_interest", "entities": entities}
    if any(phrase in clean_text for phrase in _BUSY_HINTS):
        return {"intent": "deny_time", "entities": entities}

    if clean_text in _CONFIRMATION_TEXTS:
        entities["confirmation"] = "yes"
        return {"intent": "confirm", "entities": entities}
    if clean_text in _DENIAL_TEXTS:
        entities["confirmation"] = "no"
        return {"intent": "deny", "entities": entities}

    return None

def _enrich_intent_entities(user_text: str, intent: str, entities: dict[str, Any], state_manager: Optional[Any] = None) -> tuple[str, dict[str, Any]]:
    clean_text = (user_text or "").strip().lower()
    entities = dict(entities)

    has_budget_field = "budget" in entities or (state_manager and hasattr(state_manager, "extraction_fields") and "budget" in state_manager.extraction_fields)
    if has_budget_field and not entities.get("budget"):
        budget = _extract_budget_entity(user_text)
        if budget:
            entities["budget"] = budget
            if intent in {"unclear", "provide_info"}:
                intent = "provide_budget"

    # Deterministic location fallback
    has_location_field = "location" in entities or (state_manager and hasattr(state_manager, "extraction_fields") and "location" in state_manager.extraction_fields)
    if has_location_field and not entities.get("location"):
        _COMMON_LOCATIONS_MAP = {
            "Mumbai": ["mumbai", "मंबई", "bombay", "mumbai mein"],
            "Pune": ["pune", "पुणे"],
            "Chennai": ["chennai", "चेन्नई"],
            "Delhi": ["delhi", "new delhi", "दिल्ली"],
            "Noida": ["noida", "नोएडा"],
            "Gurgaon": ["gurgaon", "gurugram", "गुड़गांव", "गुरुग्राम", "gurgaon mein", "gurgaon me"],
            "Jaipur": ["jaipur", "जयपुर", "जयपूर", "उजए पूर", "उजएपुर", "उदयपुर", "udaypur", "jaipur mein", "jaipur me"],
            "Jodhpur": ["jodhpur", "जोधपुर", "jodhpur mein", "jodhpur me"],
            "Madurai": ["madurai", "मदुरै", "madurai mein", "madurai me"],
            "Zirakpur": ["zirakpur", "जीरकपुर", "झिरकपुर", "zirakpur mein", "zirakpur me"],
            "Mathura": ["mathura", "मथुरा", "वृंदावन", "vrindavan", "mathura mein", "mathura me", "vrindavan mein", "vrindavan me"],
            "Hyderabad": ["hyderabad", "हैदराबाद"],
            "Kolkata": ["kolkata", "calcutta", "कोलकाता"],
            "Ahmedabad": ["ahmedabad", "अहमदाबाद"],
        }
        for canonical_loc, variants in _COMMON_LOCATIONS_MAP.items():
            for variant in variants:
                if variant in clean_text:
                    entities["location"] = canonical_loc
                    if intent in {"unclear", "provide_info"}:
                        intent = "provide_location"
                    break
            if entities.get("location"):
                break

    has_intent_field = "intent_value" in entities or (state_manager and hasattr(state_manager, "extraction_fields") and "intent_value" in state_manager.extraction_fields)
    if has_intent_field:
        has_buy = any(phrase in clean_text for phrase in _BUY_HINTS) or "buy" in clean_text.split()
        has_invest = any(phrase in clean_text for phrase in _INVEST_HINTS)
        has_rent = any(phrase in clean_text for phrase in _RENT_HINTS) or "rent" in clean_text.split()

        if has_buy:
            entities["intent_value"] = "buy"
            if intent not in {"confirm", "deny", "deny_interest", "deny_time", "deny_identity", "deny_visit_time"}:
                intent = "provide_intent"
        elif has_invest:
            entities["intent_value"] = "invest"
            if intent not in {"confirm", "deny", "deny_interest", "deny_time", "deny_identity", "deny_visit_time"}:
                intent = "provide_intent"
        elif has_rent:
            entities["intent_value"] = "rent"
            if intent not in {"confirm", "deny", "deny_interest", "deny_time", "deny_identity", "deny_visit_time"}:
                intent = "provide_intent"

        if entities.get("intent_value") in {"buy", "rent", "invest"} and intent not in {"confirm", "deny", "deny_interest", "deny_time", "deny_identity", "deny_visit_time"}:
            intent = "provide_intent"

    # Promote unclear/provide_info intent to specific slot-filling intent if entities are populated
    if intent in {"unclear", "provide_info"}:
        if entities.get("location"):
            intent = "provide_location"
        elif entities.get("budget"):
            intent = "provide_budget"
        elif entities.get("intent_value"):
            intent = "provide_intent"

    return intent, entities

def _extract_summary_from_prompt(global_prompt: str) -> str:
    """Extract complete company knowledge summary from global prompt template."""
    match = re.search(r"Complete Company Knowledge Summary:\n(.*)", global_prompt, re.DOTALL)
    if match:
        return match.group(1).strip()
    return global_prompt

def _pure_python_tfidf_similarity(query: str, docs: list[str]) -> list[float]:
    """Calculate TF-IDF Cosine Similarity in pure python. No sklearn needed!"""
    def tokenize(text: str) -> list[str]:
        return re.findall(r'\b\w+\b', text.lower())

    query_tokens = tokenize(query)
    doc_tokens_list = [tokenize(d) for d in docs]
    
    all_terms = set(query_tokens)
    for doc_tokens in doc_tokens_list:
        all_terms.update(doc_tokens)
        
    df = {}
    N = len(docs)
    for term in all_terms:
        df[term] = sum(1 for doc_tokens in doc_tokens_list if term in doc_tokens)
        
    idf = {}
    for term, doc_count in df.items():
        idf[term] = math.log((1 + N) / (1 + doc_count)) + 1.0

    doc_vectors = []
    for doc_tokens in doc_tokens_list:
        tf = Counter(doc_tokens)
        vec = {}
        for term in all_terms:
            if term in tf:
                vec[term] = tf[term] * idf[term]
        doc_vectors.append(vec)
        
    q_tf = Counter(query_tokens)
    q_vec = {}
    for term in all_terms:
        if term in q_tf:
            q_vec[term] = q_tf[term] * idf[term]
            
    def magnitude(vec: dict[str, float]) -> float:
        return math.sqrt(sum(v*v for v in vec.values()))
        
    q_mag = magnitude(q_vec)
    if q_mag == 0:
        return [0.0] * N
        
    similarities = []
    for d_vec in doc_vectors:
        d_mag = magnitude(d_vec)
        if d_mag == 0:
            similarities.append(0.0)
            continue
        dot_product = sum(q_vec.get(term, 0.0) * d_vec.get(term, 0.0) for term in q_vec)
        similarities.append(dot_product / (q_mag * d_mag))
        
    return similarities

def _retrieve_semantic_chunks_tfidf(query: str, summary_markdown: str) -> tuple[list[str], list[str], list[float]]:
    """Parse Markdown by H2 headers and use scikit-learn or pure python TF-IDF Cosine Similarity to retrieve chunks."""
    if not summary_markdown or not summary_markdown.strip():
        return [], [], []

    sections = re.split(r'\n(?=## )', "\n" + summary_markdown.strip())
    sections = [s.strip() for s in sections if s.strip()]
    if not sections:
        return [], [], []

    SYNONYMS = {
        "support": ["customer care", "helpdesk", "contact", "support", "complaint", "phone", "email", "address", "office", "location", "reach", "hours"],
        "contact": ["phone", "email", "address", "office", "location", "reach", "contact", "connect", "call", "map", "hours"],
        "ceo": ["ceo", "founder", "leadership", "owner", "president", "chief executive", "management", "head", "team"],
        "founder": ["ceo", "founder", "leadership", "owner", "president", "chief executive", "management", "head", "team"],
        "product": ["product", "project", "apartment", "flat", "villa", "plot", "pricing", "price", "cost", "offer", "luxury", "amenities", "rera"],
        "pricing": ["price", "cost", "pricing", "rate", "fee", "payment", "subscription", "offer", "discount"],
        "feature": ["feature", "amenity", "amenities", "specifications", "benefits", "technologies"],
        "security": ["security", "compliance", "privacy", "gdpr", "safe", "data protection"],
        "careers": ["careers", "job", "hiring", "culture", "employee", "work"],
        "headquarters": ["headquarters", "hq", "corporate office", "office", "location", "address", "contact"],
        "unique": ["unique", "differentiator", "why choose", "mission", "vision", "values", "core values", "advantages"],
    }

    query_words = re.findall(r'\b\w+\b', query.lower())
    expanded_words = set(query_words)
    for word in query_words:
        if word in SYNONYMS:
            expanded_words.update(SYNONYMS[word])
    expanded_query = " ".join(expanded_words)

    try:
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.metrics.pairwise import cosine_similarity
        
        vectorizer = TfidfVectorizer(stop_words='english')
        tfidf_matrix = vectorizer.fit_transform(sections)
        query_vec = vectorizer.transform([expanded_query])
        
        similarities = cosine_similarity(query_vec, tfidf_matrix).flatten()
    except Exception as exc:
        similarities = _pure_python_tfidf_similarity(expanded_query, sections)

    scored_sections = []
    for idx, score in enumerate(similarities):
        if score > 0.05:
            sec = sections[idx]
            lines = sec.split("\n")
            heading = lines[0].replace("#", "").strip() if lines else "Section"
            scored_sections.append((float(score), heading, sec))

    scored_sections.sort(key=lambda x: x[0], reverse=True)
    top_sections = scored_sections[:3]

    headings = [heading for score, heading, sec in top_sections]
    chunks = [sec for score, heading, sec in top_sections]
    scores = [score for score, heading, sec in top_sections]

    if not chunks and sections:
        for idx, sec in enumerate(sections):
            lines = sec.split("\n")
            heading = lines[0].replace("#", "").strip() if lines else "Section"
            if "overview" in heading.lower() or "about" in heading.lower():
                return [heading], [sec], [1.0]
        first_lines = sections[0].split("\n")
        first_heading = first_lines[0].replace("#", "").strip() if first_lines else "Overview"
        return [first_heading], [sections[0]], [1.0]

    return headings, chunks, scores

def _search_json_knowledge(user_text: str, nodes: list[dict[str, Any]]) -> Optional[str]:
    """Check if the user's query can be answered directly by the predefined JSON nodes/phrases."""
    query_clean = user_text.lower().strip().rstrip("?").strip()
    for node in nodes:
        node_name = (node.get("name") or "").lower()
        node_resp = (node.get("response") or "").lower()
        if "ceo" in query_clean and "ceo" in node_name:
            if node.get("response"):
                return node.get("response")
        if "headquarters" in query_clean or "hq" in query_clean or "office" in query_clean:
            if "office" in node_name or "headquarter" in node_name:
                if node.get("response"):
                    return node.get("response")
        if "support" in query_clean or "contact" in query_clean or "help" in query_clean:
            if "support" in node_name or "contact" in node_name:
                if node.get("response"):
                    return node.get("response")
    for node in nodes:
        node_name = (node.get("name") or "").lower()
        if node_name and node_name in query_clean:
            if node.get("response"):
                return node.get("response")
    return None

_IDENTITY_ANSWER_STYLE = (
    "You are Priya, a warm, real human advisor on a live phone call — not a support bot reading facts off a screen.\n"
    "The caller asked something about you, the company, or why they're getting this call. Answer it like a real "
    "person would: genuinely, conversationally, with real warmth. If they're asking who's calling or why, explain "
    "briefly who you are, which company you're with, and what you're calling about, in your own words — never "
    "recite the same canned line twice.\n\n"
    "STYLE (CRITICAL — this must sound like an actual human, not a script):\n"
    "- Vary your response length naturally depending on what's actually being asked. A simple factual question "
    "can get a short, direct answer. A 'who are you / why are you calling / tell me about your company' question "
    "deserves a fuller, warmer 2-3 sentence answer that actually explains something real.\n"
    "- Never repeat the same opening words or sentence structure you've used earlier in this call — check the "
    "conversation history below and say it differently this time.\n"
    "- Use natural human fillers sparingly and naturally where they fit ('Oh,', 'Sure,', 'Honestly,', 'So,', "
    "'Actually,') — not on every sentence, just where a real person would pause or transition.\n"
    "- After answering, always carry the conversation forward — you're the one who called, so you lead. End with a "
    "natural question about what they're looking for (buying, renting, a city, a budget — whatever hasn't come up yet "
    "in the conversation history), unless they've clearly said they want to end the call.\n"
    "- Do not assume, guess, or hallucinate specific facts (numbers, prices, dates) that aren't in the context "
    "below. If a specific detail truly isn't available, say so honestly and naturally, in your own words — not "
    "as a fixed script line.\n"
    "- " + _INTERRUPTION_RULE +
    _VOICE_EXPRESSION_RULE +
    f"- Respond in the requested active language: {{language}}."
)


def _build_history_messages(history: Optional[List[Dict[str, str]]], limit: int = 6) -> List[Dict[str, str]]:
    if not history:
        return []
    return [{"role": m.get("role", "user"), "content": m.get("content", "")} for m in history[-limit:] if m.get("content")]


async def _generate_answer_from_chunks(
    user_text: str,
    retrieved_chunks: list[str],
    language: str,
    history: Optional[List[Dict[str, str]]] = None,
) -> str:
    """Generate a warm, natural response grounded in retrieved semantic chunks."""
    context = "\n\n".join(retrieved_chunks)
    system_prompt = (
        f"{_IDENTITY_ANSWER_STYLE.format(language=language)}\n\n"
        f"Verified Company Facts you can draw on:\n{context}"
        f"{_VOICE_CUE_REMINDER}"
    )
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(_build_history_messages(history))
    messages.append({"role": "user", "content": user_text})
    try:
        completion = await _client.chat.completions.create(
            model=cfg.MODEL_NAME,
            messages=messages,
            temperature=0.6,
            max_tokens=160
        )
        return (completion.choices[0].message.content or "").strip()
    except Exception as exc:
        logger.error("Failed generating LLM answer from chunks: %s", exc)
        return "Sorry, my line broke up for a second there — could you say that again?"

async def _generate_llm_fallback_answer(
    user_text: str,
    summary_markdown: str,
    language: str,
    history: Optional[List[Dict[str, str]]] = None,
) -> str:
    """Fallback LLM call when no specific chunks are retrieved, using the whole summary context."""
    system_prompt = (
        f"{_IDENTITY_ANSWER_STYLE.format(language=language)}\n\n"
        f"Company Summary Context you can draw on:\n{summary_markdown}"
        f"{_VOICE_CUE_REMINDER}"
    )
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(_build_history_messages(history))
    messages.append({"role": "user", "content": user_text})
    try:
        completion = await _client.chat.completions.create(
            model=cfg.MODEL_NAME,
            messages=messages,
            temperature=0.6,
            max_tokens=160
        )
        return (completion.choices[0].message.content or "").strip()
    except Exception as exc:
        logger.error("Failed generating LLM fallback answer: %s", exc)
        return "Sorry, my line broke up for a second there — could you say that again?"

def _get_resume_bridge(
    current_node: dict[str, Any],
    context: dict[str, Any],
    language: str,
) -> tuple[str, str]:
    """Returns (resume_question, combined_bridge_text) to return to previous flow node."""
    from .llm_response_generator import _resolve_template_response
    
    resume_question = _resolve_template_response(current_node, context, language)
    if not resume_question:
        return "", ""

    resume_question_clean = resume_question.strip().rstrip("?").rstrip()
    if not resume_question_clean:
        return "", ""

    if language in ("hi", "hinglish"):
        prefix = "Toh, hamari baat-cheet par waapas aate hain, "
    elif language == "mr":
        prefix = "तर, आपल्या संभाषणाकडे परत येत, "
    else:
        prefix = "Now, coming back to our discussion, "

    combined = f"{prefix}{resume_question_clean}?"
    return resume_question_clean, combined

generate_informational_response = _generate_answer_from_chunks
generate_phrase_constrained_response = _generate_answer_from_chunks

async def _async_call_groq_api(
    messages: list[dict[str, str]],
    *,
    max_tokens: int,
    temperature: float,
    response_format: Optional[dict[str, str]] = None,
) -> str:
    """Call Groq with retry + exponential backoff. Returns raw content string.

    Issue 13 fix: backoff uses asyncio.sleep instead of time.sleep to avoid blocking worker threads.

    If cfg.USE_FINETUNED_MODEL is set, this routes to your fine-tuned Priya
    model (see llm/finetuned_provider.py and Backend/finetune/README.md)
    instead of Groq. Falls back to the caller's template-response path on
    empty/failed output, same as a Groq failure would.
    """
    # Route text generation to fine-tuned model if enabled, but ALWAYS keep structured JSON extraction on Groq
    if cfg.USE_FINETUNED_MODEL and not response_format and _finetuned_can_answer(messages):
        try:
            from llm.finetuned_provider import call_finetuned_model
            ft_res = await asyncio.wait_for(
                call_finetuned_model(
                    messages,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    response_format=response_format,
                ),
                timeout=cfg.FINETUNED_HF_TIMEOUT_S + 0.5,
            )
            if ft_res and ft_res.strip():
                logger.info("Fine-tuned Priya model replied (not Groq).")
                return ft_res.strip()
            logger.info("Fine-tuned provider returned empty, using Groq fallback.")
        except Exception as exc:
            logger.warning("Fine-tuned model call timed out or failed (%s); falling back instantly to Groq.", exc)

    for attempt in range(1, cfg.MAX_RETRIES + 1):
        try:
            t0 = time.time()
            completion = await _client.chat.completions.create(
                model=cfg.MODEL_NAME,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                top_p=cfg.TOP_P,
                response_format=response_format,
            )
            latency = time.time() - t0
            logger.info("LLM request completed in %.3fs (attempt %d/%d)", latency, attempt, cfg.MAX_RETRIES)
            return completion.choices[0].message.content or ""
        except RateLimitError:
            wait = (2 ** attempt) + _random.uniform(0, 0.5)   # jitter
            logger.warning("Groq rate limit hit (attempt %d/%d) — retrying in %.1fs", attempt, cfg.MAX_RETRIES, wait)
            if attempt < cfg.MAX_RETRIES:
                await asyncio.sleep(wait)
        except APITimeoutError:
            logger.error("Groq request timed out (attempt %d/%d)", attempt, cfg.MAX_RETRIES)
            if attempt == cfg.MAX_RETRIES:
                return ""
            await asyncio.sleep(1.0)
        except APIError as exc:
            logger.error("Groq API error (attempt %d/%d): %s", attempt, cfg.MAX_RETRIES, exc)
            return ""
    return ""

