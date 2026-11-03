"""Live Twilio dialer: campaigns, test calls and inbound calls.

A campaign dials its leads with bounded concurrency, waits for each call to
finish (status webhook, with REST polling as a fallback), retries busy/no-answer
leads if asked to, respects calling hours, and can be stopped at any time.
A live provider never falls back to simulated conversations: if Twilio is not
ready, the campaign fails with a clear reason instead of inventing results.
"""

from __future__ import annotations

import asyncio
import logging
import os
import uuid
from datetime import datetime, timedelta
from typing import Callable, Optional

from platform_migration import feature_flags
from telephony import twilio_service
from telephony.call_events import RETRYABLE_OUTCOMES, apply_call_status, save_unanswered_result
from telephony.dial_policy import CallingWindow, DialSettings, load_calling_window
from telephony.phone_utils import mask_phone, normalize_e164

logger = logging.getLogger("telephony.dialer")

PROVIDER = "twilio"

# Errors that will hit every call (bad credentials, inactive account, unreachable
# webhooks): stop the campaign instead of failing each lead one by one.
_FATAL_CODES = {20003, 20005, 21205}

_ACTIVE_DIALERS: dict[str, asyncio.Event] = {}
_DIALER_STATE: dict[str, dict] = {}


class PreflightError(Exception):
    def __init__(self, problems: list[str]):
        super().__init__(problems[0] if problems else "Live calling is not ready")
        self.problems = problems


def _deps():
    from db.db_manager import db
    from ws_hub import call_registry, ws_manager

    return db, ws_manager, call_registry


def is_dialing(campaign_id: str) -> bool:
    return campaign_id in _ACTIVE_DIALERS


def request_stop(campaign_id: str) -> bool:
    event = _ACTIVE_DIALERS.get(campaign_id)
    if event is None:
        return False
    event.set()
    return True


def dialer_state(campaign_id: str) -> Optional[dict]:
    state = _DIALER_STATE.get(campaign_id)
    return dict(state) if state else None


def _set_state(campaign_id: str, state: str, message: str = "", resumes_at: Optional[str] = None) -> None:
    _DIALER_STATE[campaign_id] = {"state": state, "message": message, "resumes_at": resumes_at}


# ── Readiness ─────────────────────────────────────────────────────────────────

async def resolve_caller_number(
    *,
    client_id: Optional[str],
    agent_id: Optional[str] = None,
    campaign_id: Optional[str] = None,
    caller_number_id: Optional[str] = None,
    db=None,
) -> Optional[dict]:
    """The Twilio number a call is placed from. Each company calls from its own numbers."""
    db = db or _deps()[0]
    company = client_id if client_id and client_id != "global" else None
    if caller_number_id:
        number = await db.get_phone_number(caller_number_id)
        if not number or str(number.get("provider") or PROVIDER).lower() != PROVIDER:
            return None
        if company and number.get("client_id") != company:
            return None
        return number
    if company:
        return await db.get_phone_number_for_campaign(
            client_id=company, agent_id=agent_id, campaign_id=campaign_id, provider=PROVIDER,
        )
    default_number = (os.getenv("TWILIO_FROM_NUMBER") or "").strip()
    if default_number:
        return {"id": None, "phone": normalize_e164(default_number) or default_number, "provider": PROVIDER, "client_id": None}
    return None


