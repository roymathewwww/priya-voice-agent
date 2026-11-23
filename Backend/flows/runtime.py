"""Runtime processors for the local voice pipeline."""

import asyncio
from collections import deque
from dataclasses import dataclass
from difflib import SequenceMatcher
import logging
import os
import random
import re
import time
import concurrent.futures
import uuid

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

try:
    import torch
except ImportError:
    torch = None

_executor = concurrent.futures.ThreadPoolExecutor(max_workers=30)

# ── TTS generator sentinel (Fix #1: StopIteration in run_in_executor) ─────
# PEP 479 converts StopIteration raised inside a Future into RuntimeError.
# We catch it inside the thread before it can escape.
_GENERATOR_SENTINEL = object()


def _env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


# Barge-in: how sure the VAD must be that the caller is talking, and for how long,
# before the agent stops (short "haan"/"hmm" backchannels usually stay under this).
# 0.6 rather than 0.75: the browser's echo cancellation muffles the caller while the agent's
# audio plays, so their real speech often scores 0.6-0.75. Echo that slips through is still
# caught afterwards by _barge_false_alarm_reason (transcript matches the agent's own words).
_BARGE_IN_PROB = float(os.getenv("STT_BARGE_IN_PROB", "0.6"))
_BARGE_IN_MIN_MS = float(os.getenv("STT_BARGE_IN_MIN_MS", "350"))
# Quiet frames (32ms each) allowed inside an interruption before it no longer counts.
_BARGE_IN_MAX_DIPS = int(os.getenv("STT_BARGE_IN_MAX_DIPS", "5"))
# End of turn: after a pause this long, transcribe what they said so far (in the background)
# and ask Smart Turn whether they sound done; the longest silence we'll wait through when their
# words or voice say they're mid-thought; and the wait when the words look finished but the
# voice doesn't.
_SMART_TURN_PAUSE_MS = float(os.getenv("STT_SMART_TURN_PAUSE_MS", "250"))
_SMART_TURN_MAX_SILENCE_MS = float(os.getenv("STT_SMART_TURN_MAX_SILENCE_MS", "2000"))
_FINISHED_WORDS_WAIT_MS = float(os.getenv("STT_FINISHED_WORDS_WAIT_MS", "800"))
# Sentences of one reply synthesized at the same time (the TTS plan's concurrent-stream limit).
_TTS_PARALLEL_SENTENCES = max(1, int(os.getenv("TTS_MAX_PARALLEL_SENTENCES", "2")))


def _safe_next(gen):
    """Call next(gen) inside a thread. Returns _GENERATOR_SENTINEL on StopIteration."""
    try:
        return next(gen)
    except StopIteration:
        return _GENERATOR_SENTINEL
_ml_semaphore = asyncio.Semaphore(4)

try:
    from pipecat.frames.frames import AudioRawFrame, Frame, TextFrame, CancelFrame, EndFrame, SystemFrame
    from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
except ImportError:
    logging.error("pipecat-ai is not installed. Pipeline will fail.")
    FrameProcessor = object
    FrameDirection = None
    Frame = None
    TextFrame = None
    AudioRawFrame = None
    CancelFrame = None
    EndFrame = None
    SystemFrame = object

from llm.llm import generate_response
from llm.flow_engine import describe_node
from llm.language_utils import LanguageTracker, analyze_user_text, localize_template
from llm.state_manager import StateManager
from llm.pipeline_logger import pipeline_logger
from pipecat.frames.frames import StartFrame
from stt import config as stt_cfg

# Root-relative path for the agent schema
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE_SCHEMA_PATH = os.path.join(_ROOT, "Updated_Real_Estate_Agent.json")
CALL_CONNECTED_TRIGGER = "[System: The call has just been connected. No user has spoken yet. Speak only for the current conversation node and do not transition.]"

try:
    from stt.stt import prewarm as stt_prewarm, transcribe_audio
except ImportError:
    logging.warning("stt.stt.transcribe_audio not available yet. Using mock STT.")

    def transcribe_audio(audio_chunk: bytes, agent_id: str = "default", language: str | None = None) -> str:
        return "mock transcription"

    def stt_prewarm(agent_id: str = "default", provider_override: str | None = None) -> None:
        pass

try:
    from tts import generate_speech_stream, prewarm as tts_prewarm
    from tts.expression import has_cues, infer_emotion, sentence_pairs, strip_cues
except ImportError:
    logging.warning("tts engine not found. Using mock TTS.")

    def generate_speech_stream(
        text: str,
        preferred_language: str | None = None,
        agent_id: str = "default",
    ):
        return iter([])

    def tts_prewarm(provider_override: str | None = None, agent_id: str = "default") -> None:
        pass

    def has_cues(text: str | None) -> bool:
        return False

    def strip_cues(text: str) -> str:
        return text

    def sentence_pairs(expressive: str, split):
        return None

    def infer_emotion(sentence: str):
        return None

logger = logging.getLogger(__name__)

_GARBAGE_SINGLE_WORDS = {
    "ah", "bb", "eh", "er", "hm", "hmm", "mm", "oh", "uh", "um",
}
_SHORT_VALID_UTTERANCES = {"hello", "hi", "yeah", "yes", "no", "ok", "okay"}
_KNOWN_HALLUCINATION_PHRASES = (
    "if you have any questions please let me know",
    "mbc news",
    "please subscribe",
    "thanks for watching",
    "thank you for watching",
)


class AgentTextFrame(TextFrame):
    def __init__(self, text: str, language: str = "en"):
        super().__init__(text)
        self.language = language


@dataclass
class BargeInFrame(SystemFrame):
    """The caller started talking over the agent: stop the agent's audio now.

    A dedicated frame rather than CancelFrame, which in Pipecat means "stop the
    whole pipeline" and could end the call. `gen_id` is the reply that was cut off,
    so sinks can drop any of its audio still queued behind this frame."""

    gen_id: int = -1


@dataclass
class ResumeSpeakingFrame(SystemFrame):
    """A barge-in was only a backchannel ("haan", "okay"), noise or echo: carry on
    with what the agent was saying."""


class VoiceTurnState:
    """Shared speaking state between the STT, LLM and TTS processors."""

    # Covers the client's jitter-buffer lead and network delay: playback ends a bit
    # after the server's estimate.
    _PLAYBACK_TAIL_S = 0.2

    def __init__(self):
        self.tts_active = False
        self.tts_release_at = 0.0
        self.session_language = "en"
        # When the caller's device will finish playing the agent audio sent so far.
        # Audio is synthesized faster than real time, so this outlasts synthesis.
        self.playback_until = 0.0
        self.reply: dict | None = None
        self.interruption: dict | None = None

    def is_stt_blocked(self) -> bool:
        return self.tts_active or time.monotonic() < self.tts_release_at

    def is_agent_audible(self) -> bool:
        return time.monotonic() < self.playback_until + self._PLAYBACK_TAIL_S

    def begin_reply(
        self, gen_id: int, sentences: list[str], heard_prefix: str = "", voiced: list[str] | None = None
    ) -> None:
        """Start tracking a reply. `heard_prefix` is what the caller already heard of it
        when this reply picks up after an interruption; `voiced` is each sentence as sent to
        the voice engine, with its delivery cues (tts/expression.py)."""
        voiced = voiced if voiced and len(voiced) == len(sentences) else sentences
        self.reply = {
            "gen_id": gen_id,
            "sentences": [{"text": s, "voiced": v, "secs": 0.0, "done": False} for s, v in zip(sentences, voiced)],
            "sent_s": 0.0,
            "prefix": heard_prefix,
        }

    def note_audio(self, gen_id: int, sentence_idx: int, seconds: float) -> None:
        """Record agent audio sent to the caller, extending the playback timeline."""
        reply = self.reply
        if not reply or reply["gen_id"] != gen_id:
            return  # audio from a reply that was cut off or superseded never gets played
        now = time.monotonic()
        if reply["sent_s"] == 0.0:
            # The client drops the previous reply's audio when a new generation starts.
            self.playback_until = now
        reply["sent_s"] += seconds
        if 0 <= sentence_idx < len(reply["sentences"]):
            reply["sentences"][sentence_idx]["secs"] += seconds
        self.playback_until = max(now, self.playback_until) + seconds

    def note_sentence_done(self, gen_id: int, sentence_idx: int) -> None:
        reply = self.reply
        if reply and reply["gen_id"] == gen_id and 0 <= sentence_idx < len(reply["sentences"]):
            reply["sentences"][sentence_idx]["done"] = True

    def interrupt(self) -> dict | None:
        """The caller barged in: stop tracking playback and work out what they heard.

        Returns what was played ("heard"; "done" is just the complete sentences), the text
        to say if we pick up again ("resume", restarting the sentence that was cut off), and
        how many words they missed ("unheard_words")."""
        reply, self.reply = self.reply, None
        still_queued_s = max(0.0, self.playback_until - time.monotonic())
        self.playback_until = 0.0
        self.interruption = None
        if not reply:
            return None
        # If no audio has gone out yet, the caller heard none of it: they were still talking.
        heard_s = reply["sent_s"] - still_queued_s
        done, partial, resume, resume_voiced, elapsed = [], [], [], [], 0.0
        for sentence in reply["sentences"]:
            text, secs = sentence["text"], sentence["secs"]
            if not resume and sentence["done"] and elapsed + secs <= heard_s:
                done.append(text)
            else:
                if not resume and secs > 0:
                    words = text.split()
                    # Audio not fully synthesized yet: estimate its length at ~2.6 words/sec.
                    total_s = secs if sentence["done"] else max(secs, len(words) / 2.6)
                    partial = words[: int(len(words) * max(0.0, heard_s - elapsed) / total_s)]
                resume.append(text)
                resume_voiced.append(sentence["voiced"])
            elapsed += secs
        done_text = " ".join([reply["prefix"], *done]).strip()
        unsaid = " ".join(resume).split()[len(partial):]
        if not unsaid:
            return None  # they only talked over the very end of it
        self.interruption = {
            "heard": " ".join([done_text, *partial]).strip(),
            "done": done_text,
            "resume": " ".join(resume),
            "resume_voiced": " ".join(resume_voiced),
            "unsaid": " ".join(unsaid),
            "unheard_words": len(unsaid),
        }
        return self.interruption

    def mark_tts_started(self) -> None:
        self.tts_active = True
        self.tts_release_at = 0.0

    def mark_tts_finished(self, cooldown_ms: int = stt_cfg.POST_TTS_STT_COOLDOWN_MS, duration_s: float = 0.0) -> None:
        self.tts_active = False
        # Do not block STT for full playback duration so user speech is immediately captured
        self.tts_release_at = time.monotonic() + (cooldown_ms / 1000.0)


