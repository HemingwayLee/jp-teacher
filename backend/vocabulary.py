"""The Vocabulary tab: words and their example sentences, saved to a JSON file next to the chats.

Each word: {id, japanese, reading, english, level, examples}. `examples` is a list of 3
{ja, word, en, zh_tw} written by Claude for the word's JLPT level, where `word` is the vocabulary word exactly as
it appears in `ja` (possibly conjugated), for highlighting. Examples are made once and kept until regenerated.
"""

import asyncio
import json
import os
import re
import uuid

from chats import DATA_DIR
from claude import ask

VOCAB_FILE = os.path.join(DATA_DIR, "vocabulary.json")
EXAMPLE_COUNT = 3
EXAMPLE_MODEL = os.environ.get("CLAUDE_EXAMPLE_MODEL", os.environ.get("CLAUDE_TRANSLATE_MODEL", "claude-haiku-5-5"))

SEED = [
    {"id": "1", "japanese": "猫", "reading": "ねこ (neko)", "english": "cat", "level": "N5"},
    {"id": "2", "japanese": "食べる", "reading": "たべる (taberu)", "english": "to eat", "level": "N5"},
    {"id": "3", "japanese": "勉強", "reading": "べんきょう (benkyou)", "english": "study", "level": "N4"},
    {"id": "4", "japanese": "電車", "reading": "でんしゃ (densha)", "english": "train", "level": "N4"},
    {"id": "5", "japanese": "難しい", "reading": "むずかしい (muzukashii)", "english": "difficult", "level": "N4"},
]

_words: list[dict] = []
_generating: dict[str, asyncio.Task] = {}  # word id -> examples being written


def load() -> None:
    _words.clear()
    try:
        with open(VOCAB_FILE, encoding="utf-8") as f:
            _words.extend(json.load(f))
    except FileNotFoundError:
        _words.extend({**w, "examples": []} for w in SEED)


def _save() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = f"{VOCAB_FILE}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_words, f, ensure_ascii=False)
    os.replace(tmp, VOCAB_FILE)


def list_words() -> list[dict]:
    return _words


def get(word_id: str) -> dict | None:
    return next((w for w in _words if w["id"] == word_id), None)


def add(data: dict) -> dict:
    word = {"id": str(uuid.uuid4()), **data, "examples": []}
    _words.append(word)
    _save()
    return word


def delete(word: dict) -> None:
    _words.remove(word)
    task = _generating.pop(word["id"], None)
    if task is not None:
        task.cancel()
    _save()


def _parse_examples(text: str) -> list[dict]:
    """Claude's JSON reply as clean examples (it may wrap the JSON in a code fence or add a sentence)."""
    match = re.search(r"\[.*\]", text, re.S)
    if match is None:
        raise ValueError("No JSON list in the reply")
    examples = []
    for item in json.loads(match.group(0)):
        if not isinstance(item, dict):
            continue
        ex = {k: str(item.get(k, "")).strip() for k in ("ja", "word", "en", "zh_tw")}
        if not ex["ja"]:
            continue
        if ex["word"] not in ex["ja"]:
            ex["word"] = ""  # no highlight rather than a wrong one
        examples.append(ex)
    if len(examples) < EXAMPLE_COUNT:
        raise ValueError(f"Expected {EXAMPLE_COUNT} examples, got {len(examples)}")
    return examples[:EXAMPLE_COUNT]


async def _write_examples(word: dict) -> dict:
    prompt = (
        f"Write {EXAMPLE_COUNT} natural Japanese example sentences that use the word 「{word['japanese']}」"
        f" (reading: {word.get('reading') or 'unknown'}, meaning: {word['english']}),"
        f" suitable for a JLPT {word['level']} learner. Use vocabulary and grammar at that level, and vary the"
        " situations and grammar (e.g. polite and casual forms, different conjugations).\n\n"
        "Return only a JSON list, no other text:\n"
        '[{"ja": "the Japanese sentence", "word": "the word exactly as it appears in the sentence (it may be'
        ' conjugated)", "en": "English translation", "zh_tw": "Traditional Chinese translation as used in Taiwan"}]\n'
        "Do not add readings in parentheses."
    )
    last_error: Exception | None = None
    for _ in range(2):  # one retry if the reply isn't usable JSON
        try:
            reply = await ask(
                prompt,
                model=EXAMPLE_MODEL,
                system="You are a Japanese teacher who writes example sentences. Reply with JSON only.",
            )
            examples = _parse_examples(reply)
            break
        except ValueError as exc:
            last_error = exc
    else:
        raise RuntimeError(f"Claude's examples couldn't be read: {last_error}")
    if get(word["id"]) is not None:  # not deleted meanwhile
        word["examples"] = examples
        _save()
    return word


async def generate_examples(word: dict) -> dict:
    """Write the word's examples (again). Asking while they're being written waits for the same answer."""
    task = _generating.get(word["id"])
    if task is None:
        task = asyncio.get_running_loop().create_task(_write_examples(word))
        _generating[word["id"]] = task
        task.add_done_callback(lambda _: _generating.pop(word["id"], None))
    return await asyncio.shield(task)  # a disconnecting browser doesn't cancel it
