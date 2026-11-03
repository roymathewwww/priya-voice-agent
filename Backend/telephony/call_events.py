"""Apply Twilio call-status and answering-machine events to the platform.

Used by the status webhooks and by the dialer's REST polling fallback, so a call
ends up in the same state whichever signal arrives first.

Answered calls get their result row from the stream handler (it has the
transcript). Calls that never connect (busy, no answer, failed, voicemail) get
their result row here, so every dialled lead shows an outcome in Results.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Optional

from telephony import twilio_service

logger = logging.getLogger("telephony.events")

PROVIDER = "twilio"
RETRYABLE_OUTCOMES = frozenset({"busy", "no_answer"})


def _first(payload: dict, *keys: str):
    for key in keys:
        value = payload.get(key)
        if value not in (None, ""):
            return value
    return None


def _to_int(value) -> int:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def _call_context(meta: dict, record: dict, call_id: str) -> dict:
    campaign_id = meta.get("campaign_id") or record.get("campaign_id") or ""
    return {
        "campaign_id": campaign_id,
        "client_id": meta.get("client_id") or record.get("client_id") or "global",
        "lead_uid": meta.get("lead_uid") or record.get("lead_uid") or call_id,
        "lead_name": meta.get("lead_name") or record.get("lead_name") or "Lead",
        "lead_phone": meta.get("lead_phone") or record.get("to_number") or "",
    }


async def save_unanswered_result(
    *,
    db,
    ws_manager,
    call_id: str,
    context: dict,
    status_text: str,
    outcome: str,
    call_sid: Optional[str] = None,
    detail: Optional[str] = None,
) -> Optional[dict]:
    """Result row + dashboard event for a lead the agent never spoke to."""
    campaign_id = context.get("campaign_id")
    if not campaign_id:
        return None
    result = {
        "name": context.get("lead_name") or "Lead",
        "phone": context.get("lead_phone") or "",
        "calledAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "duration": "0s",
        "status": status_text,
        "outcome": outcome,
        "interested": "—",
        "budget": "—",
        "callback": "—",
        "location": "—",
        "transcription": [],
        "provider": PROVIDER,
        "processed": True,
        "lead_data": {"call_outcome": outcome, **({"detail": detail} if detail else {})},
        "call_sid": call_sid,
    }
    await db.append_call_result(campaign_id, result)
    if context.get("lead_phone"):
        await db.set_lead_status(campaign_id, context["lead_phone"], outcome)
    await db.update_live_state(
        context["lead_uid"], campaign_id, context["lead_name"], status_text, detail or "", [], PROVIDER,
    )
    if ws_manager:
        await ws_manager.send_call_event(
            "call_completed",
            campaign_id=campaign_id, lead_id=context["lead_uid"], lead_name=context["lead_name"],
            status=status_text, snippet=detail or status_text, result=result,
            provider=PROVIDER, client_id=context["client_id"],
        )
    return result


async def apply_call_status(call_id: str, payload: dict, *, db=None, ws_manager=None, registry=None) -> Optional[dict]:
    """Apply one status update. `payload` is Twilio's webhook form (or the same keys from a REST poll)."""
    if db is None or ws_manager is None or registry is None:
        from db.db_manager import db as _db
        from ws_hub import call_registry as _registry, ws_manager as _ws

        db, ws_manager, registry = db or _db, ws_manager or _ws, registry or _registry

    meta = registry.get(call_id) or {}
    record = await db.get_telephony_call(call_id)
    if not record and not meta:
        logger.warning("[TWILIO] status for unknown call_id=%s ignored", call_id)
        return None
    record = record or {}

    status = str(_first(payload, "CallStatus", "status") or "").lower()
    call_sid = _first(payload, "CallSid", "call_sid") or record.get("call_sid") or meta.get("call_sid")
    answered_by = _first(payload, "AnsweredBy", "answered_by") or meta.get("answered_by") or record.get("answered_by")
    duration_s = _to_int(_first(payload, "CallDuration", "duration_s"))
    now = datetime.now().isoformat()

    already_final = record.get("status") in twilio_service.TERMINAL_STATUSES
    if already_final and status in twilio_service.ACTIVE_STATUSES:
        return record  # late, out-of-order event

    fields: dict = {"status": status} if status else {}
    if call_sid:
        fields["call_sid"] = call_sid
    if answered_by:
        fields["answered_by"] = answered_by
    if status == "in-progress" and not record.get("answered_at"):
        fields["answered_at"] = now
    if duration_s:
        fields["duration_s"] = duration_s
    error_code = _first(payload, "ErrorCode", "error_code")
    if error_code:
        fields["error_code"] = str(error_code)
    for key in ("price", "price_unit"):
        if payload.get(key):
            fields[key] = str(payload[key])

    terminal = status in twilio_service.TERMINAL_STATUSES
    outcome = twilio_service.outcome_for(status, answered_by) if terminal else None
    if terminal:
        fields["ended_at"] = now
        fields["outcome"] = outcome
    updated = await db.update_telephony_call(call_id, fields) if record else None
    registry.update(call_id, status=status, call_sid=call_sid, answered_by=answered_by)

    context = _call_context(meta, record, call_id)
    if status == "ringing" and context["campaign_id"]:
        await db.update_live_state(
            context["lead_uid"], context["campaign_id"], context["lead_name"], "Ringing...", "", [], PROVIDER,
        )
        await ws_manager.send_call_event(
            "call_ringing",
            campaign_id=context["campaign_id"], lead_id=context["lead_uid"], lead_name=context["lead_name"],
            status="Ringing...", provider=PROVIDER, client_id=context["client_id"],
        )

    if terminal and not already_final:
        answered = bool(meta.get("stream_started") or record.get("answered_at") or fields.get("answered_at"))
        if outcome == "voicemail" or not answered:
            final_attempt = meta.get("final_attempt", True)
            retry_pending = outcome in RETRYABLE_OUTCOMES and not final_attempt
            if not meta.get("result_persisted") and not retry_pending:
                await save_unanswered_result(
                    db=db, ws_manager=ws_manager, call_id=call_id, context=context,
                    status_text=twilio_service.status_label(status, answered_by),
                    outcome=outcome, call_sid=call_sid,
                )
                registry.update(call_id, result_persisted=True)
            elif retry_pending and context["campaign_id"]:
                await db.update_live_state(
                    context["lead_uid"], context["campaign_id"], context["lead_name"],
                    f"{twilio_service.status_label(status)} — will retry", "", [], PROVIDER,
                )
        registry.mark_done(call_id, outcome or status)
        if not meta.get("awaited"):
            registry.clear(call_id)  # no dialer waiting (test or inbound call)
        logger.info("[TWILIO] call_id=%s finished status=%s outcome=%s duration=%ss", call_id, status, outcome, duration_s)
    return updated or record


async def apply_amd_result(call_id: str, payload: dict, *, db=None, registry=None) -> Optional[str]:
    """Answering-machine detection result. A machine answer is hung up and recorded as voicemail."""
    if db is None or registry is None:
        from db.db_manager import db as _db
        from ws_hub import call_registry as _registry

        db, registry = db or _db, registry or _registry
    answered_by = str(_first(payload, "AnsweredBy", "answered_by") or "")
    call_sid = _first(payload, "CallSid", "call_sid")
    registry.update(call_id, answered_by=answered_by)
    if await db.get_telephony_call(call_id):
        await db.update_telephony_call(call_id, {"answered_by": answered_by})
    if answered_by in twilio_service.MACHINE_ANSWERS and call_sid:
        logger.info("[TWILIO] call_id=%s answered by %s — hanging up", call_id, answered_by)
        try:
            await twilio_service.hangup_call(call_sid)
        except twilio_service.TwilioError as exc:
            logger.warning("[TWILIO] could not hang up voicemail call_id=%s: %s", call_id, exc.friendly)
    return answered_by