class RealEstateLLMProcessor(FrameProcessor):
    """Turn user transcripts into LLM responses and manage node states with GenID sync."""

    def __init__(self, turn_state: VoiceTurnState | None = None):
        super().__init__()
        self.turn_state = turn_state
        self.history: list[dict[str, str]] = []
        self.current_language = "en"
        self.language_tracker = LanguageTracker(initial_language=self.current_language)
        self.last_user_text = ""
        self.last_user_at = 0.0
        self._booted = False
        self.state_manager = StateManager(STATE_SCHEMA_PATH)
        self._current_gen_id = 0
        # Only used if every LLM model fails; the caller was heard fine, it's our side that lagged.
        self._fallback_replies = [
            "Sorry, my line glitched for a second there. Could you say that once more?",
            "Oh, sorry, I lost you for a moment. What was that?",
            "Apologies, my connection dropped for a second. Could you repeat that last bit?",
        ]

    def _fallback_reply(self) -> str:
        return "[apologetic] " + localize_template(random.choice(self._fallback_replies), self.current_language)

    def _current_node(self) -> dict | None:
        """The flow node the call is at, sent with each reply so live views can show it."""
        try:
            return describe_node(self.state_manager) if self.state_manager else None
        except Exception as exc:
            logger.debug("[PIPELINE] LLM -> could not describe current node: %s", exc)
            return None

    async def process_frame(self, frame: Frame, direction: FrameDirection = None):  # type: ignore
        print("LLM RECEIVED:", type(frame), frame, direction)
        frame_type = type(frame).__name__
        frame_text = getattr(frame, "text", None)
        if frame_text is not None:
            logger.info(
                "[PIPELINE] LLM <- Frame type=%s direction=%s text=%s",
                frame_type,
                direction,
                str(frame_text),
            )
        else:
            logger.info("[PIPELINE] LLM <- Frame type=%s direction=%s", frame_type, direction)

        # Keep barge-in cancel signalling flowing to TTS, but avoid tripping
        # base-processor cancellation state for this LLM stage.
        if isinstance(frame, CancelFrame):
            logger.info("[PIPELINE] LLM -> Forwarding CancelFrame downstream")
            try:
                await self.push_frame(frame, direction)
                logger.info("[PIPELINE] LLM -> Forwarded non-text frame type=%s", frame_type)
            except BaseException as exc:
                logger.error("[PIPELINE] LLM -> Failed forwarding non-text frame type=%s: %s", frame_type, exc)
            return

        if isinstance(frame, ResumeSpeakingFrame):
            await self._resume_interrupted_reply(direction)
            return

        try:
            await super().process_frame(frame, direction)
        except BaseException as exc:
            logger.error("[PIPELINE] LLM -> super().process_frame failed for type=%s: %s", frame_type, exc)
            # Continue for transcript frames so STT -> LLM -> TTS cannot be blocked.
            is_text_like = isinstance(frame, TextFrame) or hasattr(frame, "text")
            if not is_text_like and not isinstance(frame, StartFrame):
                return

        if isinstance(frame, StartFrame) and not self._booted:
            self._booted = True
            # reset_state() clears conversation_data, which also held the caller's name the call
            # was started with; keep it so the agent can greet them by name.
            known = {k: self.state_manager.conversation_data.get(k) for k in ("name", "lead_name")}
            self.state_manager.reset_state()
            self.state_manager.conversation_data.update({k: v for k, v in known.items() if v})
            pipeline_logger.log_event("call_started", {"start_node": self.state_manager.start_node_id})
            await self.push_frame(frame, direction)

            logger.info("[PIPELINE] LLM -> Received StartFrame. Triggering initial greeting...")
            try:
                # 2. CIRCUIT BREAKER (Timeout) — allow 8s for two sequential LLM calls
                result = await asyncio.wait_for(generate_response(
                    user_text=CALL_CONNECTED_TRIGGER,
                    conversation_history=self.history,
                    language=self.current_language,
                    state_manager=self.state_manager,
                    allow_transition=False,
                ), timeout=8.0)
                # generate_response returns (reply_text, is_terminal) tuple
                if isinstance(result, tuple):
                    reply = result[0]
                else:
                    reply = result
            except BaseException as exc:
                logger.warning("[PIPELINE] LLM -> Start greeting fallback due to error: %s", exc)
                reply = "Hello, how can I help you today?"

            if reply:
                # The opener is written to be cheerful; say it that way.
                voiced = reply if has_cues(reply) else f"[happy] {reply}"
                reply = strip_cues(reply)
                self.history.append({"role": "assistant", "content": reply})
                frame_out = AgentTextFrame(reply, language=self.current_language)
                _ensure_frame_runtime_attrs(frame_out)
                frame_out.gen_id = self._current_gen_id
                frame_out.voiced_text = voiced
                frame_out.node = self._current_node()
                self._track_reply(frame_out)
                await self.push_frame(frame_out, direction)
            return

        # Accept text-like frames defensively to avoid strict class-mismatch drops.
        is_text_like = isinstance(frame, TextFrame) or hasattr(frame, "text")
        if not is_text_like:
            logger.info("[PIPELINE] LLM -> Passing through non-text frame type=%s", frame_type)
            try:
                await self.push_frame(frame, direction)
                logger.info("[PIPELINE] LLM -> Forwarded non-text frame type=%s", frame_type)
            except BaseException as exc:
                logger.error("[PIPELINE] LLM -> Failed forwarding non-text frame type=%s: %s", frame_type, exc)
            return

        user_text = str(getattr(frame, "text", "")).strip()
        if not user_text:
            logger.info("[PIPELINE] LLM -> Empty text payload received from frame type=%s", frame_type)
            return

        # ISSUE 2 FIX: Ignore all transcripts after reaching a terminal state
        if self.state_manager and getattr(self.state_manager, "_session_ended", False):
            logger.warning("[PIPELINE] LLM -> Transcript ignored. Conversation already completed.")
            return

        logger.info("[PIPELINE] LLM <- User transcript (%s): %s", type(frame).__name__, user_text)

        # Always process transcript frames (no strict intent/node filtering at this layer).
        user_analysis = analyze_user_text(user_text, fallback=self.current_language)
        if user_analysis.actionable and user_analysis.cleaned_text:
            user_text = user_analysis.cleaned_text
        last_assistant = next(
            (
                item.get("content", "")
                for item in reversed(self.history)
                if item.get("role") == "assistant"
            ),
            "",
        )
        current_node = self.state_manager.get_current_node() if self.state_manager else None
        current_prompt = ""
        if isinstance(current_node, dict):
            current_prompt = str(current_node.get("response") or "")
        if _is_likely_agent_echo(user_text, last_assistant, current_prompt):
            logger.info("[PIPELINE] LLM -> Dropping likely agent echo transcript: %s", user_text)
            if self.turn_state and self.turn_state.interruption:
                await self._resume_interrupted_reply(direction)
            return

        # 1. INCREMENT GEN_ID on every non-empty user turn that reaches LLM
        self._current_gen_id += 1
        logger.info("New User Turn: gen_id = %d", self._current_gen_id)
        self.last_user_text = user_text
        self.last_user_at = time.monotonic()
        if user_analysis.actionable:
            self.current_language, _ = self.language_tracker.observe(user_text)
            if self.turn_state:
                self.turn_state.session_language = self.current_language
        
        # Sync User Text Frame with current GenID
        _ensure_frame_runtime_attrs(frame)
        frame.gen_id = self._current_gen_id
        try:
            await self.push_frame(frame, direction)
            logger.info("[PIPELINE] LLM -> Forwarded user transcript frame gen_id=%d", self._current_gen_id)
        except BaseException as exc:
            logger.error("[PIPELINE] LLM -> Failed forwarding user transcript frame: %s", exc)

        logger.info("[PIPELINE] LLM -> Generating response for transcript: %s", user_text)
        # PRE-TTS FILLER (Latency Masking) — only enabled when TTS_FILLER_ENABLED=true
        # Disabled by default when using local Indic Parler (no cloud latency to mask)
        _filler_enabled = os.getenv("TTS_FILLER_ENABLED", "false").strip().lower() in ("1", "true", "yes")
        if _filler_enabled:
            try:
                from flows.audio_fillers import get_random_filler
                filler_audio = get_random_filler()
                if filler_audio:
                    filler_frame = AudioRawFrame(audio=filler_audio, sample_rate=24000, num_channels=1)
                    _ensure_frame_runtime_attrs(filler_frame)
                    await self.push_frame(filler_frame, direction)
                    logger.info("[PIPELINE] LLM -> Injected pre-TTS filler audio (%d bytes)", len(filler_audio))
            except Exception as e:
                logger.warning("[PIPELINE] LLM -> Failed to inject filler audio: %s", e)

        llm_failed = False
        is_terminal = False
        interrupted = self._annotate_interrupted_reply()
        try:
            # 2. CIRCUIT BREAKER (Timeout). Each LLM call already moves to a backup model when
            # one is slow or rate-limited, so this only trips if every model is failing.
            reply, is_terminal = await asyncio.wait_for(generate_response(
                user_text,
                self.history,
                self.current_language,
                state_manager=self.state_manager
            ), timeout=12.0)
        except asyncio.TimeoutError:
            logger.warning("LLM Timeout — keeping call open and prompting user.")
            llm_failed = True
            is_terminal = False
            reply = self._fallback_reply()
        except BaseException as exc:
            logger.error("[PIPELINE] LLM -> Generation error after STT handoff: %s", exc)
            llm_failed = True
            is_terminal = False
            # Keep session alive even if state logic reaches a terminal branch.
            if isinstance(exc, KeyboardInterrupt):
                try:
                    self.state_manager.reset_state()
                    logger.warning("[PIPELINE] LLM -> State reset after terminal-state interrupt.")
                except Exception:
                    pass
            reply = self._fallback_reply()

        if interrupted:
            self._settle_interrupted_reply(*interrupted)

        # The reply carries delivery cues for the voice ("[excited] Oh, lovely!"); the
        # transcript, history and everything else get it as said.
        voiced = reply
        reply = strip_cues(reply) if reply else reply

        # Only use fallback when the model actually failed.
        if not reply:
            if llm_failed:
                logger.warning("[PIPELINE] LLM -> Empty reply after LLM failure, using fallback response.")
                voiced = self._fallback_reply()
                reply = strip_cues(voiced)
            else:
                logger.warning("[PIPELINE] LLM -> Empty reply from state manager. Skipping fallback override.")
                self.history.append({"role": "user", "content": user_text})
                if len(self.history) > 16:
                    self.history = self.history[-16:]
                return

        self.history.append({"role": "user", "content": user_text})
        self.history.append({"role": "assistant", "content": reply})
        if len(self.history) > 16:
            self.history = self.history[-16:]
            
        logger.info("[LLM] Response Generated len=%d text=%s...", len(reply), reply[:50])

        frame_out = AgentTextFrame(reply, language=self.current_language)
        _ensure_frame_runtime_attrs(frame_out)
        frame_out.gen_id = self._current_gen_id # TAG THE REPLY
        frame_out.voiced_text = voiced
        frame_out.node = self._current_node()
        self._track_reply(frame_out)
        try:
            await self.push_frame(frame_out, direction)
            logger.info("[PIPELINE] LLM -> Forwarded agent reply frame gen_id=%d", self._current_gen_id)

            # Prevent premature tear-down: only end the call when the caller says goodbye, or when
            # an agent's own flow reaches one of its "End call" steps.
            is_explicit_farewell = any(w in user_text.lower() for w in ["bye", "goodbye", "hang up", "cut the call", "disconnect", "thank you bye", "alvida"])
            flow_reached_end = bool(getattr(self.state_manager, "flow_end_call", False)) and not llm_failed
            if is_terminal and (is_explicit_farewell or flow_reached_end):
                logger.info(
                    "[PIPELINE] LLM -> Terminal state reached (%s). Sending EndFrame.",
                    "caller said goodbye" if is_explicit_farewell else "flow reached an end step",
                )
                from pipecat.frames.frames import EndFrame
                if self.state_manager:
                    self.state_manager._session_ended = True
                # The TTS stage holds the EndFrame until the goodbye is fully synthesized.
                await asyncio.sleep(2.0)
                await self.push_frame(EndFrame(), direction)
            elif is_terminal:
                logger.info("[PIPELINE] LLM -> Node reached concluding step, but keeping call alive for any further user inquiries.")
                if self.state_manager:
                    self.state_manager._session_ended = False

        except BaseException as exc:
            logger.error("[PIPELINE] LLM -> Failed forwarding agent reply frame: %s", exc)

    async def _resume_interrupted_reply(self, direction) -> None:
        """The barge-in was a backchannel, noise or echo: say the rest of the reply,
        restarting the sentence that was cut off, the way a person picks back up."""
        interruption = self.turn_state.interruption if self.turn_state else None
        if self.turn_state:
            self.turn_state.interruption = None
        if not interruption or not interruption.get("unsaid"):
            return
        self._current_gen_id += 1
        frame_out = AgentTextFrame(interruption["resume"], language=self.current_language)
        _ensure_frame_runtime_attrs(frame_out)
        frame_out.gen_id = self._current_gen_id
        frame_out.is_resume = True
        frame_out.heard_prefix = interruption["done"]
        frame_out.voiced_text = interruption.get("resume_voiced") or interruption["resume"]
        self._track_reply(frame_out)
        logger.info("[BARGE-IN] Picking up where the agent left off gen_id=%d: %s", self._current_gen_id, interruption["resume"])
        await self.push_frame(frame_out, direction)

    def _track_reply(self, frame: "AgentTextFrame") -> None:
        """Start tracking a reply as soon as it's written, not when its audio starts, so a
        caller who keeps talking through the synthesis delay is known not to have heard it."""
        if self.turn_state:
            pairs = _reply_sentences(frame.text, getattr(frame, "voiced_text", None))
            self.turn_state.begin_reply(
                frame.gen_id, [s for s, _ in pairs], getattr(frame, "heard_prefix", ""), [v for _, v in pairs]
            )

    def _annotate_interrupted_reply(self):
        """If the caller cut the agent off, mark in the history what they did and didn't hear,
        so the reply deals with what they said and can then pick the thread back up.

        Returns (history entry, the words they heard) for _settle_interrupted_reply."""
        interruption = self.turn_state.interruption if self.turn_state else None
        if not interruption:
            return None
        self.turn_state.interruption = None
        if not self.history or self.history[-1].get("role") != "assistant":
            return None
        entry = self.history[-1]
        unsaid = interruption["unsaid"]
        if interruption["heard"]:
            heard = f"{interruption['heard']}—"
            entry["content"] = f"{heard} [The caller cut in here and never heard the rest: \"{unsaid}\"]"
        else:
            heard = ""
            entry["content"] = f"[The caller kept talking before you began, so they never heard this reply: \"{unsaid}\"]"
        logger.info("[BARGE-IN] Caller cut in after %r, missing %r", interruption["heard"], unsaid)
        return entry, heard

    def _settle_interrupted_reply(self, entry: dict, heard: str) -> None:
        """Once the reply is written, keep only what the caller actually heard in the history."""
        if heard:
            entry["content"] = heard
        else:
            self.history = [m for m in self.history if m is not entry]


