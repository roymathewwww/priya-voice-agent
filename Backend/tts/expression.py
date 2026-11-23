"""Delivery cues the LLM writes into a reply so the voice sounds like a person, not a reader.

A reply can carry light inline cues, e.g. "[excited] Oh, that's wonderful! [laughs]":
an emotion in square brackets sets the feeling from that point on (it carries over to the
following sentences until another one is given), and [laughs] marks a light laugh. The
cues are removed from everything the caller sees or the history keeps; the voice engine
gets the emotion as its per-sentence setting and the laugh as Cartesia's [laughter] tag.
"""

from __future__ import annotations

import os
import re
from typing import Callable

# The subset of Cartesia's emotions that suits a warm property advisor.
EMOTIONS = frozenset({
    "happy", "excited", "enthusiastic", "curious", "content", "calm", "sympathetic",
    "apologetic", "grateful", "confident", "surprised", "contemplative",
})
LAUGH_TAG = "[laughter]"
_LAUGHS = frozenset({"laughs", "laugh", "laughter", "laughing", "chuckles", "chuckle"})
# A short silent beat, like a person thinking or letting a point land. Kept as this token
# through text formatting, then turned into Cartesia's <break/> tag at the last step.
PAUSE_TAG = "[pause]"
_PAUSES = frozenset({"pause", "pauses", "beat", "break"})
PAUSE_MS = int(os.getenv("TTS_PAUSE_MS", "500"))
# Automatic human pacing on top of the LLM's own [pause] cues (Cartesia only): a beat after a
# thinking word that opens a sentence ("Hmm, ... for that budget"), and a breath between
# sentences, which are synthesized one by one and would otherwise run straight together.
NATURAL_PAUSES = os.getenv("TTS_NATURAL_PAUSES", "true").strip().lower() in {"1", "true", "yes", "on"}
FILLER_PAUSE_MS = int(os.getenv("TTS_FILLER_PAUSE_MS", "300"))
SENTENCE_GAP_MS = int(os.getenv("TTS_SENTENCE_GAP_MS", "180"))
_THINKING_OPENER = re.compile(
    r"^(\s*(?:\[laughter\]\s*)?(?:hmm+|hm+|umm*|uh+|well|so|achha|acha|honestly|actually|you know|i mean)\s*,)"
    r"(?!\s*\[pause\])",
    re.IGNORECASE,
)
_CUE_RE = re.compile(r"\[\s*([A-Za-z]+)\s*\]")


def _tidy(text: str) -> str:
    text = re.sub(r"\s+([,.!?;:])", r"\1", text)
    return re.sub(r"\s{2,}", " ", text).strip()


def has_cues(text: str | None) -> bool:
    return bool(text) and _CUE_RE.search(text) is not None


def strip_cues(text: str) -> str:
    """The reply as said, with no cues: for the transcript, history and analysis."""
    if not has_cues(text):
        return text
    return _tidy(_CUE_RE.sub(" ", text))


def take_emotion(text: str) -> tuple[str | None, str]:
    """For one sentence on its way to the voice engine: the emotion it should be spoken
    with (its first emotion cue), and its text with emotion cues removed and any laugh as
    Cartesia's tag. Unrecognized cues are dropped so they're never read aloud."""
    if not has_cues(text):
        return None, text
    emotion: str | None = None

    def _replace(match: re.Match) -> str:
        nonlocal emotion
        word = match.group(1).lower()
        if word in _LAUGHS:
            return f" {LAUGH_TAG} "
        if word in _PAUSES:
            return f" {PAUSE_TAG} "
        if word in EMOTIONS and emotion is None:
            emotion = word
        return " "

    spoken = _tidy(_CUE_RE.sub(_replace, text))  # sets `emotion`, so it must run first
    return emotion, spoken


_SYMPATHY = ("sorry for your loss", "sorry to hear", "i understand", "i hear you", "totally get", "completely get",
             "completely understand", "no pressure", "no rush", "take your time", "no worries")
_APOLOGY = ("sorry about that", "apologies", "my mistake", "my bad")
_POSITIVE = re.compile(
    r"\b(great|wonderful|lovely|fantastic|amazing|perfect|beautiful|brilliant|excellent|awesome|exciting|congratulations)\b"
)


def infer_emotion(sentence: str) -> str | None:
    """A safety net for replies that came back with no cues (backup models sometimes skip
    them): the feeling of a sentence whose words leave no doubt. Anything less clear-cut is
    left to the voice engine, which reads the feeling from the words."""
    s = sentence.lower()
    if any(p in s for p in _SYMPATHY):
        return "sympathetic"
    if any(p in s for p in _APOLOGY) or s.startswith("sorry"):
        return "apologetic"
    if "thank you" in s or "thanks" in s:
        return "grateful"
    if s.rstrip().endswith("!") and _POSITIVE.search(s):
        return "excited"
    return None


