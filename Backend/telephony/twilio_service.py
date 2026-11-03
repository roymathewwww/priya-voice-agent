"""Twilio integration: configuration, REST calls and webhook security.

Going live only needs environment variables in Backend/.env (see TWILIO_SETUP.md):

    TWILIO_ACCOUNT_SID=AC...          required
    TWILIO_AUTH_TOKEN=...             required (also used to verify webhook signatures)
    WEBHOOK_BASE_URL=https://...      the backend's public https address

The Twilio SDK is synchronous, so every REST call runs in a worker thread: a slow
Twilio response must never stall the event loop that is streaming live call audio.
"""

from __future__ import annotations

import asyncio
import logging
import os
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Optional
from urllib.parse import urlsplit

logger = logging.getLogger("telephony.twilio")

# Twilio call lifecycle (https://www.twilio.com/docs/voice/api/call-resource#call-status-values)
ACTIVE_STATUSES = frozenset({"queued", "initiated", "ringing", "in-progress"})
TERMINAL_STATUSES = frozenset({"completed", "busy", "no-answer", "failed", "canceled"})
MACHINE_ANSWERS = frozenset({
    "machine_start", "machine_end_beep", "machine_end_silence", "machine_end_other", "fax",
})

STATUS_LABELS = {
    "queued": "Queued",
    "initiated": "Dialing...",
    "ringing": "Ringing...",
    "in-progress": "In call",
    "completed": "Completed",
    "busy": "Busy",
    "no-answer": "No answer",
    "failed": "Failed",
    "canceled": "Canceled",
    "voicemail": "Voicemail",
}

NUMBER_TYPES = ("local", "mobile", "toll_free")

# Plain-language explanations for the Twilio error codes people hit while going live.
_FRIENDLY_ERRORS: dict[int, str] = {
    20003: "Twilio rejected the credentials. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in Backend/.env.",
    20404: "Twilio could not find that resource (it may belong to another account).",
    21205: "WEBHOOK_BASE_URL is not a valid public URL, so Twilio cannot reach the backend.",
    21210: "The caller ID is not a number owned by (or verified in) this Twilio account.",
    21211: "The number being called is not a valid phone number.",
    21212: "The caller ID number is invalid.",
    21214: "The number being called cannot be reached.",
    21215: "Twilio's geo permissions block calls to this country. Enable it in the Twilio Console under Voice > Settings > Geo permissions.",
    21216: "Twilio blocks calls to this number (high-risk destination).",
    21217: "The number being called is not valid for this caller ID.",
    21219: "Trial accounts can only call verified numbers. Verify the number in the Twilio Console or upgrade the account.",
    21401: "That is not a valid phone number.",
    21422: "This phone number is no longer available to buy.",
    21452: "No phone numbers are available for that search.",
    21631: "This number needs a registered address in Twilio. Buy it in the Twilio Console, then import it here.",
    21649: "This number needs a regulatory bundle in Twilio. Buy it in the Twilio Console, then import it here.",
}


# ── Configuration ─────────────────────────────────────────────────────────────

def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(str(os.getenv(name, default)).strip())
    except ValueError:
        value = default
    return max(minimum, min(maximum, value))


def _env_float(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(str(os.getenv(name, default)).strip())
    except ValueError:
        value = default
    return max(minimum, min(maximum, value))


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def webhook_base_url() -> str:
    return (os.getenv("WEBHOOK_BASE_URL") or "").strip().rstrip("/")


def is_public_https(url: str) -> bool:
    """Twilio can only reach public https URLs (no localhost, no plain http)."""
    normalized = (url or "").strip().lower()
    if not normalized.startswith("https://"):
        return False
    host = urlsplit(normalized).hostname or ""
    return bool(host) and host not in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} and not host.endswith(".local")


def _machine_detection_mode(raw: str) -> str:
    return {
        "enable": "Enable",
        "on": "Enable",
        "true": "Enable",
        "detectmessageend": "DetectMessageEnd",
        "detect-message-end": "DetectMessageEnd",
    }.get((raw or "").strip().lower(), "")