class VADProcessor(FrameProcessor):
    """Voice Activity Detection preprocessing layer."""

    def __init__(
        self,
        turn_state: VoiceTurnState | None = None,
        min_voice_start_ms: int | None = None,
        max_speech_duration_ms: int | None = None,
        silence_timeout_ms: int | None = None,
        noise_multiplier: float | None = None,
        base_threshold: float | None = None,
        max_threshold: float | None = None,
    ):
        super().__init__()
        self.turn_state = turn_state
        self.audio_buffer = bytearray()
        
        # Expose parameters as configurable, falling back to stt_cfg
        effective_min_ms = min_voice_start_ms or getattr(stt_cfg, "VAD_MIN_VOICE_START_MS", stt_cfg.MIN_CHUNK_MS)
        effective_max_ms = max_speech_duration_ms or int(os.getenv("STT_MAX_CHUNK_MS", "2600"))
        effective_trailing_ms = silence_timeout_ms or int(os.getenv("STT_EFFECTIVE_TRAILING_MS", "280"))
        
        self.min_chunk_bytes = _ms_to_bytes(effective_min_ms, stt_cfg.TARGET_SAMPLE_RATE)
        self.max_chunk_bytes = _ms_to_bytes(effective_max_ms, stt_cfg.TARGET_SAMPLE_RATE)
        self.trailing_window_bytes = _ms_to_bytes(effective_trailing_ms, stt_cfg.TARGET_SAMPLE_RATE)
        
        self.noise_floor_percentile = getattr(stt_cfg, "VAD_NOISE_FLOOR_PERCENTILE", 10.0)
        self.noise_multiplier = noise_multiplier or getattr(stt_cfg, "VAD_NOISE_MULTIPLIER", 6.0)
        self.base_threshold = base_threshold or getattr(stt_cfg, "VAD_BASE_THRESHOLD", 0.007)
        self.max_threshold = max_threshold or getattr(stt_cfg, "VAD_MAX_THRESHOLD", 0.018)
        self.is_speaking = False
        self._voice_hits = 0
        self._voiced_ms = 0.0
        self._last_voice_at = 0.0
        self._speech_end_silence_ms = float(effective_trailing_ms)
        self._barge_in_min_ms = 550.0
        self._barge_in_sent = False
        self._was_stt_blocked = False
        self._cooldown_until = 0.0
        self.noise_floor = 0.001
        self._rms_history = []

    async def process_frame(self, frame: Frame, direction: FrameDirection = None):  # type: ignore
        await super().process_frame(frame, direction)
        if not isinstance(frame, AudioRawFrame):
            await self.push_frame(frame, direction)
            return

        pcm16 = _ensure_pcm16(frame.audio, frame.sample_rate, stt_cfg.TARGET_SAMPLE_RATE)
        if not pcm16: return

        if time.monotonic() < self._cooldown_until:
            return

        is_blocked = bool(self.turn_state and self.turn_state.is_stt_blocked())
        if is_blocked and not self._was_stt_blocked:
            self._voiced_ms = 0.0
            self._barge_in_sent = False
        self._was_stt_blocked = is_blocked

        # Calculate current RMS
        samples = np.frombuffer(pcm16, dtype=np.int16).astype(np.float32)
        chunk_rms = float(np.sqrt(np.mean(samples**2)) / 32768.0)
        chunk_duration_ms = (len(samples) / stt_cfg.TARGET_SAMPLE_RATE) * 1000.0
        if chunk_rms > 0.0005:
            logger.info(
                "[VAD] <- Audio frame bytes=%d duration_ms=%.1f rms=%.4f speaking=%s blocked=%s",
                len(pcm16),
                chunk_duration_ms,
                chunk_rms,
                self.is_speaking,
                bool(self.turn_state and self.turn_state.is_stt_blocked()),
            )
        
        # Continuous Calibration: Track bottom percentile of energy as noise floor
        if not self.is_speaking:
            self._rms_history.append(chunk_rms)
            if len(self._rms_history) > 50:
                self._rms_history.pop(0)
                self.noise_floor = float(np.percentile(self._rms_history, self.noise_floor_percentile))
        
        # Adaptive activation threshold tuned for normal/soft mic speech:
        base_floor = max(self.noise_floor, 0.0004)
        dynamic_threshold = max(base_floor * 1.8, base_floor + 0.0008, 0.0018)
        dynamic_threshold = min(dynamic_threshold, self.max_threshold)
        now_mono = time.monotonic()
        voice_presence_threshold = max(dynamic_threshold * 0.70, base_floor + 0.0012, 0.0022)

        # Detect speech start
        if not self.is_speaking:
            if chunk_rms > dynamic_threshold:
                self._voice_hits += 1
            else:
                self._voice_hits = max(0, self._voice_hits - 1)
                self._voiced_ms = 0.0
                return
            if self._voice_hits < 1:
                return
            self.is_speaking = True
            self._voice_hits = 0
            self._voiced_ms = 0.0
            self._barge_in_sent = False
            self._last_voice_at = now_mono
            self.audio_buffer.clear()
            logger.info(
                "[VAD EVENT] speech_start timestamp=%.3f rms=%.4f threshold=%.4f floor=%.4f source_rate=%d",
                time.time(),
                chunk_rms,
                dynamic_threshold,
                self.noise_floor,
                getattr(frame, "sample_rate", 0),
            )

        self._voiced_ms += chunk_duration_ms
        if chunk_rms >= voice_presence_threshold:
            self._last_voice_at = now_mono

        # Barge-in cancellation: only when explicitly enabled and speech is loud & sustained.
        barge_in_enabled = _env_bool("ENABLE_BARGE_IN", False)
        barge_in_threshold = max(dynamic_threshold * 2.5, 0.008)
        if (
            barge_in_enabled
            and self.turn_state
            and self.turn_state.is_stt_blocked()
            and chunk_rms >= barge_in_threshold
            and self._voiced_ms >= max(self._barge_in_min_ms, 1200.0)
        ):
            if not self._barge_in_sent:
                self._barge_in_sent = True
                logger.info(
                    "[VAD] -> Sustained speech detected during TTS (%.0fms). Emitting CancelFrame.",
                    self._voiced_ms,
                )
                await self.push_frame(CancelFrame(), direction)
                if hasattr(self.turn_state, "mark_tts_finished"):
                    self.turn_state.mark_tts_finished(0)

        self.audio_buffer.extend(pcm16)
        if len(self.audio_buffer) < self.min_chunk_bytes:
            return

        silence_elapsed_ms = (now_mono - self._last_voice_at) * 1000.0
        if len(self.audio_buffer) < self.max_chunk_bytes and silence_elapsed_ms < min(self._speech_end_silence_ms, 280.0):
            return
        if len(self.audio_buffer) < self.max_chunk_bytes and not _has_trailing_silence(
            self.audio_buffer,
            self.trailing_window_bytes,
            voice_presence_threshold,
        ):
            return

        chunk = bytes(self.audio_buffer)
        buffered_ms = (len(self.audio_buffer) / 2.0) / float(stt_cfg.TARGET_SAMPLE_RATE) * 1000.0
        logger.info(
            "[VAD EVENT] speech_end timestamp=%.3f buffered_ms=%.1f bytes=%d silence_ms=%.1f voiced_ms=%.1f",
            time.time(),
            buffered_ms,
            len(self.audio_buffer),
            silence_elapsed_ms,
            self._voiced_ms,
        )
        self.audio_buffer.clear()
        self.is_speaking = False
        self._barge_in_sent = False
        self._voice_hits = 0
        self._voiced_ms = 0.0
        
        # Emit complete buffered audio frame to downstream STT
        out_frame = AudioRawFrame(audio=chunk, sample_rate=stt_cfg.TARGET_SAMPLE_RATE, num_channels=1)
        _ensure_frame_runtime_attrs(out_frame)
        await self.push_frame(out_frame, direction)


