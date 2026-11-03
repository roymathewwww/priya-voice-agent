"""Bank of common caller questions with several alternate answers each.

The intent classifier tags a caller's question with an FAQ id; the open-domain
handler then delivers one of that question's answers, preferring one the agent
hasn't already used earlier in the call, so repeated questions get fresh replies.
Answers live in faq_bank.json so they can be edited without touching code.
"""

from __future__ import annotations

import json
import logging
import random
import re
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_BANK_PATH = Path(__file__).resolve().parent / "faq_bank.json"


def _load() -> dict[str, dict[str, Any]]:
    try:
        data = json.loads(_BANK_PATH.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.error("Failed to load FAQ bank from %s: %s", _BANK_PATH, exc)
        return {}
    bank = {}
    for entry in data.get("questions", []):
        if entry.get("id") and entry.get("answers"):
            bank[entry["id"]] = entry
    return bank


FAQ_BANK: dict[str, dict[str, Any]] = _load()


def get_faq(faq_id: str | None) -> dict[str, Any] | None:
    return FAQ_BANK.get(faq_id) if faq_id else None


def catalog_text() -> str:
    """The FAQ ids as one line for classifier prompts. Ids only: they're descriptive enough, and
    full descriptions cost ~1000 tokens per turn against a tight tokens-per-minute rate limit."""
    return ", ".join(FAQ_BANK)


def _opening_words(text: str, n: int = 5) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", text.lower()).split()[:n])


def choose_answer(entry: dict[str, Any], previous_agent_lines: list[str], agent_name: str, company: str) -> str:
    """Pick an answer whose opening hasn't already been said in this call."""
    answers = [
        a.replace("{agent_name}", agent_name).replace("{company}", company)
        for a in entry.get("answers", [])
    ]
    said = " || ".join(_opening_words(line, 50) for line in previous_agent_lines)
    fresh = [a for a in answers if _opening_words(a) not in said]
    return random.choice(fresh or answers)