@dataclass(frozen=True)
class TwilioConfig:
    account_sid: str
    auth_token: str
    api_key_sid: str
    api_key_secret: str
    webhook_base_url: str
    validate_signatures: bool
    ring_timeout_s: int
    max_call_seconds: int
    machine_detection: str
    calls_per_second: float

    @property
    def configured(self) -> bool:
        return bool(self.account_sid and (self.auth_token or (self.api_key_sid and self.api_key_secret)))

    @property
    def webhook_public(self) -> bool:
        return is_public_https(self.webhook_base_url)


def load_config() -> TwilioConfig:
    """Read settings from the environment on every call, so tests and restarts pick up changes."""
    return TwilioConfig(
        account_sid=(os.getenv("TWILIO_ACCOUNT_SID") or "").strip(),
        auth_token=(os.getenv("TWILIO_AUTH_TOKEN") or "").strip(),
        api_key_sid=(os.getenv("TWILIO_API_KEY_SID") or "").strip(),
        api_key_secret=(os.getenv("TWILIO_API_KEY_SECRET") or "").strip(),
        webhook_base_url=webhook_base_url(),
        validate_signatures=_env_bool("TWILIO_VALIDATE_SIGNATURES", True),
        ring_timeout_s=_env_int("TWILIO_RING_TIMEOUT_S", 30, 5, 120),
        max_call_seconds=_env_int("TWILIO_MAX_CALL_SECONDS", 900, 60, 14400),
        machine_detection=_machine_detection_mode(os.getenv("TWILIO_MACHINE_DETECTION", "")),
        calls_per_second=_env_float("TWILIO_CALLS_PER_SECOND", 1.0, 0.1, 30.0),
    )


def mask_sid(value: str) -> str:
    value = (value or "").strip()
    return f"{value[:2]}…{value[-4:]}" if len(value) > 8 else ("set" if value else "")


# ── Webhook URLs ──────────────────────────────────────────────────────────────

def twiml_url(call_id: str, cfg: Optional[TwilioConfig] = None) -> str:
    return f"{(cfg or load_config()).webhook_base_url}/telephony/twiml/{call_id}"


def status_callback_url(call_id: str, cfg: Optional[TwilioConfig] = None) -> str:
    return f"{(cfg or load_config()).webhook_base_url}/telephony/twilio/status/{call_id}"


def amd_callback_url(call_id: str, cfg: Optional[TwilioConfig] = None) -> str:
    return f"{(cfg or load_config()).webhook_base_url}/telephony/twilio/amd/{call_id}"


def inbound_voice_url(cfg: Optional[TwilioConfig] = None) -> str:
    return f"{(cfg or load_config()).webhook_base_url}/telephony/twilio/inbound"


def stream_url(call_id: str, cfg: Optional[TwilioConfig] = None) -> str:
    base = (cfg or load_config()).webhook_base_url
    if base.startswith("https://"):
        base = "wss://" + base[len("https://"):]
    elif base.startswith("http://"):
        base = "ws://" + base[len("http://"):]
    return f"{base}/telephony/stream/{call_id}"


# ── Errors ────────────────────────────────────────────────────────────────────