class RealEstateSTTProcessor(FrameProcessor):
    """Low-latency STT with Adaptive VAD (Noise Floor Calibration)."""

    def __init__(
        self,
        turn_state: VoiceTurnState | None = None,
        agent_id: str = "default",
        vad_enabled: bool = True,
        stt_provider: str | None = None,
    ):
        super().__init__()
        self.agent_id = agent_id or "default"
        self.vad_enabled = vad_enabled
        self.stt_provider = stt_provider
        self.audio_buffer = bytearray()
        # End of turn is decided by _turn_verdict; this cap only guards against a runaway buffer,
        # so it's long enough for a caller to finish a full thought (Sarvam takes up to 30s).
        effective_max_ms = min(int(os.getenv("STT_MAX_CHUNK_MS", "25000")), 28000)
        self.min_chunk_bytes = _ms_to_bytes(stt_cfg.MIN_CHUNK_MS, stt_cfg.TARGET_SAMPLE_RATE)
        self.max_chunk_bytes = _ms_to_bytes(effective_max_ms, stt_cfg.TARGET_SAMPLE_RATE)
        self.last_emitted_text = ""
        self.last_emit_at = 0.0
        self.is_speaking = False
        self._voice_hits = 0
        self._voiced_ms = 0.0
        self._last_voice_at = 0.0
        self._cooldown_until = 0.0
        self.turn_state = turn_state

        # Barge-in: while the agent's audio is playing, listen for the caller talking over it.
        self._barge_enabled = _env_bool("ENABLE_BARGE_IN", True)
        self._barge_frames = deque(maxlen=64)  # ~2s of the caller's interrupting speech
        self._barge_voiced_ms = 0.0
        self._barge_dips = 0
        self._barge_candidate_frames = 0
        self._segment_is_barge_in = False
        self._false_barge_ins = 0
        self._barge_diag_at = time.monotonic()  # per-second "voice under agent audio" log
        self._barge_diag_peak = 0.0
        self._barge_diag_run = 0.0
        logger.info("[BARGE-IN] Caller can interrupt the agent: %s", "yes" if self._barge_enabled else "no (ENABLE_BARGE_IN=false)")

        # End of turn: at each pause, a transcription started early (so it's ready when we decide)
        # and Smart Turn's probability that the caller sounds finished.
        self._spec_task: asyncio.Task | None = None
        self._spec_bytes = 0
        self._spec_wait_logged = False
        self._turn_p: float | None = None
        self._stt_warmed_at = 0.0
        self._prewarm_stt()

        # Smart Turn v3: judges from the audio whether the caller has finished their thought,
        # so a mid-sentence pause doesn't end their turn and a finished one isn't kept waiting.
        self._smart_turn = None
        self._turn_checked = False
        if _env_bool("SMART_TURN_ENABLED", True):
            try:
                from pipecat.audio.turn.base_turn_analyzer import EndOfTurnState
                from pipecat.audio.turn.smart_turn.local_smart_turn_v3 import LocalSmartTurnAnalyzerV3
                from pipecat.audio.turn.smart_turn.base_smart_turn import SmartTurnParams
                self._eot_complete = EndOfTurnState.COMPLETE
                self._smart_turn = LocalSmartTurnAnalyzerV3(
                    params=SmartTurnParams(stop_secs=_SMART_TURN_MAX_SILENCE_MS / 1000.0)
                )
                self._smart_turn.set_sample_rate(stt_cfg.TARGET_SAMPLE_RATE)
                logger.info("[TURN] Smart Turn v3 loaded for this session.")
            except Exception as exc:
                logger.warning("[TURN] Smart Turn unavailable, using silence-based end of turn: %s", exc)
                self._smart_turn = None
        # 6. ADAPTIVE VAD (Continuous Calibration) — RMS fallback path
        self.noise_floor = 0.0008 # Start low and adapt
        self._rms_history = []
        self._pre_roll = deque(maxlen=4) # Store ~128ms of audio to preserve initial consonants

        # Neural VAD (Silero): replaces the RMS heuristic with an actual trained speech
        # model whenever it's available. Falls back to the RMS path per-frame/per-session
        # if torch/silero-vad aren't installed or the model fails to load.
        self._silero = None
        from stt.vad_model import is_available as _vad_model_available
        if _vad_model_available():
            try:
                from stt.vad_model import SileroVADSession
                self._silero = SileroVADSession()
                logger.info("[VAD] Silero neural VAD loaded for this session.")
            except Exception as exc:
                logger.warning("[VAD] Silero VAD failed to load, falling back to RMS-based VAD: %s", exc)
                self._silero = None

    async def process_frame(self, frame: Frame, direction: FrameDirection = None):  # type: ignore
        await super().process_frame(frame, direction)
        if not isinstance(frame, AudioRawFrame):
            await self.push_frame(frame, direction)
            return

        if not self.vad_enabled:
            pcm16 = _ensure_pcm16(frame.audio, frame.sample_rate, stt_cfg.TARGET_SAMPLE_RATE)
            if not pcm16: return

            logger.info("[PIPELINE] STT -> Pre-segmented speech received, transcribing bytes=%d", len(pcm16))
            try:
                # 2. CIRCUIT BREAKER (STT Timeout)
                async with _ml_semaphore:
                    session_lang = "en"
                    if self.turn_state and hasattr(self.turn_state, "session_language"):
                        session_lang = self.turn_state.session_language

                    # Dynamic STT timeout: if running on CPU, allow more time (45s) to avoid dropping chunks.
                    stt_timeout = 3.5 if (torch and torch.cuda.is_available()) else 45.0
                    text = await asyncio.wait_for(
                        asyncio.get_running_loop().run_in_executor(
                            _executor,
                            lambda: transcribe_audio(
                                pcm16,
                                self.agent_id,
                                language=session_lang,
                                provider_override=self.stt_provider,
                            ),
                        ),
                        timeout=stt_timeout
                    )
            except asyncio.TimeoutError:
                logger.error("STT Timeout (Skipping chunk)")
                return
            except Exception as e:
                logger.error("STT Execution Error: %s", e)
                return

            normalized_text = _normalize_text(text)
            if not normalized_text or len(normalized_text) < stt_cfg.MIN_TRANSCRIPT_CHARS or not _is_actionable_transcript(text):
                logger.warning(
                    "[PIPELINE] STT -> Dropped empty/non-actionable transcript bytes=%d text=%r",
                    len(pcm16),
                    text,
                )
                self._cooldown_until = time.monotonic() + 0.35
                return

            now = time.monotonic()
            if _is_duplicate_text(text, self.last_emitted_text) and (now - self.last_emit_at) < stt_cfg.DUPLICATE_TEXT_WINDOW_S:
                self._cooldown_until = now + 0.35
                return

            self.last_emitted_text = text
            self.last_emit_at = now
            self._cooldown_until = now + 0.20
            logger.info("[PIPELINE] STT -> Emitting transcript: %s", text)
            text_frame = TextFrame(text=text)
            _ensure_frame_runtime_attrs(text_frame)
            await self.push_frame(text_frame, direction)
            return

        pcm16 = _ensure_pcm16(frame.audio, frame.sample_rate, stt_cfg.TARGET_SAMPLE_RATE)
        if not pcm16: return

        # Calculate current RMS — kept for logging, RMS-fallback calibration, and the
        # trailing-silence helper below (which is RMS-based internally regardless of VAD mode).
        samples = np.frombuffer(pcm16, dtype=np.int16).astype(np.float32)
        chunk_rms = float(np.sqrt(np.mean(samples**2)) / 32768.0) if samples.size > 0 else 0.0
        chunk_duration_ms = (len(samples) / stt_cfg.TARGET_SAMPLE_RATE) * 1000.0

        # Store recent audio in pre-roll ring buffer
        self._pre_roll.append(pcm16)

        # Continuous Calibration: Track bottom 10% of energy as noise floor dynamically
        if chunk_rms < getattr(self, "_last_dynamic_threshold_rms", 0.008):
            self._rms_history.append(chunk_rms)
            if len(self._rms_history) > 100:  # ~3.2s tracking window
                self._rms_history.pop(0)
            if self._rms_history:
                self.noise_floor = float(np.percentile(self._rms_history, 10))

        base_floor = max(self.noise_floor, 0.0004)
        dynamic_threshold_rms = max(base_floor * 1.8, base_floor + 0.0008, 0.0018)
        dynamic_threshold_rms = min(dynamic_threshold_rms, 0.012)
        self._last_dynamic_threshold_rms = dynamic_threshold_rms
        voice_presence_threshold_rms = max(dynamic_threshold_rms * 0.70, base_floor + 0.0012, 0.0022)
        strong_voice_threshold_rms = max(dynamic_threshold_rms * 1.30, base_floor + 0.0020, 0.0032)

        # Neural VAD: run Silero on this exact 32ms/512-sample frame when available — far more
        # accurate than a raw energy threshold at telling real speech apart from background
        # noise, breathing, or a brief mid-sentence pause, which is what was causing the caller
        # to get cut off mid-thought. Falls back to the RMS signal above when unavailable.
        vad_prob = None
        if self._silero is not None:
            try:
                vad_prob = self._silero.speech_probability(pcm16)
            except Exception as exc:
                logger.debug("[VAD] Silero inference failed for this frame, falling back to RMS: %s", exc)

        if vad_prob is not None:
            dynamic_threshold = 0.5
            voice_presence_threshold = 0.35
            strong_voice_threshold = 0.70
            activity = vad_prob
        else:
            dynamic_threshold = dynamic_threshold_rms
            voice_presence_threshold = voice_presence_threshold_rms
            strong_voice_threshold = strong_voice_threshold_rms
            activity = chunk_rms

        now_mono = time.monotonic()

        # While the agent is speaking (or about to), the mic carries the caller talking over
        # it, or leftover speaker echo. Only a confident, sustained voice counts as a barge-in.
        # Once a barge-in is being captured, keep capturing it through the brief window where
        # the cancelled synthesis task is still winding down.
        agent_busy = self.turn_state and (self.turn_state.is_agent_audible() or self.turn_state.is_stt_blocked())
        if agent_busy and not self._segment_is_barge_in:
            self._prewarm_stt()  # the caller speaks next: have the STT connection ready
            await self._watch_for_barge_in(pcm16, vad_prob, chunk_duration_ms, direction)
            return

        if time.monotonic() < self._cooldown_until:
            return

        if self._smart_turn is not None:
            self._smart_turn.append_audio(pcm16, is_speech=activity >= voice_presence_threshold)

        if logger.isEnabledFor(logging.INFO) and chunk_rms > 0.0003:
            logger.info(
                "[PIPELINE] STT <- Audio frame bytes=%d duration_ms=%.1f rms=%.4f vad_prob=%s speaking=%s blocked=%s",
                len(pcm16),
                chunk_duration_ms,
                chunk_rms,
                f"{vad_prob:.3f}" if vad_prob is not None else "n/a",
                self.is_speaking,
                bool(self.turn_state and self.turn_state.is_stt_blocked()),
            )

        # Crucial: do not send silence/background chunks to cloud STT.
        if not self.is_speaking:
            if activity >= strong_voice_threshold:
                # Strong frames accelerate activation
                self._voice_hits += 2
            elif activity > dynamic_threshold:
                self._voice_hits += 1
            else:
                # Decay instead of hard-reset to tolerate tiny dips between syllables.
                self._voice_hits = max(0, self._voice_hits - 1)
                self._voiced_ms = 0.0
                return
            # Require at least 1 strong hit or 2 moderate hits for speech start.
            if self._voice_hits < 1:
                return
            self.is_speaking = True
            self._voice_hits = 0
            self._voiced_ms = 0.0
            self._last_voice_at = now_mono
            self.audio_buffer.clear()
            # Prepend pre-roll buffer so the opening consonant/syllable is never lost
            for prev_chunk in self._pre_roll:
                self.audio_buffer.extend(prev_chunk)
            self._pre_roll.clear()
            logger.info(
                "[VAD DEBUG] activity=%.4f threshold=%.4f rms=%.4f floor=%.4f vad=%s speaking=True",
                activity,
                dynamic_threshold,
                chunk_rms,
                self.noise_floor,
                vad_prob is not None,
            )
            logger.info(
                "[VAD EVENT] speech_start timestamp=%.3f activity=%.4f threshold=%.4f floor=%.4f source_rate=%d vad=%s",
                time.time(),
                activity,
                dynamic_threshold,
                self.noise_floor,
                getattr(frame, "sample_rate", 0),
                vad_prob is not None,
            )

        self._voiced_ms += chunk_duration_ms
        if activity >= voice_presence_threshold:
            self._last_voice_at = now_mono
            # Talking again: judge the next pause afresh; the pause's transcript is out of date.
            self._turn_checked = False
            self._turn_p = None
            self._drop_speculation()

        self.audio_buffer.extend(pcm16)
        if len(self.audio_buffer) < self.min_chunk_bytes:
            return

        if len(self.audio_buffer) >= self.max_chunk_bytes:
            # Runaway-length guard: send what we have and keep listening.
            chunk, is_barge_in = bytes(self.audio_buffer), self._segment_is_barge_in
            logger.info("[VAD EVENT] Long utterance: transcribing the first %.1fs while still listening", len(chunk) / 32000.0)
            self._reset_capture()
            asyncio.create_task(self._transcribe_and_emit(chunk, is_barge_in, direction))
            return

        silence_elapsed_ms = (now_mono - self._last_voice_at) * 1000.0
        if silence_elapsed_ms < _SMART_TURN_PAUSE_MS:
            return
        # A pause. Transcribe it now, in the background, so the words are ready by the time
        # we've decided whether they're done, and ask Smart Turn how their voice sounded.
        if self._spec_task is None:
            self._spec_task = asyncio.create_task(self._transcribe(bytes(self.audio_buffer)))
            self._spec_bytes = len(self.audio_buffer)
            self._spec_wait_logged = False
        if self._smart_turn is not None and not self._turn_checked:
            self._turn_checked = True
            state, metrics = await self._smart_turn.analyze_end_of_turn()
            probability = getattr(metrics, "probability", None) if metrics else None
            self._turn_p = probability if probability is not None else (1.0 if state == self._eot_complete else 0.0)
        if self._spec_task is None or not self._spec_task.done():
            return
        text = self._spec_task.result()
        done, reason = self._turn_verdict(text or "", silence_elapsed_ms)
        if not done:
            if not self._spec_wait_logged:
                self._spec_wait_logged = True
                logger.info("[TURN] %.0fms pause, still listening: %s (%r)", silence_elapsed_ms, reason, text)
            return

        # If total voiced duration was negligible (< 25ms), drop chunk as transient mic static/clack
        if self._voiced_ms < 25.0 and len(self.audio_buffer) < 800:
            logger.info("[VAD EVENT] Dropping chunk with insufficient voiced duration: voiced_ms=%.1f", self._voiced_ms)
            self._reset_capture()
            return

        logger.info(
            "[TURN] Caller finished after a %.0fms pause (%s); %.1fs of speech",
            silence_elapsed_ms,
            reason,
            self._spec_bytes / 32000.0,
        )
        is_barge_in, n_bytes = self._segment_is_barge_in, self._spec_bytes
        self._spec_task = None
        self._reset_capture()
        await self._emit_transcript(text, is_barge_in, direction, n_bytes)

    def _prewarm_stt(self) -> None:
        """Keep the STT provider's connection warm (a cold one adds ~0.4s to a transcript);
        at most every 20s, off the event loop."""
        now = time.monotonic()
        if now - self._stt_warmed_at < 20.0:
            return
        self._stt_warmed_at = now
        _executor.submit(stt_prewarm, self.agent_id, self.stt_provider)

    async def _transcribe(self, chunk: bytes) -> str | None:
        """Speech to text for one stretch of the caller's audio; None if it failed."""
        session_lang = getattr(self.turn_state, "session_language", "en") if self.turn_state else "en"
        # Dynamic STT timeout: if running on CPU, allow more time (45s) to avoid dropping chunks.
        stt_timeout = 3.5 if (torch and torch.cuda.is_available()) else 45.0
        try:
            # 2. CIRCUIT BREAKER (STT Timeout)
            async with _ml_semaphore:
                return await asyncio.wait_for(
                    asyncio.get_running_loop().run_in_executor(
                        _executor,
                        lambda: transcribe_audio(
                            chunk,
                            self.agent_id,
                            language=session_lang,
                            provider_override=self.stt_provider,
                        ),
                    ),
                    timeout=stt_timeout,
                )
        except asyncio.TimeoutError:
            logger.error("STT Timeout (Skipping chunk)")
        except Exception as e:
            logger.error("STT Execution Error: %s", e)
        return None

    async def _transcribe_and_emit(self, chunk: bytes, is_barge_in: bool, direction) -> None:
        await self._emit_transcript(await self._transcribe(chunk), is_barge_in, direction, len(chunk))

    def _drop_speculation(self) -> None:
        if self._spec_task is not None:
            self._spec_task.cancel()
            self._spec_task = None

    def _turn_verdict(self, text: str, silence_ms: float) -> tuple[bool, str]:
        """Has the caller finished? Weighs their words, how their voice sounded (Smart Turn)
        and how long they've been quiet, since any one of them alone misjudges people."""
        words = re.findall(r"[a-z']+", text.lower())
        if not words:
            return True, "no words"  # noise: the transcript checks below drop it
        if silence_ms >= _SMART_TURN_MAX_SILENCE_MS:
            return True, "long pause"
        if self._segment_is_barge_in and all(w in _BACKCHANNEL_WORDS for w in words):
            return True, "backchannel"
        # Punctuation isn't evidence: the STT only hears up to the pause, so it punctuates
        # "Which all cities?" as complete even when "...do you have flats in" is coming.
        tail = text.rstrip()
        last = words[-1]
        p = self._turn_p
        if last in _UNFINISHED_ENDINGS or tail.endswith((",", "-", "...", "…")):
            return False, f"ends on {last!r}"
        # A question can end on these ("What is it for?", "...what the price is?").
        if last in _MAYBE_UNFINISHED_ENDINGS and not tail.endswith("?") and not (p is not None and p >= 0.8):
            return False, f"ends on {last!r}"
        if p is None:
            return silence_ms >= 500, "pause"
        if p >= 0.5:
            return True, f"sounds finished, p={p:.2f}"
        # The words read as complete but the voice sounded unfinished (Smart Turn often
        # misjudges Indian English intonation, e.g. flat endings on questions): give them a
        # moment to go on, not the full wait.
        return silence_ms >= _FINISHED_WORDS_WAIT_MS, f"words complete, voice unsure p={p:.2f}"

    async def _emit_transcript(self, text: str | None, is_barge_in: bool, direction, n_bytes: int) -> None:
        if text is None:  # transcription failed
            if is_barge_in:
                await self.push_frame(ResumeSpeakingFrame(), direction)
            return

        if is_barge_in:
            reason = self._barge_false_alarm_reason(text)
            if reason:
                logger.info("[BARGE-IN] Not a real interruption (%s: %r). Carrying on.", reason, text)
                await self.push_frame(ResumeSpeakingFrame(), direction)
                self._cooldown_until = time.monotonic() + 0.2
                return

        normalized_text = _normalize_text(text)
        if not normalized_text or len(normalized_text) < stt_cfg.MIN_TRANSCRIPT_CHARS or not _is_actionable_transcript(text):
            logger.warning(
                "[PIPELINE] STT -> Dropped empty/non-actionable transcript bytes=%d text=%r",
                n_bytes,
                text,
            )
            self._cooldown_until = time.monotonic() + 0.35
            return

        now = time.monotonic()
        if _is_duplicate_text(text, self.last_emitted_text) and (now - self.last_emit_at) < stt_cfg.DUPLICATE_TEXT_WINDOW_S:
            self._cooldown_until = now + 0.35
            if is_barge_in:
                await self.push_frame(ResumeSpeakingFrame(), direction)
            return

        self.last_emitted_text = text
        self.last_emit_at = now
        self._cooldown_until = now + 0.20
        logger.info("[PIPELINE] STT -> Emitting transcript: %s", text)
        text_frame = TextFrame(text=text)
        logger.info(
            "[PIPELINE] STT -> Transcript frame_type=%s is_text_frame=%s",
            type(text_frame).__name__,
            isinstance(text_frame, TextFrame),
        )
        _ensure_frame_runtime_attrs(text_frame)
        await self.push_frame(text_frame, direction)

    def _reset_capture(self) -> None:
        self.audio_buffer.clear()
        self.is_speaking = False
        self._voice_hits = 0
        self._voiced_ms = 0.0
        self._segment_is_barge_in = False
        self._turn_checked = False
        self._turn_p = None
        self._drop_speculation()
        if self._smart_turn is not None:
            self._smart_turn.clear()

    async def _watch_for_barge_in(self, pcm16: bytes, vad_prob, chunk_ms: float, direction) -> None:
        """Mic audio while the agent is speaking. Stops the agent when the caller clearly talks
        over it, and keeps everything they've said so the start of it isn't lost."""
        if self.is_speaking:
            # The agent started replying while the caller was still talking (their turn was
            # ended too early). Carry what they've said so far into the watch, so if they keep
            # going the agent yields at once and their whole sentence is transcribed.
            carried, carried_ms = bytes(self.audio_buffer), self._voiced_ms
            self._reset_capture()
            if self._barge_enabled:
                self._barge_frames.extend(carried[i:i + len(pcm16)] for i in range(0, len(carried), len(pcm16)))
                self._barge_candidate_frames = -(-len(carried) // len(pcm16))
                self._barge_voiced_ms, self._barge_dips = carried_ms, 0
        # Needs the neural VAD: an energy threshold can't tell the caller apart from echo.
        if not self._barge_enabled or vad_prob is None:
            return
        self._log_barge_diagnostics(vad_prob)
        self._barge_frames.append(pcm16)
        if vad_prob >= _BARGE_IN_PROB:
            if self._barge_voiced_ms == 0.0:
                self._barge_candidate_frames = 0
            self._barge_voiced_ms += chunk_ms
            self._barge_dips = 0
            self._barge_diag_run = max(self._barge_diag_run, self._barge_voiced_ms)
        elif self._barge_voiced_ms > 0.0:
            self._barge_dips += 1
            if self._barge_dips > _BARGE_IN_MAX_DIPS:  # ~160ms of quiet: they weren't taking the floor
                self._barge_voiced_ms = 0.0
                self._barge_dips = 0
                return
        if self._barge_voiced_ms == 0.0:
            return
        self._barge_candidate_frames += 1
        if self._barge_voiced_ms < _BARGE_IN_MIN_MS:
            return

        interruption = self.turn_state.interrupt()
        self.turn_state.tts_active = False
        self.turn_state.tts_release_at = 0.0
        logger.info(
            "[BARGE-IN] Caller talked over the agent (%.0fms of speech). They had heard: %r",
            self._barge_voiced_ms,
            (interruption or {}).get("heard", ""),
        )
        await self.push_frame(BargeInFrame(), direction)

        # Keep capturing their utterance, seeded with everything they've said so far
        # (plus ~160ms before the first voiced frame so the opening sound isn't clipped).
        seed = list(self._barge_frames)[-(self._barge_candidate_frames + 5):]
        voiced_ms = self._barge_voiced_ms
        self._reset_capture()
        self.is_speaking = True
        self._segment_is_barge_in = True
        self._voiced_ms = voiced_ms
        self._last_voice_at = time.monotonic()
        for frame_pcm in seed:
            self.audio_buffer.extend(frame_pcm)
            if self._smart_turn is not None:
                self._smart_turn.append_audio(frame_pcm, is_speech=True)
        self._pre_roll.clear()
        self._barge_frames.clear()
        self._barge_voiced_ms = 0.0
        self._barge_dips = 0

    def _log_barge_diagnostics(self, vad_prob: float) -> None:
        """Once a second while the agent talks, log how strongly the mic heard a voice, if at
        all, so a missed or false interruption can be explained from the log."""
        now = time.monotonic()
        self._barge_diag_peak = max(self._barge_diag_peak, vad_prob)
        if now - self._barge_diag_at < 1.0:
            return
        if self._barge_diag_peak >= 0.3:
            logger.info(
                "[BARGE-IN] Voice under agent audio: peak p=%.2f, longest run %.0fms "
                "(interrupts at p>=%.2f for %.0fms)",
                self._barge_diag_peak, self._barge_diag_run, _BARGE_IN_PROB, _BARGE_IN_MIN_MS,
            )
        self._barge_diag_at, self._barge_diag_peak, self._barge_diag_run = now, 0.0, 0.0

    def _barge_false_alarm_reason(self, text: str) -> str | None:
        """Why a barge-in wasn't really the caller taking over, or None if it was."""
        interruption = (self.turn_state.interruption or {}) if self.turn_state else {}
        words = re.findall(r"[a-z]+", (text or "").lower())
        normalized = _normalize_text(text or "")
        if len(words) <= 4 and words and all(w in _BACKCHANNEL_WORDS for w in words):
            # "haan", "okay okay": a listener's cue to keep going. Near the end of the reply,
            # though, it's their answer to it.
            if interruption.get("unheard_words", 0) > 3:
                return "backchannel"
            return None
        if not normalized or len(normalized) < stt_cfg.MIN_TRANSCRIPT_CHARS or not _is_actionable_transcript(text):
            reason = "no clear speech"
        elif _mostly_agent_words(text, f"{interruption.get('heard', '')} {interruption.get('resume', '')}"):
            reason = "echo of the agent's own voice"
        else:
            return None
        self._false_barge_ins += 1
        if self._false_barge_ins >= 3 and self._barge_enabled:
            self._barge_enabled = False
            logger.warning(
                "[BARGE-IN] Disabled for the rest of this call after repeated false triggers "
                "(likely the agent's voice leaking from speakers into the mic)."
            )
        return reason


# Words a listener says to show they're following, not to take a turn.
_BACKCHANNEL_WORDS = {
    "ok", "okay", "k", "yes", "yeah", "yep", "yup", "hmm", "hm", "mm", "mhm", "uh", "huh", "haan", "han",
    "ha", "haa", "acha", "achha", "accha", "ji", "right", "sure", "alright", "theek", "thik", "hai", "oh",
    "ah", "go", "on", "carry", "continue", "please", "bolo", "boliye",
}
# Words a sentence practically never ends on: a caller who stops here has more to say.
_UNFINISHED_ENDINGS = {
    "and", "or", "but", "because", "cause", "if", "while", "although", "unless", "whether",
    "the", "a", "an", "my", "your", "our", "their", "his", "her", "whose",
    "um", "umm", "uh", "uhm", "er", "erm",
    "aur", "lekin", "kyunki", "matlab", "jaise",
}
# Endings that are sometimes complete ("I think so", "I'd love to", "Where are you calling
# from?"): unfinished unless it's a question or Smart Turn is confident the caller is done.
_MAYBE_UNFINISHED_ENDINGS = {
    "so", "to", "in", "at", "for", "about", "like", "want", "need", "is", "are", "was", "near", "around",
    "of", "with", "from", "between", "than", "into", "within", "towards", "per", "which", "when",
    "then", "also", "though", "toh", "ya",
}
_ECHO_IGNORED_WORDS = {
    "a", "an", "the", "and", "or", "but", "so", "to", "of", "in", "on", "at", "for", "with", "is", "are",
    "was", "it", "its", "i", "you", "we", "they", "that", "this", "do", "does", "be", "can", "would",
}


def _mostly_agent_words(transcript: str, agent_text: str) -> bool:
    """True when nearly every meaningful word heard is one the agent was saying:
    its own voice leaking back into the mic rather than the caller."""
    agent_words = set(_normalize_text(agent_text).split())
    heard = [w for w in _normalize_text(transcript).split() if w not in _ECHO_IGNORED_WORDS]
    if len(heard) < 3 or not agent_words:
        return False
    return sum(w in agent_words for w in heard) / len(heard) >= 0.8


def _split_into_sentences(text: str) -> list[str]:
    """Split response into natural conversational sentence units for low-latency streaming."""
    if not text or not text.strip():
        return []
    raw = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s.strip()]
    if not raw:
        return [text.strip()]
    merged = []
    i = 0
    while i < len(raw):
        s = raw[i]
        if len(s.split()) <= 2 and (i + 1) < len(raw):
            merged.append(f"{s} {raw[i + 1]}")
            i += 2
        else:
            merged.append(s)
            i += 1
    return merged


