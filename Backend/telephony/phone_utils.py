"""Phone-number helpers for live telephony.

Twilio only dials E.164 numbers (+<country code><national number>). Lead sheets
usually contain local formats ("98765 43210", "098765-43210", "91 98765 43210"),
so every lead is normalised against a default country before it is dialled.
"""

from __future__ import annotations

import os
import re
from typing import Optional

# Calling code and expected national-number lengths per supported default country.
# The length check stops "9123456789" (an Indian mobile that happens to start with
# 91) from being read as "+91 23456789".
_COUNTRIES: dict[str, tuple[str, tuple[int, ...]]] = {
    "IN": ("91", (10,)),
    "US": ("1", (10,)),
    "CA": ("1", (10,)),
    "GB": ("44", (10,)),
    "AU": ("61", (9,)),
    "AE": ("971", (9,)),
    "SG": ("65", (8,)),
    "SA": ("966", (9,)),
}

_E164 = re.compile(r"^\+[1-9]\d{7,14}$")
_EXTENSION = re.compile(r"\s*(?:ext\.?|x|#)\s*\d+\s*$", re.IGNORECASE)


def default_country() -> str:
    country = (os.getenv("DEFAULT_COUNTRY_CODE") or "IN").strip().upper()
    return country if country in _COUNTRIES else "IN"


def is_e164(value: str) -> bool:
    return bool(_E164.match(str(value or "").strip()))


def normalize_e164(raw: str, country: Optional[str] = None) -> Optional[str]:
    """Return the number in E.164 form, or None when it cannot be a dialable number."""
    text = _EXTENSION.sub("", str(raw or "").strip())
    if not text:
        return None
    digits = re.sub(r"\D", "", text)
    if not digits:
        return None

    if text.startswith("+"):
        candidate = digits
    elif digits.startswith("00"):
        candidate = digits[2:]
    else:
        calling_code, national_lengths = _COUNTRIES.get((country or default_country()).upper(), _COUNTRIES["IN"])
        national = digits[1:] if digits.startswith("0") else digits
        if (
            digits.startswith(calling_code)
            and len(digits) - len(calling_code) in national_lengths
        ):
            candidate = digits
        elif len(national) in national_lengths:
            candidate = calling_code + national
        else:
            return None

    number = f"+{candidate}"
    return number if is_e164(number) else None


def mask_phone(value: str) -> str:
    """Show only the last four digits, e.g. for logs and shared dashboards."""
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) <= 4:
        return "****"
    return f"****{digits[-4:]}"