class TwilioError(Exception):
    """A Twilio failure with a message that is safe to show in the dashboard."""

    def __init__(self, message: str, *, code: Optional[int] = None, status: Optional[int] = None, friendly: Optional[str] = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.friendly = friendly or message

    def to_dict(self) -> dict:
        return {"code": self.code, "message": self.friendly}


class TwilioNotConfigured(TwilioError):
    pass


def _wrap_exception(exc: Exception) -> TwilioError:
    if isinstance(exc, TwilioError):
        return exc
    try:
        from twilio.base.exceptions import TwilioRestException  # type: ignore
    except ImportError:  # pragma: no cover - twilio is in requirements.txt
        TwilioRestException = None  # type: ignore
    if TwilioRestException is not None and isinstance(exc, TwilioRestException):
        code = getattr(exc, "code", None)
        message = getattr(exc, "msg", None) or str(exc)
        return TwilioError(message, code=code, status=getattr(exc, "status", None), friendly=_FRIENDLY_ERRORS.get(code, message))
    return TwilioError(
        str(exc) or type(exc).__name__,
        friendly="Could not reach Twilio. Check the server's internet connection and try again.",
    )


# ── Client ────────────────────────────────────────────────────────────────────

_client_lock = threading.Lock()
_client_cache: dict[tuple, Any] = {}


def _make_client(cfg: TwilioConfig):
    """Build the SDK client (replaced with a fake in tests)."""
    from twilio.rest import Client  # type: ignore

    if cfg.api_key_sid and cfg.api_key_secret:
        return Client(cfg.api_key_sid, cfg.api_key_secret, cfg.account_sid)
    return Client(cfg.account_sid, cfg.auth_token)


def get_client(cfg: Optional[TwilioConfig] = None):
    cfg = cfg or load_config()
    if not cfg.configured:
        raise TwilioNotConfigured(
            "Twilio credentials are not configured",
            friendly="Twilio isn't connected yet. Add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to Backend/.env and restart the backend.",
        )
    key = (cfg.account_sid, cfg.auth_token, cfg.api_key_sid, cfg.api_key_secret)
    with _client_lock:
        client = _client_cache.get(key)
        if client is None:
            client = _make_client(cfg)
            _client_cache.clear()
            _client_cache[key] = client
    return client


def reset_client_cache() -> None:
    with _client_lock:
        _client_cache.clear()
    _account_cache.clear()
    _price_cache.clear()


async def _call(fn, *args, **kwargs):
    try:
        return await asyncio.to_thread(fn, *args, **kwargs)
    except Exception as exc:
        raise _wrap_exception(exc) from exc


class _CallRateLimiter:
    """Spaces out call creation: Twilio accounts allow 1 new call per second by default."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._next_at = 0.0

    async def wait(self, calls_per_second: float) -> None:
        interval = 1.0 / max(calls_per_second, 0.01)
        with self._lock:
            now = time.monotonic()
            start = max(now, self._next_at)
            self._next_at = start + interval
        if start > now:
            await asyncio.sleep(start - now)


_call_rate = _CallRateLimiter()


# ── Account ───────────────────────────────────────────────────────────────────

_account_cache: dict[tuple, tuple[float, dict]] = {}


async def fetch_account(cfg: Optional[TwilioConfig] = None, *, max_age_s: float = 60.0) -> dict:
    """Check the credentials against Twilio. Cached briefly so status pages don't hammer the API."""
    cfg = cfg or load_config()
    if not cfg.configured:
        return {"ok": False, "error": "not_configured", "message": "Twilio credentials are not configured."}
    key = (cfg.account_sid, cfg.auth_token, cfg.api_key_sid)
    cached = _account_cache.get(key)
    if cached and time.monotonic() - cached[0] < max_age_s:
        return cached[1]
    try:
        client = get_client(cfg)
        account = await _call(lambda: client.api.v2010.accounts(cfg.account_sid).fetch())
        account_type = str(getattr(account, "type", "") or "")
        value = {
            "ok": True,
            "status": str(getattr(account, "status", "") or ""),
            "type": account_type,
            "trial": account_type.lower() == "trial",
            "friendly_name": str(getattr(account, "friendly_name", "") or ""),
        }
    except TwilioError as exc:
        value = {"ok": False, "error": str(exc.code or "request_failed"), "message": exc.friendly}
    _account_cache[key] = (time.monotonic(), value)
    return value


# ── Calls ─────────────────────────────────────────────────────────────────────

async def create_call(
    *,
    to: str,
    from_: str,
    call_id: str,
    time_limit: Optional[int] = None,
    cfg: Optional[TwilioConfig] = None,
) -> dict:
    """Start an outbound call. Twilio fetches /telephony/twiml/{call_id} when it is answered."""
    cfg = cfg or load_config()
    client = get_client(cfg)
    if not cfg.webhook_public:
        raise TwilioError(
            "WEBHOOK_BASE_URL is not public https",
            friendly="Set WEBHOOK_BASE_URL in Backend/.env to the backend's public https:// address so Twilio can reach it.",
        )
    params: dict[str, Any] = {
        "to": to,
        "from_": from_,
        "url": twiml_url(call_id, cfg),
        "method": "POST",
        "status_callback": status_callback_url(call_id, cfg),
        "status_callback_method": "POST",
        "status_callback_event": ["initiated", "ringing", "answered", "completed"],
        "timeout": cfg.ring_timeout_s,
        "time_limit": int(min(time_limit or cfg.max_call_seconds, cfg.max_call_seconds)),
    }
    if cfg.machine_detection:
        # Async detection: the agent starts talking straight away instead of after
        # several seconds of silence; a machine answer then ends the call.
        params.update({
            "machine_detection": cfg.machine_detection,
            "async_amd": "true",
            "async_amd_status_callback": amd_callback_url(call_id, cfg),
            "async_amd_status_callback_method": "POST",
        })
    await _call_rate.wait(cfg.calls_per_second)
    call = await _call(client.calls.create, **params)
    logger.info("[TWILIO] Call created call_id=%s sid=%s status=%s", call_id, call.sid, call.status)
    return {"call_sid": call.sid, "status": call.status or "queued"}


async def hangup_call(call_sid: str, cfg: Optional[TwilioConfig] = None) -> None:
    client = get_client(cfg)
    await _call(lambda: client.calls(call_sid).update(status="completed"))


def _iso(value) -> Optional[str]:
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value) if value else None


