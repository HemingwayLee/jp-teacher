"""JLPT vocabulary (N5 to N1) found in Japanese text, for the OCR tab's word chips.

The word list is `jlpt_vocab.json`: [expression, reading, meaning, level] rows built from
https://github.com/elzup/jlpt-word-list (MIT), which comes from Jonathan Waller's JLPT lists (tanos.co.uk,
CC BY). There is no official JLPT list, so levels are a guide. A word listed at several levels keeps the
easiest one.

Text is split with MeCab (the furigana tagger). Each word is looked up as written, then in its dictionary
form (食べ -> 食べる), and runs of 2-4 words are tried first so compounds such as 天気予報 or 電話番号 match
when the list has them.
"""

import json
import re
from functools import lru_cache
from pathlib import Path

from furigana import _hiragana, _tagger_instance

LIST_PATH = Path(__file__).with_name("jlpt_vocab.json")
LEVEL_ORDER = {"N5": 5, "N4": 4, "N3": 3, "N2": 2, "N1": 1}
SKIP_POS = {"助詞", "助動詞", "補助記号", "記号", "空白", "接頭辞", "接尾辞"}
# Words too basic or too grammatical to be worth a chip.
STOP = {
    "する", "ある", "いる", "なる", "ない", "いう", "言う", "こと", "もの", "とき", "ところ", "よう", "ため",
    "これ", "それ", "あれ", "どれ", "この", "その", "あの", "どの", "ここ", "そこ", "あそこ", "どこ",
    "です", "ます", "はい", "いいえ", "ああ", "そう", "こう", "まで", "など", "ほう", "方", "の", "ん", "お",
}
MAX_RUN = 4

_words: dict[str, list[dict]] = {}


def load() -> None:
    _words.clear()
    for expression, reading, meaning, level in json.loads(LIST_PATH.read_text(encoding="utf-8")):
        entry = {"word": expression, "reading": reading, "meaning": meaning, "level": level}
        _words.setdefault(expression, []).append(entry)


def _lookup(text: str, reading: str | None) -> dict | None:
    """The entry for a written form, preferring the one whose reading matches MeCab's."""
    if not text or text in STOP:
        return None
    entries = _words.get(text)
    if not entries:
        return None
    if reading:
        for entry in entries:
            if entry["reading"] == reading:
                return entry
    return max(entries, key=lambda e: LEVEL_ORDER[e["level"]])


def _content(token) -> bool:
    f = token.feature
    return f.pos1 not in SKIP_POS and f.pos2 != "数詞" and bool(token.surface.strip())


@lru_cache(maxsize=2048)
def _find(text: str) -> tuple:
    tokens = list(_tagger_instance()(text))
    found: list[dict] = []
    seen: set[str] = set()
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if not _content(token):
            i += 1
            continue
        match, used = None, 1
        # Compounds first: the longest run of content words whose joined surface is in the list.
        for size in range(min(MAX_RUN, len(tokens) - i), 1, -1):
            run = tokens[i : i + size]
            if all(_content(t) for t in run):
                reading = _hiragana("".join(t.feature.kana or "" for t in run))
                match = _lookup("".join(t.surface for t in run), reading)
                if match:
                    used = size
                    break
        if match is None:
            f = token.feature
            match = (
                _lookup(token.surface, _hiragana(f.kana or ""))
                or _lookup(f.orthBase, _hiragana(f.kanaBase or ""))
                or _lookup((f.lemma or "").split("-")[0], _hiragana(f.kanaBase or ""))
            )
        if match and match["word"] not in seen:
            seen.add(match["word"])
            surface = "".join(t.surface for t in tokens[i : i + used])
            found.append({**match, "surface": surface, "romaji": romaji(match["reading"])})
        i += used
    return tuple(found)


def find(text: str) -> list[dict]:
    """JLPT words in one line of text, in reading order: {word, reading, romaji, meaning, level, surface}."""
    if not _words:
        load()
    return [dict(w) for w in _find(text)]


# --- Hepburn romaji for the reading, as the Vocabulary tab shows it: てんき (tenki) ---

_DIGRAPHS = {
    "きゃ": "kya", "きゅ": "kyu", "きょ": "kyo", "しゃ": "sha", "しゅ": "shu", "しょ": "sho", "ちゃ": "cha",
    "ちゅ": "chu", "ちょ": "cho", "にゃ": "nya", "にゅ": "nyu", "にょ": "nyo", "ひゃ": "hya", "ひゅ": "hyu",
    "ひょ": "hyo", "みゃ": "mya", "みゅ": "myu", "みょ": "myo", "りゃ": "rya", "りゅ": "ryu", "りょ": "ryo",
    "ぎゃ": "gya", "ぎゅ": "gyu", "ぎょ": "gyo", "じゃ": "ja", "じゅ": "ju", "じょ": "jo", "びゃ": "bya",
    "びゅ": "byu", "びょ": "byo", "ぴゃ": "pya", "ぴゅ": "pyu", "ぴょ": "pyo", "ぢゃ": "ja", "ぢゅ": "ju",
    "ぢょ": "jo", "てぃ": "ti", "でぃ": "di", "ふぁ": "fa", "ふぃ": "fi", "ふぇ": "fe", "ふぉ": "fo",
    "うぃ": "wi", "うぇ": "we", "うぉ": "wo", "しぇ": "she", "じぇ": "je", "ちぇ": "che", "ゔぁ": "va",
}
_KANA = dict(
    zip(
        "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん"
        "がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉゔ",
        "a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo "
        "ya yu yo ra ri ru re ro wa o n ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe "
        "po a i u e o vu".split(),
    )
)


def romaji(reading: str) -> str:
    kana = _hiragana(reading)
    out: list[str] = []
    i = 0
    double = False
    while i < len(kana):
        pair = kana[i : i + 2]
        if pair in _DIGRAPHS:
            syllable, i = _DIGRAPHS[pair], i + 2
        elif kana[i] == "っ":
            double, i = True, i + 1
            continue
        elif kana[i] == "ー":
            if out and out[-1]:
                out.append(out[-1][-1])
            i += 1
            continue
        else:
            syllable, i = _KANA.get(kana[i], kana[i]), i + 1
        if double:
            syllable = ("t" if syllable.startswith("ch") else syllable[0]) + syllable
            double = False
        if out and out[-1].endswith("n") and out[-1] == "n" and syllable[0] in "aiueoy":
            out[-1] = "n'"
        out.append(syllable)
    return re.sub(r"\s+", "", "".join(out))
