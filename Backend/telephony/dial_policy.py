"""Dialing policy for live campaigns: calling hours and per-campaign dial settings.

Calling hours default to 09:00-21:00 India time because TRAI only permits
commercial calls in that window. Change them with CALLING_WINDOW / CALLING_TIMEZONE,
or set CALLING_WINDOW_ENFORCED=false for markets without such rules.
"""

from __future__ import annotations

import os
import re
from dataclasses import asdict, dataclass
from datetime import datetime, time, timedelta, timezone, tzinfo
from typing import Optional

# Used when the OS has no tz database (Windows without the tzdata package).
_FIXED_OFFSETS = {
    "asia/kolkata": 330,
    "asia/calcutta": 330,
    "utc": 0,
    "etc/utc": 0,
    "asia/dubai": 240,
    "asia/singapore": 480,
}


def _resolve_timezone(name: str) -> tzinfo:
    name = (name or "Asia/Kolkata").strip()
    match = re.fullmatch(r"(?:UTC|GMT)?([+-])(\d{1,2}):?(\d{2})?", name, re.IGNORECASE)
    if match:
        sign = -1 if match.group(1) == "-" else 1
        minutes = int(match.group(2)) * 60 + int(match.group(3) or 0)
        return timezone(sign * timedelta(minutes=minutes), name)
    try:
        from zoneinfo import ZoneInfo

        return ZoneInfo(name)
    except Exception:
        offset = _FIXED_OFFSETS.get(name.lower(), 330)
        return timezone(timedelta(minutes=offset), name)


def _parse_clock(value: str, fallback: time) -> time:
    try:
        hours, minutes = str(value).strip().split(":", 1)
        return time(int(hours), int(minutes))
    except (ValueError, TypeError):
        return fallback


@dataclass(frozen=True)
class CallingWindow:
    enforced: bool
    start: time
    end: time
    timezone_name: str

    @property
    def tz(self) -> tzinfo:
        return _resolve_timezone(self.timezone_name)

    def _local(self, now: Optional[datetime]) -> datetime:
        if now is None:
            return datetime.now(self.tz)
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        return now.astimezone(self.tz)

    def is_open(self, now: Optional[datetime] = None) -> bool:
        if not self.enforced:
            return True
        current = self._local(now).time()
        if self.start <= self.end:
            return self.start <= current < self.end
        return current >= self.start or current < self.end  # window crosses midnight

    def seconds_until_open(self, now: Optional[datetime] = None) -> int:
        if self.is_open(now):
            return 0
        local = self._local(now)
        opens = local.replace(hour=self.start.hour, minute=self.start.minute, second=0, microsecond=0)
        if opens <= local:
            opens += timedelta(days=1)
        return max(1, int((opens - local).total_seconds()))

    def describe(self, now: Optional[datetime] = None) -> dict:
        return {
            "enforced": self.enforced,
            "start": self.start.strftime("%H:%M"),
            "end": self.end.strftime("%H:%M"),
            "timezone": self.timezone_name,
            "open_now": self.is_open(now),
            "seconds_until_open": self.seconds_until_open(now),
        }


def load_calling_window() -> CallingWindow:
    raw_window = os.getenv("CALLING_WINDOW", "09:00-21:00")
    start_raw, _, end_raw = raw_window.partition("-")
    enforced_raw = (os.getenv("CALLING_WINDOW_ENFORCED") or "true").strip().lower()
    return CallingWindow(
        enforced=enforced_raw not in {"0", "false", "no", "off"},
        start=_parse_clock(start_raw, time(9, 0)),
        end=_parse_clock(end_raw, time(21, 0)),
        timezone_name=(os.getenv("CALLING_TIMEZONE") or "Asia/Kolkata").strip(),
    )


def _bounded_int(value, default: int, minimum: int, maximum: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        number = default
    return max(minimum, min(maximum, number))


@dataclass
class DialSettings:
    max_concurrent_calls: int
    retries: int
    retry_delay_s: int
    caller_number_id: Optional[str] = None

    @classmethod
    def from_dict(cls, data: Optional[dict] = None) -> "DialSettings":
        data = data or {}
        default_concurrency = _bounded_int(os.getenv("CAMPAIGN_MAX_CONCURRENT_CALLS"), 2, 1, 10)
        default_retries = _bounded_int(os.getenv("CAMPAIGN_CALL_RETRIES"), 0, 0, 3)
        default_delay = _bounded_int(os.getenv("CAMPAIGN_RETRY_DELAY_S"), 120, 10, 3600)
        return cls(
            max_concurrent_calls=_bounded_int(data.get("maxConcurrentCalls"), default_concurrency, 1, 10),
            retries=_bounded_int(data.get("retries"), default_retries, 0, 3),
            retry_delay_s=_bounded_int(data.get("retryDelaySeconds"), default_delay, 10, 3600),
            caller_number_id=(data.get("callerNumberId") or None),
        )

    def to_dict(self) -> dict:
        raw = asdict(self)
        return {
            "maxConcurrentCalls": raw["max_concurrent_calls"],
            "retries": raw["retries"],
            "retryDelaySeconds": raw["retry_delay_s"],
            "callerNumberId": raw["caller_number_id"],
        }
