"""Furigana: readings for the kanji in a text, from MeCab (fugashi) with the UniDic Lite dictionary.

Text is split into segments: [text, reading] for a run of kanji, [text, None] for everything else. As on the
JLPT site, a reading covers only the kanji, never the kana after it: 読み上げ -> 読(よ) み 上(あ) げ.
"""

import re
from functools import lru_cache

import fugashi

KANJI = r"\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆ヶ"
HAS_KANJI = re.compile(f"[{KANJI}]")
KANJI_RUN = re.compile(f"([{KANJI}]+)")

# UniDic prefers formal readings for a few very common words; learners expect the everyday ones.
READING_OVERRIDES = {
    "日本": "にほん",
    "日本語": "にほんご",
    "日本人": "にほんじん",
    "私": "わたし",
    "何": "なに",
}

_tagger: fugashi.Tagger | None = None


def _tagger_instance() -> fugashi.Tagger:
    global _tagger
    if _tagger is None:
        _tagger = fugashi.Tagger()  # loads the dictionary once, on first use
    return _tagger


def _hiragana(text: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


def _align(surface: str, reading: str) -> list[list]:
    """Put the reading over the kanji only: 食べ/たべ -> [食, た], [べ, None]."""
    parts = [p for p in KANJI_RUN.split(surface) if p]
    if len(parts) == 1:
        return [[surface, reading]]
    # Kana between the kanji must appear in the reading too: build ^(.+?)べ$ etc. and match.
    pattern = "".join("(.+?)" if HAS_KANJI.match(p) else re.escape(_hiragana(p)) for p in parts)
    match = re.fullmatch(pattern, reading)
    if match is None:
        return [[surface, reading]]
    groups = iter(match.groups())
    return [[p, next(groups)] if HAS_KANJI.match(p) else [p, None] for p in parts]


@lru_cache(maxsize=4096)
def _segments(text: str) -> tuple:
    segments: list[list] = []

    def add(part: str, reading: str | None) -> None:
        if not part:
            return
        if reading is None and segments and segments[-1][1] is None:
            segments[-1][0] += part  # merge plain text
        else:
            segments.append([part, reading])

    pos = 0
    for word in _tagger_instance()(text):
        surface = word.surface
        start = text.find(surface, pos)
        if start == -1:  # shouldn't happen; keep the rest as plain text
            break
        add(text[pos:start], None)  # whitespace MeCab skipped
        pos = start + len(surface)
        if not HAS_KANJI.search(surface):
            add(surface, None)
            continue
        kana = READING_OVERRIDES.get(surface)
        if kana is None:
            raw = getattr(word.feature, "kana", None)
            kana = _hiragana(raw) if raw and raw != "*" else None
        if not kana:
            add(surface, None)  # unknown word: no reading rather than a wrong one
            continue
        for part, reading in _align(surface, kana):
            add(part, reading)
    add(text[pos:], None)
    return tuple(tuple(s) for s in segments)


def furigana(text: str) -> list[list]:
    if not HAS_KANJI.search(text):
        return [[text, None]] if text else []
    return [list(s) for s in _segments(text)]


SYMBOL = re.compile(r"[\s\W_]+")  # punctuation, symbols and spaces: not spoken


def _token_reading(word) -> str:
    surface = word.surface
    if SYMBOL.fullmatch(surface):
        return ""
    if not HAS_KANJI.search(surface):
        return _hiragana(surface).lower()  # kana, letters, digits read as themselves
    kana = READING_OVERRIDES.get(surface)
    if kana is None:
        raw = getattr(word.feature, "kana", None)
        kana = _hiragana(raw) if raw and raw != "*" else surface
    return kana


@lru_cache(maxsize=1024)
def _tokens(text: str) -> tuple:
    out: list[tuple[str, str]] = []
    pos = 0
    for word in _tagger_instance()(text):
        start = text.find(word.surface, pos)
        if start == -1:
            break
        if start > pos:
            out.append((text[pos:start], ""))  # whitespace MeCab skipped
        pos = start + len(word.surface)
        out.append((word.surface, _token_reading(word)))
    if pos < len(text):
        out.append((text[pos:], ""))
    return tuple(out)


def tokens(text: str) -> list[list[str]]:
    """The text as words with their reading in hiragana: [[surface, reading], ...].

    Punctuation and spaces get an empty reading. Used to compare what a learner said with a sentence by sound,
    so a homophone in a different script (橋 / はし) still counts as right.
    """
    return [list(t) for t in _tokens(text)] if text else []
