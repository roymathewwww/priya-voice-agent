"""
Twilio Media Streams handler: bridges a live phone call into the voice pipeline.

Audio path:
  caller → Twilio (8 kHz μ-law) → /telephony/stream/{call_id} → STT → LLM → TTS
         → 8 kHz μ-law → Twilio → caller

v3 changes:
  - Replies are addressed to Twilio's streamSid from the "start" event. Before
    this, media was sent with our own call id and Twilio ignored it (silent calls).
  - The agent's own STT/TTS provider and voice are used, and the lead's name is
    given to the conversation, exactly like the browser demo.
  - Live transcripts and status are pushed to the dashboard while the call runs.
  - When the conversation ends the agent finishes speaking, Twilio confirms the
    audio was played (a "mark" event), and only then is the call hung up.
  - Agent audio is down-sampled with a stateful filter (no clicks at chunk edges)
    and μ-law conversion is vectorised with numpy.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import time
import uuid
from datetime import datetime
from typing import Awaitable, Callable, Optional
from xml.sax.saxutils import escape

import numpy as np
from fastapi import WebSocket, WebSocketDisconnect
from scipy.signal import firwin, lfilter, resample_poly

from call_recording import SessionRecorder, recording_path_and_url
from flows.runtime import AgentTextFrame, BargeInFrame
from telephony.twilio_service import MACHINE_ANSWERS, load_config

from pipecat.frames.frames import AudioRawFrame, CancelFrame, EndFrame, StartFrame, TextFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.runner import PipelineRunner
from pipecat.pipeline.task import PipelineTask
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor

logger = logging.getLogger("telephony.twilio")

TWILIO_SAMPLE_RATE = 8000
PROVIDER = "twilio"

TranscriptCallback = Callable[[str, str], Awaitable[None]]


def _ensure_frame_attrs(frame) -> None:
    """Older pipecat frames built outside the pipeline may lack these attributes."""
    try:
        if getattr(frame, "id", None) is None:
            frame.id = f"tw_{uuid.uuid4().hex[:12]}"
    except Exception:
        pass
    try:
        if not hasattr(frame, "broadcast_sibling_id"):
            frame.broadcast_sibling_id = None
    except Exception:
        pass


# ── Pipeline processors ───────────────────────────────────────────────────────

class TwilioSource(FrameProcessor):
    """Feeds caller audio from the Twilio WebSocket into the pipeline."""

    def __init__(self, recorder: SessionRecorder | None = None, sample_rate: int = TWILIO_SAMPLE_RATE):
        super().__init__()
        self.recorder = recorder
        self._sample_rate = sample_rate
        # ~2 s of 20 ms packets; if the pipeline stalls the oldest audio is dropped.
        self._queue: asyncio.Queue = asyncio.Queue(maxsize=100)
        self._started = False
        self._terminated = False
        self._process_task: asyncio.Task | None = None
        self.frames_dropped = 0

    def start(self) -> None:
        """Begin draining queued audio as soon as the pipeline task is running."""
        self._started = True
        if not self._process_task:
            self._process_task = asyncio.create_task(self._process_queue())

    async def _process_queue(self) -> None:
        while not self._started:
            await asyncio.sleep(0.02)
        while not self._terminated:
            try:
                frame = await self._queue.get()
                await self.push_frame(frame, FrameDirection.DOWNSTREAM)
                self._queue.task_done()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error("[TWILIO SOURCE] queue error: %s", exc)

    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        if isinstance(frame, StartFrame):
            self.start()
        elif isinstance(frame, EndFrame):
            self._terminated = True
        await self.push_frame(frame, direction)

    def queue_audio(self, pcm16_bytes: bytes) -> None:
        if self._terminated or not pcm16_bytes:
            return
        frame = AudioRawFrame(audio=pcm16_bytes, sample_rate=self._sample_rate, num_channels=1)
        _ensure_frame_attrs(frame)
        try:
            self._queue.put_nowait(frame)
        except asyncio.QueueFull:
            try:
                self._queue.get_nowait()
                self.frames_dropped += 1
                self._queue.put_nowait(frame)
            except Exception:
                return
        if self.recorder:
            self.recorder.add_user_audio(pcm16_bytes, sample_rate=self._sample_rate)

    async def stop(self) -> None:
        self._terminated = True
        if self._process_task:
            self._process_task.cancel()


class TwilioSink(FrameProcessor):
    """Sends agent speech back to Twilio and reports transcripts."""

    def __init__(
        self,
        websocket: WebSocket,
        *,
        recorder: SessionRecorder | None = None,
        on_transcript: Optional[TranscriptCallback] = None,
    ):
        super().__init__()
        self.ws = websocket
        self.recorder = recorder
        self.on_transcript = on_transcript
        self.stream_sid: Optional[str] = None
        self.hangup_requested = False
        self.hangup_reason = ""
        self.last_audio_sent_at = 0.0
        self._pending: list[dict] = []          # messages produced before Twilio's "start" event
        self._cut_off_gen_id = -1               # replies up to this gen_id were talked over
        self._playback_until = 0.0              # monotonic time Twilio should finish playing our audio
        self._downsamplers: dict[int, _Downsampler] = {}
        self._mark_events: dict[str, asyncio.Event] = {}
        self._hangup_task: asyncio.Task | None = None
        self._closed = False

    # -- Twilio protocol ---------------------------------------------------------

    async def set_stream_sid(self, stream_sid: str) -> None:
        self.stream_sid = stream_sid
        pending, self._pending = self._pending, []
        for message in pending:
            await self._send(message)

    async def _send(self, message: dict) -> None:
        if self._closed:
            return
        if not self.stream_sid:
            self._pending.append(message)
            return
        try:
            await self.ws.send_text(json.dumps({**message, "streamSid": self.stream_sid}))
        except Exception as exc:
            logger.error("[TWILIO SINK] send error: %s", exc)

    async def clear_playback(self) -> None:
        """Drop audio Twilio has buffered but not played yet (the caller is talking)."""
        self._pending = [m for m in self._pending if m.get("event") != "media"]
        self._playback_until = time.monotonic()
        await self._send({"event": "clear"})

    def on_mark(self, name: str) -> None:
        event = self._mark_events.pop(name, None)
        if event:
            event.set()

    def request_hangup(self, reason: str) -> None:
        """Hang up once everything the agent said has been played to the caller."""
        if self.hangup_requested or self._closed:
            return
        self.hangup_requested = True
        self.hangup_reason = reason
        logger.info("[TWILIO SINK] hang-up requested (%s)", reason)
        self._hangup_task = asyncio.create_task(self._hang_up_when_played())

    async def _hang_up_when_played(self) -> None:
        # The closing line may still be streaming out of TTS: wait for a short lull.
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline and time.monotonic() - self.last_audio_sent_at < 1.2:
            await asyncio.sleep(0.2)
        if self.stream_sid:
            name = f"hangup-{uuid.uuid4().hex[:8]}"
            played = asyncio.Event()
            self._mark_events[name] = played
            await self._send({"event": "mark", "mark": {"name": name}})
            remaining = max(0.0, self._playback_until - time.monotonic())
            try:
                await asyncio.wait_for(played.wait(), timeout=min(remaining + 3.0, 30.0))
            except asyncio.TimeoutError:
                logger.info("[TWILIO SINK] playback mark not confirmed; hanging up anyway")
        await self.close()

    async def close(self) -> None:
        """Closing the stream ends the call: the TwiML has no verbs after <Connect>."""
        if self._closed:
            return
        self._closed = True
        try:
            await self.ws.close(code=1000)
        except Exception:
            pass

    # -- Pipeline frames ---------------------------------------------------------

    async def process_frame(self, frame, direction):
        try:
            await super().process_frame(frame, direction)
        except Exception as exc:
            logger.error("[TWILIO SINK] base processing failed for %s: %s", type(frame).__name__, exc)

        if isinstance(frame, BargeInFrame):
            self._cut_off_gen_id = max(self._cut_off_gen_id, frame.gen_id)
            await self.clear_playback()
            return
        if isinstance(frame, CancelFrame):
            await self.clear_playback()
            await self.push_frame(frame, direction)
            return
        if isinstance(frame, EndFrame):
            # The conversation reached its end (goodbye said) or the pipeline is stopping.
            self.request_hangup("conversation_complete")
            await self.push_frame(frame, direction)
            return
        if isinstance(frame, AudioRawFrame):
            gen_id = getattr(frame, "gen_id", None)
            if gen_id is not None and gen_id <= self._cut_off_gen_id:
                return  # audio of a reply the caller already talked over
            await self._send_audio(frame.audio, frame.sample_rate)
        elif isinstance(frame, TextFrame) and self.on_transcript and frame.text:
            speaker = "agent" if isinstance(frame, AgentTextFrame) else "user"
            try:
                await self.on_transcript(speaker, frame.text)
            except Exception as exc:
                logger.error("[TWILIO SINK] transcript callback failed: %s", exc)
        await self.push_frame(frame, direction)

    async def _send_audio(self, audio: bytes, sample_rate: int) -> None:
        if not audio:
            return
        downsampler = self._downsamplers.get(sample_rate)
        if downsampler is None:
            downsampler = self._downsamplers[sample_rate] = _Downsampler(sample_rate, TWILIO_SAMPLE_RATE)
        pcm8 = downsampler.process(audio)
        if not pcm8:
            return
        if self.recorder:
            self.recorder.add_agent_audio(pcm8, sample_rate=TWILIO_SAMPLE_RATE)
        now = time.monotonic()
        self._playback_until = max(self._playback_until, now) + len(pcm8) / 2 / TWILIO_SAMPLE_RATE
        self.last_audio_sent_at = now
        payload = base64.b64encode(pcm16_to_ulaw(pcm8)).decode("ascii")
        await self._send({"event": "media", "media": {"payload": payload}})


# ── Call session ──────────────────────────────────────────────────────────────

async def handle_twilio_stream(
    websocket: WebSocket,
    call_id: str,
    *,
    meta: dict,
    ws_manager=None,
    db=None,
    registry=None,
) -> Optional[dict]:
    """Run one live call. `meta` is the call's registry entry (shared, so AMD updates show up).

    Returns the persisted call result, if any.
    """
    await websocket.accept()
    campaign_id = meta.get("campaign_id") or ""
    client_id = meta.get("client_id") or "global"
    lead_uid = meta.get("lead_uid") or call_id
    lead_name = meta.get("lead_name") or "Caller"
    logger.info("[TWILIO] Stream connected call_id=%s campaign=%s direction=%s", call_id, campaign_id, meta.get("direction"))

    from flows.runtime import RealEstateLLMProcessor, RealEstateSTTProcessor, RealEstateTTSProcessor, VoiceTurnState
    from llm.state_manager import StateManager

    transcripts: list[dict] = []

    async def on_transcript(speaker: str, text: str) -> None:
        transcripts.append({"role": "assistant" if speaker == "agent" else "user", "content": text})
        if db and campaign_id:
            await db.update_live_state(lead_uid, campaign_id, lead_name, "Talking", text, transcripts, PROVIDER)
        if ws_manager:
            await ws_manager.send_call_event(
                "call_talking",
                campaign_id=campaign_id, lead_id=lead_uid, lead_name=lead_name,
                status="Talking", snippet=text, transcripts=list(transcripts),
                provider=PROVIDER, client_id=client_id,
            )

    recorder = SessionRecorder(sample_rate=TWILIO_SAMPLE_RATE)
    agent_id = meta.get("agent_id") or os.path.splitext(os.path.basename(meta.get("agent_schema_path") or "default"))[0]
    turn_state = VoiceTurnState()
    source = TwilioSource(recorder=recorder)
    stt = RealEstateSTTProcessor(turn_state=turn_state, agent_id=agent_id, stt_provider=meta.get("stt_provider"))
    llm = RealEstateLLMProcessor(turn_state=turn_state)
    schema_path = meta.get("agent_schema_path")
    if schema_path and os.path.exists(schema_path):
        llm.state_manager = StateManager(schema_path)  # fresh from disk on every call
    state_manager = getattr(llm, "state_manager", None)
    if state_manager is not None and meta.get("lead_name"):
        state_manager.conversation_data["name"] = lead_name
        state_manager.conversation_data["lead_name"] = lead_name
    tts = RealEstateTTSProcessor(
        turn_state=turn_state, agent_id=agent_id,
        tts_provider=meta.get("tts_provider"), voice=meta.get("voice"),
    )
    sink = TwilioSink(websocket, recorder=recorder, on_transcript=on_transcript)

    runner_task = asyncio.create_task(PipelineRunner().run(PipelineTask(Pipeline([source, stt, llm, tts, sink]))))
    source.start()

    max_duration_s = int(meta.get("max_duration_s") or load_config().max_call_seconds)

    async def stop_at_max_duration() -> None:
        await asyncio.sleep(max_duration_s)
        logger.info("[TWILIO] call_id=%s reached the %ss limit", call_id, max_duration_s)
        sink.request_hangup("max_duration")

    watchdog = asyncio.create_task(stop_at_max_duration())
    answered_at: Optional[float] = None
    try:
        while True:
            message = json.loads(await websocket.receive_text())
            event = message.get("event")
            if event == "media":
                media = message.get("media") or {}
                if media.get("track", "inbound") == "inbound" and media.get("payload"):
                    source.queue_audio(ulaw_to_pcm16(base64.b64decode(media["payload"])))
            elif event == "start":
                start = message.get("start") or {}
                stream_sid = start.get("streamSid") or message.get("streamSid") or ""
                call_sid = start.get("callSid") or meta.get("call_sid")
                await sink.set_stream_sid(stream_sid)
                answered_at = time.monotonic()
                meta.update(call_sid=call_sid, stream_started=True)
                logger.info("[TWILIO] Stream started call_id=%s stream=%s call=%s", call_id, stream_sid, call_sid)
                await _on_answered(db, ws_manager, call_id, meta)
            elif event == "mark":
                sink.on_mark((message.get("mark") or {}).get("name", ""))
            elif event == "stop":
                logger.info("[TWILIO] Stream stop received call_id=%s", call_id)
                break
    except WebSocketDisconnect:
        logger.info("[TWILIO] WebSocket disconnected call_id=%s", call_id)
    except RuntimeError as exc:
        # receive() after we closed the socket ourselves (agent hung up)
        logger.info("[TWILIO] Stream closed call_id=%s (%s)", call_id, exc)
    except Exception as exc:
        logger.error("[TWILIO] Stream error call_id=%s: %s", call_id, exc)
    finally:
        watchdog.cancel()
        await source.stop()
        try:
            await source.push_frame(EndFrame(), FrameDirection.DOWNSTREAM)
            await asyncio.sleep(0.3)
            runner_task.cancel()
            await runner_task
        except (asyncio.CancelledError, Exception):
            pass
        await sink.close()

    talk_seconds = time.monotonic() - answered_at if answered_at else 0.0
    recording_url = ""
    try:
        filepath, recording_url = recording_path_and_url("rec_twilio", call_id)
        if recorder.finalize(filepath) <= 0:
            recording_url = ""
    except Exception as exc:
        logger.warning("[TWILIO] Recording finalize failed call_id=%s: %s", call_id, exc)
        recording_url = ""

    result = None
    if answered_at is not None:
        result = await _persist_call_result(
            db=db, ws_manager=ws_manager, llm=llm, meta=meta, call_id=call_id,
            transcripts=transcripts, talk_seconds=talk_seconds, recording_url=recording_url,
        )
    meta.update(stream_ended=True, result_persisted=bool(result) or meta.get("result_persisted", False))
    if meta.get("direction") == "inbound":
        # Inbound calls get no per-call status webhook, so the stream end is final.
        # (Outbound calls keep Twilio's billed duration from the status callback.)
        if db:
            await db.update_telephony_call(call_id, {
                "status": "completed",
                "ended_at": datetime.now().isoformat(),
                "duration_s": int(round(talk_seconds)),
                "outcome": (result or {}).get("outcome") or "completed",
            })
        if registry is not None:
            registry.mark_done(call_id, "completed")
            registry.clear(call_id)
    elif registry is not None:
        registry.update(call_id, stream_ended=True)
    logger.info("[TWILIO] Call session finished call_id=%s talk=%.1fs", call_id, talk_seconds)
    return result


async def _on_answered(db, ws_manager, call_id: str, meta: dict) -> None:
    campaign_id = meta.get("campaign_id") or ""
    try:
        if db:
            fields = {"status": "in-progress", "answered_at": datetime.now().isoformat()}
            if meta.get("call_sid"):
                fields["call_sid"] = meta["call_sid"]
            await db.update_telephony_call(call_id, fields)
            if campaign_id:
                await db.update_live_state(
                    meta.get("lead_uid") or call_id, campaign_id, meta.get("lead_name") or "Caller",
                    "Connected", "", [], PROVIDER,
                )
        if ws_manager:
            await ws_manager.send_call_event(
                "call_connected",
                campaign_id=campaign_id, lead_id=meta.get("lead_uid") or call_id,
                lead_name=meta.get("lead_name") or "Caller", status="Connected",
                provider=PROVIDER, client_id=meta.get("client_id") or "global",
            )
    except Exception as exc:
        logger.warning("[TWILIO] answered bookkeeping failed call_id=%s: %s", call_id, exc)


async def _persist_call_result(
    *,
    db,
    ws_manager,
    llm,
    meta: dict,
    call_id: str,
    transcripts: list[dict],
    talk_seconds: float,
    recording_url: str,
) -> Optional[dict]:
    """Write the answered call's result (same shape as demo results) and tell the dashboard."""
    campaign_id = meta.get("campaign_id") or ""
    if not (db and campaign_id):
        return None
    try:
        state_manager = getattr(llm, "state_manager", None)
        data: dict = dict(getattr(state_manager, "conversation_data", {}) or {})
        history: list[dict] = list(getattr(llm, "history", []) or []) or transcripts
        voicemail = meta.get("answered_by") in MACHINE_ANSWERS
        interested = "Yes" if (data.get("location") or data.get("intent_value")) else "No"
        lead_name = meta.get("lead_name") or "Caller"
        lead_uid = meta.get("lead_uid") or call_id
        result = {
            "name": lead_name,
            "phone": meta.get("lead_phone") or meta.get("phone") or "",
            "calledAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "duration": f"{int(round(talk_seconds))}s",
            "status": "Voicemail" if voicemail else "Connected",
            "outcome": "voicemail" if voicemail else "completed",
            "interested": "—" if voicemail else interested,
            "budget": data.get("budget", "—"),
            "callback": data.get("timeline") or data.get("callback") or "—",
            "location": data.get("location", "—"),
            "transcription": history,
            "provider": PROVIDER,
            "processed": True,
            "lead_data": data,
            "recording_url": recording_url,
            "call_sid": meta.get("call_sid"),
        }
        await db.append_call_result(campaign_id, result)
        await db.update_telephony_call(call_id, {
            "recording_url": recording_url or None,
            "outcome": result["outcome"],
        })
        if meta.get("lead_phone"):
            await db.set_lead_status(campaign_id, meta["lead_phone"], result["outcome"])
        await db.update_live_state(lead_uid, campaign_id, lead_name, "Completed", "Call ended", history, PROVIDER)
        if ws_manager:
            await ws_manager.send_call_event(
                "call_completed",
                campaign_id=campaign_id, lead_id=lead_uid, lead_name=lead_name,
                status="Completed", snippet="Call ended", transcripts=history,
                result=result, provider=PROVIDER, client_id=meta.get("client_id") or "global",
            )
        logger.info("[TWILIO] Result saved call_id=%s campaign=%s turns=%d", call_id, campaign_id, len(history))
        return result
    except Exception as exc:
        logger.error("[TWILIO] Saving call result failed call_id=%s: %s", call_id, exc)
        return None