def without_laughter(text: str) -> str:
    """For voice engines other than Cartesia: drop the laugh and pause tags rather than have
    them read out (a pause becomes a comma, which most engines pause on briefly)."""
    if not text or (LAUGH_TAG not in text and PAUSE_TAG not in text):
        return text
    text = text.replace(LAUGH_TAG, " ").replace(PAUSE_TAG, ", ")
    text = re.sub(r"([,.!?;:])\s*,", r"\1", text)  # "Hmm, [pause]" -> "Hmm," not "Hmm,,"
    return _tidy(text).lstrip(", ")


def _break(ms: int) -> str:
    return f'<break time="{ms}ms"/>'


def to_cartesia_markup(text: str) -> str:
    """The very last step before a sentence goes to Cartesia: pause cues become break tags,
    plus the automatic pacing above when TTS_NATURAL_PAUSES is on."""
    if not text or not text.strip():
        return text
    if NATURAL_PAUSES and FILLER_PAUSE_MS > 0:
        text = _THINKING_OPENER.sub(lambda m: f"{m.group(1)} {_break(FILLER_PAUSE_MS)}", text, count=1)
    text = text.replace(PAUSE_TAG, _break(PAUSE_MS)).strip()
    if NATURAL_PAUSES and SENTENCE_GAP_MS > 0 and not text.endswith("/>"):
        text = f"{text} {_break(SENTENCE_GAP_MS)}"
    return text


def sentence_pairs(expressive: str, split: Callable[[str], list[str]]) -> list[tuple[str, str]] | None:
    """Pair each sentence of the reply as said, split with `split` exactly as the voice
    pipeline splits the plain reply, with its version for the voice engine, which leads
    with the emotion in effect for it (carried over when the sentence sets none).

    Returns None when the two versions can't be lined up sentence for sentence."""
    clean_sentences = split(strip_cues(expressive))
    pieces = [p.strip() for p in re.split(r"(?<=[.!?])\s+", expressive.strip()) if p.strip()]
    # A cue standing alone between sentences ("Great! [laughs] So...") belongs to the one before.
    joined: list[str] = []
    for piece in pieces:
        if joined and not strip_cues(piece):
            joined[-1] = f"{joined[-1]} {piece}"
        else:
            joined.append(piece)
    # The same short-sentence merging as the plain split, judged on the words actually said.
    merged: list[str] = []
    i = 0
    while i < len(joined):
        if len(strip_cues(joined[i]).split()) <= 2 and i + 1 < len(joined):
            merged.append(f"{joined[i]} {joined[i + 1]}")
            i += 2
        else:
            merged.append(joined[i])
            i += 1
    if [strip_cues(m) for m in merged] != clean_sentences:
        return None

    pairs: list[tuple[str, str]] = []
    current: str | None = None
    for clean, spoken in zip(clean_sentences, merged):
        emotion, _ = take_emotion(spoken)
        if emotion:
            current = emotion
        elif current:
            spoken = f"[{current}] {spoken}"
        pairs.append((clean, spoken))
    return pairs


# How each emotion is delivered by voice engines that have no emotion control of their own
# (Edge, Sarvam): a sentence's speed, pitch and loudness move the way a person's voice does.
# rate/volume are percentage changes, pitch is in Hz, pace/temperature apply to Sarvam.
_PROSODY = {
    "excited":       {"rate": 9,  "pitch": 7,  "volume": 8,  "pace": 0.08,  "temperature": 0.95},
    "enthusiastic":  {"rate": 8,  "pitch": 6,  "volume": 8,  "pace": 0.07,  "temperature": 0.95},
    "happy":         {"rate": 5,  "pitch": 5,  "volume": 5,  "pace": 0.05,  "temperature": 0.9},
    "surprised":     {"rate": 6,  "pitch": 9,  "volume": 6,  "pace": 0.05,  "temperature": 0.95},
    "curious":       {"rate": 3,  "pitch": 4,  "volume": 0,  "pace": 0.02,  "temperature": 0.85},
    "confident":     {"rate": 2,  "pitch": -1, "volume": 6,  "pace": 0.0,   "temperature": 0.75},
    "grateful":      {"rate": -1, "pitch": 3,  "volume": 2,  "pace": -0.02, "temperature": 0.85},
    "content":       {"rate": 0,  "pitch": 2,  "volume": 0,  "pace": 0.0,   "temperature": 0.8},
    "calm":          {"rate": -5, "pitch": -2, "volume": -3, "pace": -0.06, "temperature": 0.7},
    "contemplative": {"rate": -6, "pitch": -2, "volume": -3, "pace": -0.07, "temperature": 0.75},
    "sympathetic":   {"rate": -7, "pitch": -3, "volume": -4, "pace": -0.08, "temperature": 0.8},
    "apologetic":    {"rate": -6, "pitch": -4, "volume": -5, "pace": -0.07, "temperature": 0.8},
}


def prosody_for(emotion: str | None) -> dict:
    """Speed/pitch/loudness changes for one sentence's emotion; {} when there's none."""
    return dict(_PROSODY.get((emotion or "").strip().lower(), {}))