async def preflight(
    *,
    client_id: Optional[str],
    agent_id: Optional[str] = None,
    campaign_id: Optional[str] = None,
    caller_number_id: Optional[str] = None,
    check_account: bool = True,
    db=None,
) -> tuple[list[str], Optional[dict]]:
    """Everything that must be true before real calls are placed, as plain-language problems."""
    problems: list[str] = []
    cfg = twilio_service.load_config()
    if not cfg.configured:
        problems.append(
            "Twilio isn't connected yet. Add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to Backend/.env and restart the backend."
        )
    elif check_account:
        account = await twilio_service.fetch_account(cfg)
        if not account.get("ok"):
            problems.append(account.get("message") or "Twilio rejected the credentials.")
        elif str(account.get("status") or "active").lower() != "active":
            problems.append(f"The Twilio account is {account.get('status')}. Reactivate it in the Twilio Console.")
    if not cfg.webhook_public:
        problems.append(
            "Set WEBHOOK_BASE_URL in Backend/.env to the backend's public https:// address so Twilio can reach it."
        )
    caller = await resolve_caller_number(
        client_id=client_id, agent_id=agent_id, campaign_id=campaign_id, caller_number_id=caller_number_id, db=db,
    )
    if not caller:
        if caller_number_id:
            problems.append("The selected caller ID is not one of this company's Twilio numbers.")
        elif client_id and client_id != "global":
            problems.append("This company has no Twilio phone number yet. Assign one on the Telephony page.")
        else:
            problems.append("Choose a company for this campaign, or set TWILIO_FROM_NUMBER for platform-level calls.")
    return problems, caller


# ── Single calls ──────────────────────────────────────────────────────────────

def _max_duration(agent: Optional[dict], cfg: twilio_service.TwilioConfig) -> int:
    try:
        agent_limit = int((agent or {}).get("max_duration") or 0)
    except (TypeError, ValueError):
        agent_limit = 0
    return min(agent_limit, cfg.max_call_seconds) if agent_limit > 0 else cfg.max_call_seconds


async def place_call(
    *,
    to_number: str,
    from_number: str,
    client_id: Optional[str],
    campaign_id: str,
    agent_id: Optional[str],
    agent_schema_path: str,
    lead_name: str,
    lead_phone: str,
    lead_uid: str,
    attempt: int = 1,
    final_attempt: bool = True,
    awaited: bool = False,
) -> dict:
    """Register, record and start one outbound call. Raises TwilioError if Twilio refuses it."""
    db, _ws_manager, registry = _deps()
    cfg = twilio_service.load_config()
    agent = await db.get_agent(agent_id) if agent_id else None
    max_duration = _max_duration(agent, cfg)
    call_id = uuid.uuid4().hex
    meta = {
        "call_id": call_id,
        "direction": "outbound",
        "provider": PROVIDER,
        "campaign_id": campaign_id,
        "client_id": client_id or "global",
        "agent_id": agent_id,
        "agent_schema_path": agent_schema_path,
        "lead_uid": lead_uid,
        "lead_name": lead_name,
        "lead_phone": lead_phone,
        "phone": to_number,
        "to_number": to_number,
        "from_number": from_number,
        "tts_provider": (agent or {}).get("tts_provider"),
        "stt_provider": (agent or {}).get("stt_provider"),
        "voice": (agent or {}).get("voice"),
        "max_duration_s": max_duration,
        "attempt": attempt,
        "final_attempt": final_attempt,
        "awaited": awaited,
    }
    registry.register(call_id, meta)
    await db.create_telephony_call({
        "id": call_id, "provider": PROVIDER, "direction": "outbound",
        "client_id": client_id if client_id and client_id != "global" else None,
        "campaign_id": campaign_id or None, "agent_id": agent_id, "lead_uid": lead_uid,
        "lead_name": lead_name, "to_number": to_number, "from_number": from_number,
        "status": "queued", "attempt": attempt,
    })
    try:
        created = await twilio_service.create_call(
            to=to_number, from_=from_number, call_id=call_id, time_limit=max_duration, cfg=cfg,
        )
    except twilio_service.TwilioError as exc:
        await db.update_telephony_call(call_id, {
            "status": "failed", "outcome": "failed",
            "error_code": str(exc.code) if exc.code else None,
            "error_message": exc.friendly, "ended_at": datetime.now().isoformat(),
        })
        registry.update(call_id, final_status="failed", error=exc.friendly)
        if not awaited:
            registry.clear(call_id)
        raise
    meta.update(call_sid=created["call_sid"], status=created["status"])
    await db.update_telephony_call(call_id, {"call_sid": created["call_sid"], "status": created["status"]})
    logger.info("[DIALER] call_id=%s to=%s from=%s", call_id, mask_phone(to_number), mask_phone(from_number))
    return {"call_id": call_id, **created}


