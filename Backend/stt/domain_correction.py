"""Correct leftover mishearings of our own names in STT transcripts.

Indian-accented speech often reaches the recognizer as a similar-sounding
English word ("Madurai" -> "Motorei", "mother"). This fixes such tokens when
they sound like one of the cities we serve and appear where a place name would.
It deliberately does nothing when unsure: real places (Mathura, Meerut...) and
common English words that sound alike ("metro", "meter") are never touched.
"""

from __future__ import annotations

import re
from difflib import SequenceMatcher

from .domain_vocab import OTHER_PLACES, PHRASE_FIXES, SERVED_CITIES

_LOCATION_PREPOSITIONS = {"in", "at", "near", "around", "from", "to"}
_NEVER_CORRECT = {
    "metro", "meter", "meters", "metre", "metres", "matter", "motor", "mutter", "mature", "mitre",
    "jumper", "paper", "diaper",
}
_KNOWN_PLACES = {p.lower() for p in (*SERVED_CITIES, *OTHER_PLACES)}
_DIGRAPHS = (("ph", "f"), ("dh", "d"), ("th", "t"), ("bh", "b"), ("kh", "k"), ("gh", "g"),
             ("sh", "s"), ("ch", "c"), ("ck", "k"), ("wh", "w"))
# Sounds Indian English speakers and recognizers commonly swap.
_MERGE = str.maketrans("dbzqvc", "tpskwk")


def _plain(word: str) -> str:
    w = re.sub(r"[^a-z]", "", word.lower())
    for a, b in _DIGRAPHS:
        w = w.replace(a, b)
    return w


def phonetic_key(word: str) -> str:
    """Consonant skeleton: first letter, then consonants with vowels/h/y dropped and
    commonly-confused sounds merged."""
    w = _plain(word)
    if not w:
        return ""
    key = (w[0] + re.sub(r"[aeiouyh]", "", w[1:])).translate(_MERGE)
    return re.sub(r"(.)\1+", r"\1", key)


def _merged(word: str) -> str:
    return _plain(word).translate(_MERGE)


_CANDIDATES = [(p, phonetic_key(p), _merged(p), p in SERVED_CITIES) for p in (*SERVED_CITIES, *OTHER_PLACES)]
# A near-tie between a city we serve and one we don't goes to ours; a clear win for the other doesn't.
_SERVED_BIAS = 0.05


def _best_city(token: str) -> str | None:
    key = phonetic_key(token)
    if len(key) < 3:
        return None
    merged = _merged(token)
    served, other = [], []
    for name, k, m, is_served in _CANDIDATES:
        if k == key:
            (served if is_served else other).append((SequenceMatcher(None, merged, m).ratio(), name))
    if not served:
        return None
    best_ratio, best_name = max(served)
    best_other = max(other)[0] if other else 0.0
    if best_ratio < 0.4 or best_ratio + _SERVED_BIAS < best_other:
        return None
    return best_name


def correct_transcript(text: str) -> str:
    if not text:
        return text
    for wrong, right in PHRASE_FIXES.items():
        text = re.sub(re.escape(wrong), right, text, flags=re.IGNORECASE)

    tokens = re.split(r"(\W+)", text)
    words_seen = 0
    prev_word = ""
    for i, tok in enumerate(tokens):
        if not tok or not tok[0].isalpha():
            continue
        lower = tok.lower()
        place_like = (tok[0].isupper() and words_seen > 0) or prev_word in _LOCATION_PREPOSITIONS
        if place_like and lower not in _KNOWN_PLACES and lower not in _NEVER_CORRECT:
            fixed = _best_city(tok)
            if fixed:
                tokens[i] = fixed
        prev_word = lower
        words_seen += 1
    return "".join(tokens)