def _reply_sentences(text: str, voiced: str | None = None) -> list[tuple[str, str]]:
    """Each sentence of a reply as said, paired with the version the voice engine gets:
    with the reply's delivery cues (emotion, laugh; see tts/expression.py) when it has them."""
    if voiced and voiced != text:
        pairs = sentence_pairs(voiced, _split_into_sentences)
        if pairs:
            return pairs
        logger.info("[PIPELINE] TTS -> Couldn't line up the voice cues with the reply; speaking it plainly")
    pairs = []
    for s in _split_into_sentences(text) or [text]:
        emotion = infer_emotion(s)
        pairs.append((s, f"[{emotion}] {s}" if emotion else s))
    return pairs


class RealEstateTTSProcessor(FrameProcessor):
    """Turn assistant text into speech, tagged with generation_id for client-side filtering."""

    def __init__(
        self,
        turn_state: VoiceTurnState | None = None,
        agent_id: str = "default",
        tts_provider: str | None = None,
        voice: str | None = None,
    ):
        super().__init__()
        self.agent_id = agent_id or "default"
        self.tts_provider = tts_provider
        self.voice = voice
        self.last_reply = ""
        self.last_reply_at = 0.0
        self._tts_task = None
        self._active_gen_id = 0
        self.turn_state = turn_state
        self._prewarm()

    def _prewarm(self) -> None:
        """Have the TTS connection open before a reply needs it (it takes up to a second)."""
        try:
            tts_prewarm(self.tts_provider, self.agent_id)
        except Exception as exc:
            logger.debug("[PIPELINE] TTS -> prewarm failed: %s", exc)

    async def process_frame(self, frame: Frame, direction: FrameDirection = None):  # type: ignore
        print("TTS RECEIVED:", frame)
        frame_type = type(frame).__name__
        frame_text = getattr(frame, "text", None)
        if frame_text is not None:
            logger.info(
                "[PIPELINE] TTS <- Frame type=%s direction=%s text=%s",
                frame_type,
                direction,
                str(frame_text),
            )
        else:
            logger.info("[PIPELINE] TTS <- Frame type=%s direction=%s", frame_type, direction)

        if isinstance(frame, BargeInFrame):
            logger.info("[PIPELINE] TTS -> Caller barged in. Stopping synthesis gen_id=%d.", self._active_gen_id)
            frame.gen_id = self._active_gen_id
            if self._tts_task and not self._tts_task.done():
                self._tts_task.cancel()
            self._tts_task = None  # no post-speech mic cooldown: the caller is already talking
            if self.turn_state:
                self.turn_state.tts_active = False
                self.turn_state.tts_release_at = 0.0
            await self.push_frame(frame, direction)
            return

        # Keep barge-in cancel signalling flowing, but avoid setting this stage into
        # a canceled state that can block subsequent agent text replies.
        if isinstance(frame, CancelFrame):
            logger.info("[PIPELINE] TTS -> Caught CancelFrame. Stopping current task.")
            had_active_tts = bool(self._tts_task and not self._tts_task.done())
            if self._tts_task and not self._tts_task.done():
                self._tts_task.cancel()
            if self.turn_state:
                if had_active_tts:
                    self.turn_state.mark_tts_finished()
                else:
                    self.turn_state.tts_active = False
                    self.turn_state.tts_release_at = 0.0
            await self.push_frame(frame, direction)
            return

        try:
            await super().process_frame(frame, direction)
        except BaseException as exc:
            logger.error("[PIPELINE] TTS -> super().process_frame failed for type=%s: %s", frame_type, exc)
            is_text_like = isinstance(frame, TextFrame) or hasattr(frame, "text")
            if not is_text_like:
                return

        if not isinstance(frame, TextFrame):
            if isinstance(frame, EndFrame):
                # Wait for active synthesis to complete before ending the pipeline and closing the socket
                if self._tts_task and not self._tts_task.done():
                    try:
                        logger.info("[PIPELINE] TTS -> Waiting for active synthesis to complete before sending EndFrame.")
                        await self._tts_task
                    except Exception as e:
                        logger.warning("[PIPELINE] TTS -> Error waiting for active synthesis task: %s", e)
            await self.push_frame(frame, direction)
            return

        # Forward user transcripts immediately.
        # For assistant replies (AgentTextFrame), hold the text frame and emit it
        # at the EXACT same instant the first audio chunk is generated. This eliminates
        # the lag where text shows on screen seconds before voice is heard!
        if not isinstance(frame, AgentTextFrame):
            # A caller transcript: the LLM is writing the reply now, so reconnect meanwhile if
            # the TTS socket closed while idle.
            self._prewarm()
            await self.push_frame(frame, direction)
            return

        # Read the gen_id injected by the LLM layer
        gen_id = getattr(frame, "gen_id", 0)
        self._active_gen_id = gen_id

        text = frame.text.strip()
        now = time.monotonic()
        # A reply picked up after a false barge-in repeats part of the last one on purpose.
        is_resume = getattr(frame, "is_resume", False)
        if not text or (not is_resume and _is_duplicate_text(text, self.last_reply) and (now - self.last_reply_at) < 1.5):
            return

        preferred_language = getattr(frame, "language", None)
        logger.info("[PIPELINE] TTS -> gen_id=%d text=%s", gen_id, text)

        if self._tts_task and not self._tts_task.done():
            self._tts_task.cancel()
        if self.turn_state:
            self.turn_state.mark_tts_started()
            
        self._tts_task = asyncio.create_task(
            self._run_tts(text, preferred_language, gen_id, direction, agent_frame=frame)
        )

    async def _run_tts(self, text, preferred_lang, gen_id, direction, agent_frame=None):
        # Sentences as said (tracked for interruptions), and as spoken with their delivery cues.
        pairs = _reply_sentences(text, getattr(agent_frame, "voiced_text", None))
        sentences = [s for s, _ in pairs]
        voiced = [v for _, v in pairs]

        chunk_count = 0
        total_bytes = 0
        text_frame_pushed = False
        cancelled = False
        if self.turn_state:
            self.turn_state.begin_reply(gen_id, sentences, getattr(agent_frame, "heard_prefix", ""), voiced)

        try:
            self.last_reply = text
            self.last_reply_at = time.monotonic()
            logger.info(
                "[PIPELINE] TTS -> Starting synthesis gen_id=%d sentences=%d chars=%d language=%s",
                gen_id,
                len(sentences),
                len(text),
                preferred_lang or "auto",
            )
            async def _drain_next(gen, sent_idx):
                # 2. CIRCUIT BREAKER (Executor Timeout)
                try:
                    return await asyncio.wait_for(
                        asyncio.get_running_loop().run_in_executor(_executor, _safe_next, gen),
                        timeout=8.0,
                    )
                except asyncio.TimeoutError:
                    logger.error("TTS Generator Timeout on sentence %d", sent_idx)
                    return _GENERATOR_SENTINEL

            first_chunk_tasks: list[asyncio.Task | None] = []
            async with _ml_semaphore:
                gens = []  # (index into sentences, generator)
                for idx, sentence in enumerate(sentences):
                    if not sentence.strip():
                        continue
                    speech_gen = generate_speech_stream(
                        voiced[idx],
                        preferred_lang,
                        self.agent_id,
                        voice_id=self.voice,
                        provider_override=self.tts_provider,
                    )
                    if speech_gen:
                        gens.append((idx, speech_gen))

                # Synthesize the next sentences while earlier ones play, so an N-sentence reply
                # doesn't take N round trips. Capped because TTS plans limit concurrent streams
                # (Cartesia: 2); going over makes sentences fall back to a different voice.
                first_chunk_tasks = [None] * len(gens)

                def _start_sentence(task_idx: int) -> None:
                    if task_idx < len(gens) and first_chunk_tasks[task_idx] is None:
                        sent_idx, g = gens[task_idx]
                        first_chunk_tasks[task_idx] = asyncio.create_task(_drain_next(g, sent_idx))

                for task_idx in range(_TTS_PARALLEL_SENTENCES):
                    _start_sentence(task_idx)

                for task_idx, (sent_idx, speech_gen) in enumerate(gens):
                    _start_sentence(task_idx)
                    chunk_bytes = await first_chunk_tasks[task_idx]

                    while True:
                        if chunk_bytes is _GENERATOR_SENTINEL:
                            if self.turn_state:
                                self.turn_state.note_sentence_done(gen_id, sent_idx)
                            _start_sentence(task_idx + _TTS_PARALLEL_SENTENCES)
                            break
                        if chunk_bytes:
                            chunk_count += 1
                            total_bytes += len(chunk_bytes)

                            # Push AgentTextFrame on the VERY FIRST audio chunk!
                            # This synchronizes the frontend transcript and the audible voice perfectly.
                            if not text_frame_pushed and agent_frame is not None:
                                await self.push_frame(agent_frame, direction)
                                text_frame_pushed = True

                            if chunk_count == 1 or (chunk_count % 10) == 0:
                                logger.info(
                                    "[PIPELINE] TTS -> Generated audio chunk=%d bytes=%d gen_id=%d",
                                    chunk_count,
                                    len(chunk_bytes),
                                    gen_id,
                                )
                            # 1. TAG AUDIO WITH GEN ID
                            out_frame = AudioRawFrame(audio=chunk_bytes, sample_rate=24000, num_channels=1)
                            _ensure_frame_runtime_attrs(out_frame)
                            out_frame.gen_id = gen_id
                            await self.push_frame(out_frame, direction)
                            if self.turn_state:
                                self.turn_state.note_audio(gen_id, sent_idx, len(chunk_bytes) / (24000.0 * 2.0))

                        chunk_bytes = await _drain_next(speech_gen, sent_idx)

        except asyncio.CancelledError:
            cancelled = True
            for t in first_chunk_tasks:
                if t and not t.done():
                    t.cancel()
            logger.info("[PIPELINE] TTS -> Synthesis task cancelled gen_id=%d", gen_id)
        except Exception as exc:
            logger.error("[PIPELINE] TTS -> Error: %s", exc)
        finally:
            # Ensure text frame is always delivered even if synthesis produced no audio,
            # unless the reply was cut off before a word of it was spoken.
            if not text_frame_pushed and agent_frame is not None and not cancelled:
                try:
                    await self.push_frame(agent_frame, direction)
                except Exception:
                    pass
            audio_duration_s = (total_bytes / (24000.0 * 2.0)) if total_bytes > 0 else 0.0
            if chunk_count == 0:
                logger.warning("[PIPELINE] TTS -> No audio chunks produced gen_id=%d", gen_id)
                logger.error("[TTS] Completed synthesis with 0 bytes gen_id=%d", gen_id)
            else:
                logger.info(
                    "[PIPELINE] TTS -> Completed synthesis gen_id=%d chunks=%d total_bytes=%d duration=%.2fs",
                    gen_id,
                    chunk_count,
                    total_bytes,
                    audio_duration_s,
                )
            # Skipped when this task was replaced by a newer reply (it would mark that
            # reply as finished) or cut off by a barge-in.
            if self.turn_state and self._tts_task is asyncio.current_task():
                self.turn_state.mark_tts_finished(duration_s=audio_duration_s)