async def _wait_for_call_end(call_id: str, call_sid: str, *, deadline_s: float, db, ws_manager, registry) -> str:
    """Wait for the call's final status; poll Twilio if the webhook doesn't arrive."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + deadline_s
    while True:
        remaining = deadline - loop.time()
        if remaining <= 0:
            break
        status = await registry.wait_done(call_id, timeout=min(15.0, remaining))
        if status:
            return status
        try:
            info = await twilio_service.fetch_call(call_sid)
        except twilio_service.TwilioError as exc:
            logger.warning("[DIALER] status poll failed call_id=%s: %s", call_id, exc.friendly)
            continue
        if info.get("status") in twilio_service.TERMINAL_STATUSES:
            await apply_call_status(call_id, {
                "CallStatus": info["status"], "CallSid": call_sid, "CallDuration": info.get("duration_s"),
                "AnsweredBy": info.get("answered_by"), "price": info.get("price"), "price_unit": info.get("price_unit"),
            }, db=db, ws_manager=ws_manager, registry=registry)
            return (registry.get(call_id) or {}).get("final_status") or twilio_service.outcome_for(info["status"])
    logger.warning("[DIALER] call_id=%s exceeded its time budget; hanging up", call_id)
    try:
        await twilio_service.hangup_call(call_sid)
    except twilio_service.TwilioError:
        pass
    await apply_call_status(call_id, {"CallStatus": "failed", "CallSid": call_sid, "ErrorCode": "timeout"},
                            db=db, ws_manager=ws_manager, registry=registry)
    return "failed"


async def _ensure_answered_result(meta: dict, context: dict, *, db, ws_manager) -> None:
    """Answered calls get their result from the stream handler; flag calls whose audio never connected."""
    for _ in range(40):
        if meta.get("result_persisted") or (meta.get("stream_ended") and not meta.get("stream_started")):
            break
        await asyncio.sleep(0.5)
    if meta.get("result_persisted") or meta.get("stream_started"):
        return
    await save_unanswered_result(
        db=db, ws_manager=ws_manager, call_id=meta.get("call_id") or "", context=context,
        status_text="No audio", outcome="no_audio", call_sid=meta.get("call_sid"),
        detail="The call was answered but its audio stream never connected. Check WEBHOOK_BASE_URL.",
    )
    meta["result_persisted"] = True


# ── Campaigns ─────────────────────────────────────────────────────────────────

async def _notify(ws_manager, campaign_id: str, client_scope: str, message: str, level: str = "info") -> None:
    payload = {"type": "campaign_notice", "campaignId": campaign_id, "message": message, "level": level}
    try:
        await ws_manager.broadcast_all(payload)
        if feature_flags.is_enabled("ws.scoped_events") and client_scope != "global":
            await ws_manager.broadcast_to_client(client_scope, payload)
    except Exception as exc:
        logger.warning("[DIALER] notice broadcast failed: %s", exc)


async def _wait_for_calling_hours(window: CallingWindow, stop_event: asyncio.Event, campaign_id: str, client_scope: str, ws_manager) -> bool:
    if window.is_open():
        return True
    info = window.describe()
    resumes_at = (datetime.now() + timedelta(seconds=info["seconds_until_open"])).isoformat()
    message = f"Outside calling hours ({info['start']}–{info['end']} {info['timezone']}). Dialing resumes automatically."
    _set_state(campaign_id, "waiting_calling_hours", message, resumes_at)
    await _notify(ws_manager, campaign_id, client_scope, message)
    while not window.is_open() and not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=min(60, max(1, window.seconds_until_open())))
        except asyncio.TimeoutError:
            pass
    _set_state(campaign_id, "dialing")
    return not stop_event.is_set()


async def _dial_lead(
    *,
    lead: dict,
    attempt: int,
    final_attempt: bool,
    campaign_id: str,
    client_id: Optional[str],
    agent_id: str,
    schema_path: str,
    caller: dict,
    cfg: twilio_service.TwilioConfig,
    fatal: dict,
    db,
    ws_manager,
    registry,
) -> str:
    raw_phone = str(lead.get("phone") or "").strip()
    name = str(lead.get("name") or "").strip() or "Lead"
    client_scope = client_id or "global"
    lead_uid = f"{campaign_id}_{raw_phone}"
    context = {"campaign_id": campaign_id, "client_id": client_scope, "lead_uid": lead_uid, "lead_name": name, "lead_phone": raw_phone}

    to_number = normalize_e164(raw_phone)
    if not to_number:
        await save_unanswered_result(
            db=db, ws_manager=ws_manager, call_id=lead_uid, context=context,
            status_text="Invalid number", outcome="invalid_number",
            detail=f"'{raw_phone}' is not a dialable phone number. Use the full number, e.g. +91 98765 43210.",
        )
        return "invalid_number"

    await db.set_lead_status(campaign_id, raw_phone, "dialing")
    await db.update_live_state(lead_uid, campaign_id, name, "Dialing...", "", [], PROVIDER)
    await ws_manager.send_call_event(
        "call_ringing", campaign_id=campaign_id, lead_id=lead_uid, lead_name=name,
        status="Dialing...", provider=PROVIDER, client_id=client_scope,
    )
    try:
        placed = await place_call(
            to_number=to_number, from_number=caller["phone"], client_id=client_id,
            campaign_id=campaign_id, agent_id=agent_id, agent_schema_path=schema_path,
            lead_name=name, lead_phone=raw_phone, lead_uid=lead_uid,
            attempt=attempt, final_attempt=final_attempt, awaited=True,
        )
    except twilio_service.TwilioError as exc:
        await save_unanswered_result(
            db=db, ws_manager=ws_manager, call_id=lead_uid, context=context,
            status_text="Failed", outcome="failed", detail=exc.friendly,
        )
        if isinstance(exc, twilio_service.TwilioNotConfigured) or exc.code in _FATAL_CODES:
            fatal["message"] = exc.friendly
            return "fatal"
        return "failed"

    call_id = placed["call_id"]
    try:
        meta = registry.get(call_id) or {}
        deadline_s = cfg.ring_timeout_s + int(meta.get("max_duration_s") or cfg.max_call_seconds) + 120
        outcome = await _wait_for_call_end(
            call_id, placed["call_sid"], deadline_s=deadline_s, db=db, ws_manager=ws_manager, registry=registry,
        )
        if outcome == "completed":
            await _ensure_answered_result(meta, context, db=db, ws_manager=ws_manager)
        return outcome
    finally:
        registry.clear(call_id)


async def run_twilio_campaign(
    campaign_id: str,
    agent_id: str,
    client_id: Optional[str],
    *,
    resolve_schema: Callable[[str], str],
) -> None:
    db, ws_manager, registry = _deps()
    client_scope = client_id or "global"
    stop_event = asyncio.Event()
    _ACTIVE_DIALERS[campaign_id] = stop_event
    _set_state(campaign_id, "starting")
    final_status = "Done"
    final_message = f"Campaign {campaign_id} completed."
    fatal: dict = {"message": None}
    try:
        settings = DialSettings.from_dict(await db.get_campaign_dial_settings(campaign_id))
        problems, caller = await preflight(
            client_id=client_id, agent_id=agent_id, campaign_id=campaign_id,
            caller_number_id=settings.caller_number_id, db=db,
        )
        if problems:
            final_status, final_message = "Failed", problems[0]
            return
        leads = await db.get_leads_for_campaign(campaign_id)
        schema_path = resolve_schema(agent_id)
        window = load_calling_window()
        cfg = twilio_service.load_config()
        semaphore = asyncio.Semaphore(settings.max_concurrent_calls)
        pending: list[tuple[dict, int]] = [(lead, 1) for lead in leads]
        logger.info(
            "[DIALER] campaign=%s leads=%d concurrency=%d retries=%d caller=%s",
            campaign_id, len(leads), settings.max_concurrent_calls, settings.retries, mask_phone(caller["phone"]),
        )

        while pending and not stop_event.is_set():
            _set_state(campaign_id, "dialing")
            dialed: list[tuple[dict, int, asyncio.Task]] = []
            for lead, attempt in pending:
                if stop_event.is_set():
                    break
                if not await _wait_for_calling_hours(window, stop_event, campaign_id, client_scope, ws_manager):
                    break
                await semaphore.acquire()
                if stop_event.is_set():
                    semaphore.release()
                    break
                task = asyncio.create_task(_dial_lead(
                    lead=lead, attempt=attempt, final_attempt=attempt > settings.retries,
                    campaign_id=campaign_id, client_id=client_id, agent_id=agent_id,
                    schema_path=schema_path, caller=caller, cfg=cfg, fatal=fatal,
                    db=db, ws_manager=ws_manager, registry=registry,
                ))
                task.add_done_callback(lambda _task: semaphore.release())
                dialed.append((lead, attempt, task))
            outcomes = await asyncio.gather(*(task for _lead, _attempt, task in dialed), return_exceptions=True)

            pending = []
            for (lead, attempt, _task), outcome in zip(dialed, outcomes):
                if isinstance(outcome, BaseException):
                    logger.error("[DIALER] lead %s failed: %s", mask_phone(lead.get("phone")), outcome)
                    continue
                if outcome == "fatal":
                    stop_event.set()
                elif outcome in RETRYABLE_OUTCOMES and attempt <= settings.retries:
                    pending.append((lead, attempt + 1))
            if pending and not stop_event.is_set():
                minutes = max(1, round(settings.retry_delay_s / 60))
                message = f"Retrying {len(pending)} unanswered lead{'s' if len(pending) != 1 else ''} in about {minutes} min."
                resumes_at = (datetime.now() + timedelta(seconds=settings.retry_delay_s)).isoformat()
                _set_state(campaign_id, "waiting_retry", message, resumes_at)
                await _notify(ws_manager, campaign_id, client_scope, message)
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=settings.retry_delay_s)
                except asyncio.TimeoutError:
                    pass

        if fatal["message"]:
            final_status, final_message = "Failed", fatal["message"]
        elif stop_event.is_set():
            final_status, final_message = "Stopped", f"Campaign {campaign_id} was stopped."
    except Exception as exc:
        logger.exception("[DIALER] campaign=%s crashed: %s", campaign_id, exc)
        final_status, final_message = "Failed", "The dialer hit an unexpected error. Check the backend logs."
    finally:
        _ACTIVE_DIALERS.pop(campaign_id, None)
        _DIALER_STATE.pop(campaign_id, None)
        await db.set_campaign_status(campaign_id, final_status)
        payload = {"type": "campaign_completed", "campaignId": campaign_id, "status": final_status, "message": final_message}
        await ws_manager.broadcast_all(payload)
        if feature_flags.is_enabled("ws.scoped_events") and client_scope != "global":
            await ws_manager.broadcast_to_client(client_scope, payload)
        logger.info("[DIALER] campaign=%s finished status=%s (%s)", campaign_id, final_status, final_message)


async def hang_up_campaign_calls(campaign_id: str) -> int:
    """Hang up calls of a campaign that are still ringing or in progress."""
    _db, _ws_manager, registry = _deps()
    hung_up = 0
    for meta in registry.active_for_campaign(campaign_id):
        if meta.get("call_sid"):
            try:
                await twilio_service.hangup_call(meta["call_sid"])
                hung_up += 1
            except twilio_service.TwilioError as exc:
                logger.warning("[DIALER] hang-up failed call_id=%s: %s", meta.get("call_id"), exc.friendly)
    return hung_up


# ── Test and inbound calls ────────────────────────────────────────────────────

async def _ensure_campaign_row(db, campaign_id: str, name: str, client_id: Optional[str]) -> None:
    if await db.get_campaign(campaign_id):
        return
    await db.upsert_campaign(campaign_id, {
        "name": name,
        "status": "Active",
        "agent_id": None,  # FK column: these service campaigns are not tied to one agent row
        "client_id": client_id,
        "telephony_provider": PROVIDER,
        "created_at": datetime.now().isoformat(),
    })


async def place_test_call(
    *,
    to_number_raw: str,
    client_id: Optional[str],
    number_id: Optional[str] = None,
    agent_id: Optional[str] = None,
    resolve_schema: Callable[[str], str],
) -> dict:
    """One real call to a phone you choose, to verify the whole setup end to end."""
    db, _ws_manager, _registry = _deps()
    to_number = normalize_e164(to_number_raw)
    if not to_number:
        raise PreflightError(["Enter the phone number in full, for example +91 98765 43210."])
    company = client_id if client_id and client_id != "global" else None
    problems, caller = await preflight(client_id=company, agent_id=agent_id, caller_number_id=number_id, db=db)
    if problems:
        raise PreflightError(problems)
    campaign_id = f"test-calls-{company or 'platform'}"
    await _ensure_campaign_row(db, campaign_id, "Test calls", company)
    agent_key = agent_id or (await db.get_assignment(company) if company else None) or "default"
    placed = await place_call(
        to_number=to_number, from_number=caller["phone"], client_id=company,
        campaign_id=campaign_id, agent_id=agent_key, agent_schema_path=resolve_schema(agent_key),
        lead_name="Test call", lead_phone=to_number, lead_uid=f"{campaign_id}_{to_number}",
    )
    return {**placed, "campaign_id": campaign_id, "to_number": to_number, "from_number": caller["phone"]}


async def register_inbound_call(
    *,
    to_number: str,
    from_number: str,
    call_sid: str,
    resolve_schema: Callable[[str], str],
) -> Optional[dict]:
    """Route a call to one of our numbers to the owning company's agent."""
    db, _ws_manager, registry = _deps()
    route = await db.resolve_phone_number_route(to_number, PROVIDER)
    client_id = route.get("client_id") if route else None
    agent_id = route.get("agent_id") if route else None
    if not client_id:
        numbers = await db.list_phone_numbers()
        owned = next((n for n in numbers if n.get("phone") == to_number and n.get("client_id")), None)
        if not owned:
            return None
        client_id = owned["client_id"]
    await db.append_tenant_audit_event(
        client_id=client_id,
        action="telephony.webhook_route_resolved",
        resource_type="phone_number",
        resource_id=(route or {}).get("number_id") or to_number,
        metadata={"phone": to_number, "provider": PROVIDER, "routing_mode": (route or {}).get("routing_mode")},
    )
    agent_id = agent_id or await db.get_assignment(client_id) or "default"
    agent = await db.get_agent(agent_id) if agent_id != "default" else None
    campaign_id = f"inbound-{client_id}"
    await _ensure_campaign_row(db, campaign_id, "Inbound calls", client_id)
    cfg = twilio_service.load_config()
    call_id = uuid.uuid4().hex
    caller_number = from_number or "unknown"
    meta = {
        "call_id": call_id,
        "direction": "inbound",
        "provider": PROVIDER,
        "campaign_id": campaign_id,
        "client_id": client_id,
        "agent_id": agent_id,
        "agent_schema_path": resolve_schema(agent_id),
        "lead_uid": f"{campaign_id}_{caller_number}",
        "lead_name": caller_number,
        "lead_phone": caller_number,
        "phone": caller_number,
        "to_number": to_number,
        "from_number": from_number,
        "call_sid": call_sid,
        "tts_provider": (agent or {}).get("tts_provider"),
        "stt_provider": (agent or {}).get("stt_provider"),
        "voice": (agent or {}).get("voice"),
        "max_duration_s": _max_duration(agent, cfg),
    }
    registry.register(call_id, meta)
    await db.create_telephony_call({
        "id": call_id, "call_sid": call_sid, "provider": PROVIDER, "direction": "inbound",
        "client_id": client_id, "campaign_id": campaign_id, "agent_id": agent_id,
        "lead_uid": meta["lead_uid"], "lead_name": caller_number,
        "to_number": to_number, "from_number": from_number, "status": "ringing",
    })
    logger.info("[DIALER] inbound call_id=%s to=%s client=%s", call_id, mask_phone(to_number), client_id)
    return meta