# ── TwiML ─────────────────────────────────────────────────────────────────────

def _attr(value: str) -> str:
    return escape(str(value), {'"': "&quot;"})


def build_twiml(stream_url: str, parameters: Optional[dict] = None) -> str:
    """TwiML that connects the answered call to our Media Stream WebSocket.

    Twilio's <Stream url> must not contain a query string, so call context is
    passed as <Parameter> elements (they arrive in the "start" event).
    """
    params = "".join(
        f'\n      <Parameter name="{_attr(key)}" value="{_attr(value)}"/>'
        for key, value in (parameters or {}).items()
        if value not in (None, "")
    )
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="{_attr(stream_url)}">{params}
    </Stream>
  </Connect>
</Response>"""


def build_say_and_hangup_twiml(message: str) -> str:
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>{escape(message)}</Say>
  <Hangup/>
</Response>"""


def build_hangup_twiml() -> str:
    return """<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Hangup/>
</Response>"""


# ── Audio helpers ─────────────────────────────────────────────────────────────

def _resample_pcm16(audio: bytes, source_rate: int, target_rate: int) -> bytes:
    if not audio:
        return audio
    samples = np.frombuffer(audio, dtype=np.int16)
    if source_rate == target_rate or samples.size == 0:
        return audio
    gcd = np.gcd(source_rate, target_rate)
    resampled = resample_poly(samples.astype(np.float32), target_rate // gcd, source_rate // gcd)
    return np.clip(resampled, -32768, 32767).astype(np.int16).tobytes()


class _Downsampler:
    """Streaming low-pass + decimation for integer rate ratios (24 kHz → 8 kHz is ÷3).

    Filtering each TTS chunk on its own (resample_poly) restarts the filter at
    every chunk boundary, which is audible as faint clicks; this keeps filter
    state and sample phase across chunks. Non-integer ratios fall back to
    per-chunk resampling.
    """

    def __init__(self, source_rate: int, target_rate: int):
        self.source_rate = source_rate
        self.target_rate = target_rate
        self.factor = source_rate // target_rate if source_rate > target_rate and source_rate % target_rate == 0 else 0
        if self.factor > 1:
            self._taps = firwin(16 * self.factor + 1, 0.9 / self.factor)
            self._state = np.zeros(len(self._taps) - 1)
            self._consumed = 0

    def process(self, pcm16: bytes) -> bytes:
        if self.source_rate == self.target_rate:
            return pcm16
        if self.factor <= 1:
            return _resample_pcm16(pcm16, self.source_rate, self.target_rate)
        samples = np.frombuffer(pcm16, dtype=np.int16).astype(np.float64)
        if samples.size == 0:
            return b""
        filtered, self._state = lfilter(self._taps, 1.0, samples, zi=self._state)
        start = (-self._consumed) % self.factor  # keep every factor-th sample of the whole stream
        self._consumed += samples.size
        out = filtered[start::self.factor]
        return np.clip(np.round(out), -32768, 32767).astype(np.int16).tobytes()


# G.711 μ-law (same arithmetic as the previous per-sample loop, vectorised)
_ULAW_BIAS = 0x84
_ULAW_CLIP = 32635
_ULAW_EXPONENT = np.array(
    [0, 0, 1, 1] + [2] * 4 + [3] * 8 + [4] * 16 + [5] * 32 + [6] * 64 + [7] * 128,
    dtype=np.int32,
)


def _build_ulaw_decode_table() -> np.ndarray:
    table = np.zeros(256, dtype=np.int16)
    for value in range(256):
        byte = ~value & 0xFF
        sign = byte & 0x80
        exponent = (byte >> 4) & 0x07
        mantissa = byte & 0x0F
        sample = (mantissa << (exponent + 3)) + (0x21 << exponent) - 33
        table[value] = -sample if sign else sample
    return table


_ULAW_DECODE = _build_ulaw_decode_table()


def pcm16_to_ulaw(pcm_bytes: bytes) -> bytes:
    samples = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.int32)
    sign = np.where(samples < 0, 0x80, 0)
    magnitude = np.minimum(np.abs(samples), _ULAW_CLIP) + _ULAW_BIAS
    exponent = _ULAW_EXPONENT[magnitude >> 7]
    mantissa = (magnitude >> (exponent + 3)) & 0x0F
    return (~(sign | (exponent << 4) | mantissa) & 0xFF).astype(np.uint8).tobytes()


def ulaw_to_pcm16(ulaw_bytes: bytes) -> bytes:
    return _ULAW_DECODE[np.frombuffer(ulaw_bytes, dtype=np.uint8)].tobytes()


# Backwards-compatible names used by older imports.
_pcm16_to_ulaw = pcm16_to_ulaw
_ulaw_to_pcm16 = ulaw_to_pcm16
