"""Call result records built from what the agent collected during the call.

Results used to hard-code real-estate fields (budget, location, property type), so an
education or insurance call saved "—" everywhere and was never marked interested. The record
now carries whatever details the agent's own flow collected (`lead_data`), plus the real-estate
fields when the Suncity engine collected them.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

_YES = {"yes", "y", "true", "interested", "haan", "ha", "ji", "sure", "definitely"}
_NO = {"no", "n", "false", "not interested", "nahi", "nope"}
# Placeholder keys every StateManager pre-creates; they aren't details the caller gave.
_IGNORED_KEYS = {"name", "lead_name", "confirmation", "intent"}
_CALLBACK_KEYS = (
    "callback", "callback_time", "callback_date", "preferred_time", "appointment_time",
    "visit_time", "interview_time", "timeline",
)
_LEGACY_FIELDS = ("budget", "location", "timeline", "property_type")


def collected_details(state_manager: Any) -> dict[str, str]:
    data = getattr(state_manager, "conversation_data", None) or {}
    return {
        str(key): str(value)
        for key, value in data.items()
        if key not in _IGNORED_KEYS and value not in (None, "", [], {}, "—")
    }


def _interested(details: dict[str, str]) -> str:
    raw = details.get("interested")
    if raw is not None:
        value = raw.strip().lower()
        if value in _YES or value.startswith("yes"):
            return "Yes"
        if value in _NO or value.startswith("no"):
            return "No"
        return raw
    # Without an explicit answer, any detail they gave (beyond their name) means they engaged.
    meaningful = [k for k in details if k not in {"interested", "user_name"}]
    return "Yes" if meaningful else "No"


def build_call_result(
    state_manager: Any,
    *,
    lead_name: str,
    phone: str,
    transcripts: list[dict],
    provider: str,
    duration_s: Optional[float] = None,
    status: str = "Connected",
) -> dict:
    details = collected_details(state_manager)
    callback = next((details[k] for k in _CALLBACK_KEYS if details.get(k)), "—")
    result = {
        "name": lead_name,
        "phone": phone,
        "calledAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "duration": int(duration_s) if duration_s else len(transcripts) * 8,
        "status": status,
        "interested": _interested(details),
        "callback": callback,
        "transcription": transcripts,
        "provider": provider,
        "processed": True,
        "lead_data": details,
    }
    for field in _LEGACY_FIELDS:
        if details.get(field):
            result[field] = details[field]
    return result