def _ms_to_bytes(duration_ms: int, sample_rate: int) -> int:
    return int(sample_rate * (duration_ms / 1000.0) * 2)


def _ensure_pcm16(audio: bytes, source_rate: int, target_rate: int) -> bytes:
    if not audio:
        return b""

    # Detect Float32 input buffers ONLY when values are in valid audible audio range (not denorm float patterns from Int16)
    if len(audio) % 4 == 0:
        try:
            arr_f32 = np.frombuffer(audio, dtype=np.float32)
            if arr_f32.size > 0:
                max_val = float(np.max(np.abs(arr_f32)))
                # Real Float32 audio will have normal amplitudes in (0.001, 1.0], not subnormal ~1e-35 numbers
                if 0.001 < max_val <= 1.0 and (np.any(arr_f32 < 0) or np.any(arr_f32 > 0)):
                    i16 = (np.clip(arr_f32, -1.0, 1.0) * 32767.0).astype(np.int16)
                    audio = i16.tobytes()
        except Exception:
            pass

    if source_rate == target_rate:
        return audio

    samples = np.frombuffer(audio, dtype=np.int16)
    gcd = np.gcd(source_rate, target_rate)
    up = target_rate // gcd
    down = source_rate // gcd
    resampled = resample_poly(samples.astype(np.float32), up, down)
    resampled = np.clip(resampled, -32768, 32767).astype(np.int16)
    return resampled.tobytes()


