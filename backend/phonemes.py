"""Phonemes for Japanese text, for the Kokoro voice that runs in the browser (frontend/src/kokoro.js).

kokoro-js only knows English pronunciation. This uses the converter the Kokoro authors use for Japanese
(misaki's "cutlet"), on the same MeCab dictionary as the furigana, plus readings learners expect.
"""

import re
import sys
import types
import unicodedata
from functools import lru_cache

# misaki imports mojimoji (full/half-width conversion), which has no Linux ARM wheel. The text is already
# NFKC-normalized at that point, which does the same conversion, so a stand-in that changes nothing is enough.
if "mojimoji" not in sys.modules:
    _mojimoji = types.ModuleType("mojimoji")
    _mojimoji.zen_to_han = _mojimoji.han_to_zen = lambda text, **_: text
    sys.modules["mojimoji"] = _mojimoji

from misaki.cutlet import Cutlet

from furigana import READING_OVERRIDES

LETTERS = dict(zip(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "エー ビー シー ディー イー エフ ジー エイチ アイ ジェー ケー エル エム エヌ オー ピー キュー アール エス ティー "
    "ユー ブイ ダブリュー エックス ワイ ゼット".split(),
))
ACRONYM = re.compile(r"(?<![A-Za-z])(?:[A-Z]{2,}|[A-Z](?=\d))(?![a-z])")

# Numbers whose reading changes before a counter: by last digit, or for the whole number only.
LAST_DIGIT = {
    "年": {"4": "よねん"},
    "月": {"4": "しがつ", "7": "しちがつ", "9": "くがつ"},
    "時": {"4": "よじ", "7": "しちじ", "9": "くじ"},
    "人": {"4": "よにん"},
    "日": {"4": "よっか"},
    "分": {"1": "いっぷん", "2": "にふん", "3": "さんぷん", "4": "よんぷん", "5": "ごふん", "6": "ろっぷん",
          "7": "ななふん", "8": "はっぷん", "9": "きゅうふん"},
}
WHOLE_NUMBER = {
    "1人": "ひとり", "2人": "ふたり",
    "2日": "ふつか", "3日": "みっか", "5日": "いつか", "6日": "むいか", "7日": "なのか", "8日": "ようか",
    "9日": "ここのか", "10日": "とおか", "20日": "はつか",
    "10分": "じゅっぷん", "20分": "にじゅっぷん", "30分": "さんじゅっぷん", "40分": "よんじゅっぷん",
    "50分": "ごじゅっぷん",
}
# In katakana MeCab keeps them as one word; in hiragana it may split them.
KATAKANA = {code: code + 0x60 for code in range(ord("ぁ"), ord("ゖ") + 1)}
COUNTED = re.compile(r"(?<![\d.])(\d+)([年月時人日分])")


def _counted(match: re.Match) -> str:
    number, counter = match.groups()
    whole = WHOLE_NUMBER.get(number + counter)
    if whole:
        return whole.translate(KATAKANA)
    ending = LAST_DIGIT[counter].get(number[-1])
    if ending is None:
        return match.group()
    tens = number[:-1].lstrip("0")
    return (f"{tens}0" if tens else "") + ending.translate(KATAKANA)


def _digits(match: re.Match) -> str:
    """Digits one by one, as after a decimal point or in a number too long to say."""
    return " ".join(match.group())


def _prepare(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"(?<=\d),(?=\d{3})", "", text)
    text = re.sub(r"(?<=月)1日(?!間)", "ツイタチ", text)
    text = re.sub(r"(?<=\d)\.(\d+)", lambda m: "テン" + " ".join(m.group(1)), text)
    text = re.sub(r"\d{10,}", _digits, text)  # misaki's number reader stops at nine figures
    text = COUNTED.sub(_counted, text)
    text = ACRONYM.sub(lambda m: "".join(LETTERS[c] for c in m.group()), text)
    return text.lower()  # capitals have other sounds in Kokoro's phonemes, or none


class _Japanese(Cutlet):
    def _romaji_tokens(self, words):
        for word, after in zip(words, [*words[1:], None]):
            if word.surface == "何":
                if after and after.surface in ("を", "が", "も", "か", "に", "は"):
                    word.hira = "なに"
            elif word.surface in READING_OVERRIDES:
                word.hira = READING_OVERRIDES[word.surface]
        return super()._romaji_tokens(words)


_converter: _Japanese | None = None


@lru_cache(maxsize=2048)
def phonemes(text: str) -> str:
    global _converter
    if _converter is None:
        _converter = _Japanese()  # loads the dictionary once, on first use
    return _converter(_prepare(text))[0]