async def fetch_call(call_sid: str, cfg: Optional[TwilioConfig] = None) -> dict:
    client = get_client(cfg)
    call = await _call(lambda: client.calls(call_sid).fetch())
    try:
        duration = int(getattr(call, "duration", 0) or 0)
    except (TypeError, ValueError):
        duration = 0
    price = getattr(call, "price", None)
    return {
        "call_sid": call.sid,
        "status": call.status,
        "duration_s": duration,
        "price": str(price) if price not in (None, "") else None,
        "price_unit": getattr(call, "price_unit", None),
        "answered_by": getattr(call, "answered_by", None),
        "direction": getattr(call, "direction", None),
        "start_time": _iso(getattr(call, "start_time", None)),
        "end_time": _iso(getattr(call, "end_time", None)),
    }


# ── Phone numbers ─────────────────────────────────────────────────────────────

_price_cache: dict[tuple, tuple[float, str]] = {}


async def number_monthly_price(country: str, number_type: str, cfg: Optional[TwilioConfig] = None) -> str:
    """Best-effort monthly rental price from Twilio's pricing API, e.g. '$1.15/month'."""
    key = (country, number_type)
    cached = _price_cache.get(key)
    if cached and time.monotonic() - cached[0] < 3600:
        return cached[1]
    label = ""
    try:
        client = get_client(cfg)
        pricing = await _call(lambda: client.pricing.v1.phone_numbers.countries(country).fetch())
        unit = (getattr(pricing, "price_unit", "") or "").upper()
        symbol = {"USD": "$", "INR": "₹", "EUR": "€", "GBP": "£"}.get(unit, f"{unit} ")
        for item in getattr(pricing, "phone_number_prices", None) or []:
            if str(item.get("number_type", "")).replace(" ", "_").lower() == number_type:
                price = item.get("current_price") or item.get("base_price")
                if price:
                    label = f"{symbol}{price}/month"
                break
    except TwilioError as exc:
        logger.info("[TWILIO] Number pricing unavailable for %s/%s: %s", country, number_type, exc.friendly)
    _price_cache[key] = (time.monotonic(), label)
    return label


def _capabilities(raw) -> dict:
    caps = raw or {}
    if not isinstance(caps, dict):
        return {"voice": True}
    return {str(key).lower(): bool(value) for key, value in caps.items()}


async def search_numbers(
    country: str = "IN",
    *,
    number_type: str = "local",
    contains: Optional[str] = None,
    limit: int = 20,
    cfg: Optional[TwilioConfig] = None,
) -> list[dict]:
    country = (country or "IN").strip().upper()
    number_type = number_type if number_type in NUMBER_TYPES else "local"
    client = get_client(cfg)

    def _list():
        resource = getattr(client.available_phone_numbers(country), number_type)
        kwargs: dict[str, Any] = {"voice_enabled": True, "limit": max(1, min(limit, 50))}
        if contains:
            kwargs["contains"] = contains
        return resource.list(**kwargs)

    numbers = await _call(_list)
    price = await number_monthly_price(country, number_type, cfg) if numbers else ""
    return [
        {
            "phone": n.phone_number,
            "friendly_name": n.friendly_name,
            "locality": getattr(n, "locality", None) or "",
            "region": getattr(n, "region", None) or country,
            "iso_country": getattr(n, "iso_country", None) or country,
            "capabilities": _capabilities(getattr(n, "capabilities", None)),
            "address_requirements": getattr(n, "address_requirements", None) or "none",
            "number_type": number_type,
            "monthly_cost": price,
            "provider": "twilio",
        }
        for n in numbers
    ]