def _has_trailing_silence(audio_buffer: bytearray, trailing_window_bytes: int, threshold: float) -> bool:
    if len(audio_buffer) < trailing_window_bytes:
        return False
    tail = np.frombuffer(bytes(audio_buffer[-trailing_window_bytes:]), dtype=np.int16).astype(np.float32) / 32768.0
    if tail.size == 0:
        return False
    rms = float(np.sqrt(np.mean(np.square(tail))))
    return rms <= threshold


def _normalize_text(text: str) -> str:
    cleaned = text.casefold()
    cleaned = "".join(ch if ch.isalnum() or ch.isspace() else " " for ch in cleaned)
    return " ".join(cleaned.split())


def _is_duplicate_text(current: str, previous: str) -> bool:
    current_norm = _normalize_text(current)
    previous_norm = _normalize_text(previous)
    if not current_norm or not previous_norm:
        return False
    if current_norm == previous_norm:
        return True
    if current_norm in previous_norm or previous_norm in current_norm:
        return True
    return SequenceMatcher(None, current_norm, previous_norm).ratio() >= 0.88


def _is_likely_agent_echo(transcript: str, last_reply: str, current_prompt: str = "") -> bool:
    transcript_norm = _normalize_text(transcript)
    if not transcript_norm:
        return False
    words = transcript_norm.split()
    if len(words) < 4:
        return False
    for candidate in (last_reply, current_prompt):
        candidate_norm = _normalize_text(candidate)
        if not candidate_norm:
            continue
        if transcript_norm in candidate_norm:
            return True
        if SequenceMatcher(None, transcript_norm, candidate_norm).ratio() >= 0.86:
            return True
    return False


def _is_actionable_transcript(text: str) -> bool:
    normalized = _normalize_text(text)
    if not normalized:
        return False
    if any(phrase in normalized for phrase in _KNOWN_HALLUCINATION_PHRASES):
        return False

    words = normalized.split()
    if len(words) != 1:
        return True

    word = words[0]
    if word in _SHORT_VALID_UTTERANCES:
        return True
    if word in _GARBAGE_SINGLE_WORDS:
        return False
    if len(word) <= 2 and word not in {"hi", "no", "ok"}:
        return False
    if len(word) >= 2 and len(set(word)) == 1:
        return False
    return True


def _ensure_frame_runtime_attrs(frame: Frame) -> None:
    """Pipecat observers in some builds expect id/broadcast_sibling_id on every frame."""
    try:
        if not hasattr(frame, "id") or getattr(frame, "id", None) is None:
            frame.id = f"local_{uuid.uuid4().hex[:12]}"
    except Exception:
        pass
    try:
        if not hasattr(frame, "broadcast_sibling_id"):
            frame.broadcast_sibling_id = None
    except Exception:
        pass