async def list_account_numbers(cfg: Optional[TwilioConfig] = None, limit: int = 200) -> list[dict]:
    """Numbers already owned by the Twilio account (e.g. bought in the Twilio Console)."""
    client = get_client(cfg)
    numbers = await _call(lambda: client.incoming_phone_numbers.list(limit=limit))
    return [
        {
            "sid": n.sid,
            "phone": n.phone_number,
            "friendly_name": n.friendly_name,
            "voice_url": getattr(n, "voice_url", None) or "",
            "capabilities": _capabilities(getattr(n, "capabilities", None)),
            "provider": "twilio",
        }
        for n in numbers
    ]


async def purchase_number(phone: str, *, friendly_name: Optional[str] = None, cfg: Optional[TwilioConfig] = None) -> dict:
    cfg = cfg or load_config()
    client = get_client(cfg)
    params: dict[str, Any] = {"phone_number": phone}
    if cfg.webhook_public:
        params.update({"voice_url": inbound_voice_url(cfg), "voice_method": "POST"})
    if friendly_name:
        params["friendly_name"] = friendly_name[:64]
    number = await _call(client.incoming_phone_numbers.create, **params)
    return {
        "phone": number.phone_number,
        "sid": number.sid,
        "status": "active",
        "voice_url": getattr(number, "voice_url", None) or "",
    }


async def connect_number_to_inbound(number_sid: str, cfg: Optional[TwilioConfig] = None) -> dict:
    """Point a Twilio number's voice webhook at this backend so inbound calls reach the agent."""
    cfg = cfg or load_config()
    if not cfg.webhook_public:
        raise TwilioError(
            "WEBHOOK_BASE_URL is not public https",
            friendly="Set WEBHOOK_BASE_URL to the backend's public https:// address before connecting inbound calls.",
        )
    client = get_client(cfg)
    number = await _call(
        lambda: client.incoming_phone_numbers(number_sid).update(voice_url=inbound_voice_url(cfg), voice_method="POST")
    )
    return {"sid": number.sid, "voice_url": getattr(number, "voice_url", None) or ""}


# ── Webhook security ──────────────────────────────────────────────────────────

_warned_no_auth_token = False


def validate_webhook(path_and_query: str, params: dict, signature: Optional[str], cfg: Optional[TwilioConfig] = None) -> bool:
    """Verify X-Twilio-Signature so nobody can fake call events or steal a call's audio stream.

    Twilio signs the exact URL it requested, which is built from WEBHOOK_BASE_URL.
    """
    global _warned_no_auth_token
    cfg = cfg or load_config()
    if not cfg.validate_signatures or not cfg.configured:
        return True
    if not cfg.auth_token:
        if not _warned_no_auth_token:
            logger.warning("[TWILIO] Webhook signatures not verified: set TWILIO_AUTH_TOKEN to enable verification")
            _warned_no_auth_token = True
        return True
    if not signature:
        return False
    from twilio.request_validator import RequestValidator  # type: ignore

    return RequestValidator(cfg.auth_token).validate(f"{cfg.webhook_base_url}{path_and_query}", params, signature)


# ── Status helpers ────────────────────────────────────────────────────────────

def outcome_for(status: str, answered_by: Optional[str] = None) -> str:
    if answered_by in MACHINE_ANSWERS:
        return "voicemail"
    return {
        "completed": "completed",
        "busy": "busy",
        "no-answer": "no_answer",
        "failed": "failed",
        "canceled": "canceled",
    }.get(status or "", status or "unknown")


def status_label(status: str, answered_by: Optional[str] = None) -> str:
    if answered_by in MACHINE_ANSWERS:
        return STATUS_LABELS["voicemail"]
    return STATUS_LABELS.get(status or "", (status or "Unknown").replace("-", " ").title())
