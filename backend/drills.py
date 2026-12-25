"""Pattern drills (句型訓練) for the Practice tab, saved to a JSON file next to the chats.

A pattern: {id, pattern, meaning, level, created_at, sets, stats}. Claude writes one drill set per drill type the
first time it's practiced, and the set is kept until regenerated:

  substitution    {frame: "昨日{slot}に行きました。", base: "図書館",
                   items: [{cue, en, answer, accept}]}
  transformation  {items: [{source, source_en, tag, answer, accept}]}
  expansion       {chains: [{base, base_en, steps: [{label, add, answer, accept}]}],
                   questions: [{question, en}]}

`accept` lists other correct ways to say `answer`. `stats` per drill type: {sessions, mastery, last}, where mastery
is the share of answers that were right *and* quick (automatic), smoothed over sessions.
"""

import asyncio
import json
import os
import re
import time
import uuid

from chats import DATA_DIR
from claude import ask

DRILLS_FILE = os.path.join(DATA_DIR, "drills.json")
DRILL_MODEL = os.environ.get(
    "CLAUDE_DRILL_MODEL",
    os.environ.get("CLAUDE_EXAMPLE_MODEL", os.environ.get("CLAUDE_TRANSLATE_MODEL", "claude-haiku-5-5")),
)
TYPES = ("substitution", "transformation", "expansion")
TAGS = ("negative", "question", "past", "past_negative", "plain", "polite", "want", "request", "invite", "potential")
ITEMS = 10

SEED = [
    ("〜に行きました", "went to (a place)", "N5"),
    ("〜たいです", "want to do ~", "N5"),
    ("〜てください", "please do ~", "N5"),
    ("〜てもいいですか", "may I ~?", "N4"),
    ("〜たことがあります", "have done ~ before", "N4"),
    ("〜ようにしています", "make a habit of ~", "N3"),
]

_patterns: list[dict] = []
_generating: dict[tuple[str, str], asyncio.Task] = {}


def load() -> None:
    _patterns.clear()
    try:
        with open(DRILLS_FILE, encoding="utf-8") as f:
            _patterns.extend(json.load(f))
    except FileNotFoundError:
        _patterns.extend(_new(p, m, lvl) for p, m, lvl in SEED)
        _save()  # so the seeds keep their ids


def _new(pattern: str, meaning: str, level: str) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "pattern": pattern,
        "meaning": meaning,
        "level": level,
        "created_at": time.time(),
        "sets": {},
        "stats": {},
    }


def _save() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = f"{DRILLS_FILE}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_patterns, f, ensure_ascii=False)
    os.replace(tmp, DRILLS_FILE)


def summary(p: dict) -> dict:
    """A pattern without its drill sets (the library list)."""
    return {**{k: v for k, v in p.items() if k != "sets"}, "ready": sorted(p["sets"])}


def list_patterns() -> list[dict]:
    return [summary(p) for p in _patterns]


def get(pattern_id: str) -> dict | None:
    return next((p for p in _patterns if p["id"] == pattern_id), None)


def add(pattern: str, meaning: str, level: str) -> dict:
    p = _new(pattern, meaning, level)
    _patterns.append(p)
    _save()
    return summary(p)


def delete(p: dict) -> None:
    _patterns.remove(p)
    for key in [k for k in _generating if k[0] == p["id"]]:
        _generating.pop(key).cancel()
    _save()


def record(p: dict, kind: str, total: int, correct: int, fast: int) -> dict:
    """A finished session: `fast` answers were right within the time limit."""
    stats = p["stats"].get(kind, {"sessions": 0, "mastery": None})
    score = round(100 * fast / total) if total else 0
    old = stats.get("mastery")
    stats = {
        "sessions": stats["sessions"] + 1,
        "mastery": score if old is None else round((old + score) / 2),
        "last": {"total": total, "correct": correct, "fast": fast, "at": time.time()},
    }
    p["stats"][kind] = stats
    _save()
    return summary(p)


# ---------- Claude writes the drills ----------

def _str(v) -> str:
    return str(v or "").strip()


def _accept(item: dict) -> list[str]:
    return [s for s in (_str(a) for a in item.get("accept") or []) if s][:4]


def _parse(kind: str, text: str) -> dict:
    match = re.search(r"\{.*\}", text, re.S)
    if match is None:
        raise ValueError("No JSON object in the reply")
    data = json.loads(match.group(0))
    if kind == "substitution":
        frame = _str(data.get("frame"))
        if "{slot}" not in frame:
            raise ValueError("The frame has no {slot}")
        items = [
            {"cue": _str(i.get("cue")), "en": _str(i.get("en")), "answer": _str(i.get("answer")), "accept": _accept(i)}
            for i in data.get("items") or []
            if isinstance(i, dict)
        ]
        items = [i for i in items if i["cue"] and i["answer"]]
        if len(items) < ITEMS - 2:
            raise ValueError(f"Only {len(items)} items")
        return {"frame": frame, "base": _str(data.get("base")), "items": items[:ITEMS]}
    if kind == "transformation":
        items = [
            {
                "source": _str(i.get("source")),
                "source_en": _str(i.get("source_en")),
                "tag": _str(i.get("tag")),
                "answer": _str(i.get("answer")),
                "accept": _accept(i),
            }
            for i in data.get("items") or []
            if isinstance(i, dict)
        ]
        items = [i for i in items if i["source"] and i["answer"] and i["tag"]]
        if len(items) < ITEMS - 2:
            raise ValueError(f"Only {len(items)} items")
        return {"items": items[:ITEMS]}
    chains = []
    for c in data.get("chains") or []:
        steps = [
            {"label": _str(s.get("label")), "add": _str(s.get("add")), "answer": _str(s.get("answer")), "accept": _accept(s)}
            for s in c.get("steps") or []
            if isinstance(s, dict)
        ]
        steps = [s for s in steps if s["add"] and s["answer"]]
        if _str(c.get("base")) and len(steps) >= 2:
            chains.append({"base": _str(c.get("base")), "base_en": _str(c.get("base_en")), "steps": steps[:4]})
    questions = [
        {"question": _str(q.get("question")), "en": _str(q.get("en"))}
        for q in data.get("questions") or []
        if isinstance(q, dict) and _str(q.get("question"))
    ]
    if len(chains) < 2 or len(questions) < 2:
        raise ValueError("Not enough chains or questions")
    return {"chains": chains[:2], "questions": questions[:4]}


def _prompt(kind: str, p: dict) -> str:
    about = (
        f"The grammar pattern is 「{p['pattern']}」 ({p['meaning']}), for a JLPT {p['level']} learner. "
        "Use only vocabulary and grammar at that level. Write natural, everyday Japanese without readings in"
        " parentheses. In `accept`, list up to 3 other natural ways to say the answer (e.g. with or without a"
        " particle or a time word dropped, plain/polite only if the cue allows it); use [] if there are none.\n\n"
    )
    if kind == "substitution":
        return about + (
            f"Write a substitution drill: one fixed sentence frame using the pattern, with one slot that"
            f" changes, and {ITEMS} cue words for the slot. The learner hears a cue and must say the whole"
            " sentence with it. Cues are single words, all different from `base`, that fit the slot naturally (adjust particles in the"
            " answer if a cue needs it).\n\nReturn only JSON:\n"
            '{"frame": "the sentence with {slot} where the cue goes, e.g. 昨日{slot}に行きました。",'
            ' "base": "the word in the slot in the model sentence",'
            ' "items": [{"cue": "the word", "en": "its English meaning", "answer": "the full sentence with'
            ' the cue", "accept": []}]}'
        )
    if kind == "transformation":
        return about + (
            f"Write a transformation drill of {ITEMS} items. Each item is a short sentence using the pattern and"
            " a change to make to it. The learner sees the sentence and a tag and must say the changed sentence."
            f" Use these tags only: {', '.join(TAGS)} (want = 〜たい, request = 〜てください, invite = 〜ませんか,"
            " plain = polite to plain form, polite = plain to polite form). Mix the tags; start easy.\n\n"
            "Return only JSON:\n"
            '{"items": [{"source": "the sentence", "source_en": "its English", "tag": "one tag",'
            ' "answer": "the changed sentence", "accept": []}]}'
        )
    return about + (
        "Write an expansion and response drill.\n"
        "1. Two expansion chains. Each starts from a very short base sentence using the pattern, and has 3 or"
        " 4 steps; each step adds one piece (time, place, person, adjective, reason...) and the answer is the"
        " whole sentence so far, with the new piece in natural word order. `label` names the piece in Japanese"
        " with English, e.g. 時間 time, 場所 place, 誰と with whom, 形容詞 adjective.\n"
        "2. Four short questions a person might ask in conversation, that the learner should answer"
        " spontaneously using the pattern.\n\nReturn only JSON:\n"
        '{"chains": [{"base": "short sentence", "base_en": "English", "steps": [{"label": "時間 time",'
        ' "add": "the piece to add", "answer": "the full sentence", "accept": []}]}],'
        ' "questions": [{"question": "the question in Japanese", "en": "English"}]}'
    )


async def _write(p: dict, kind: str) -> dict:
    last_error: Exception | None = None
    for _ in range(2):
        try:
            reply = await ask(
                _prompt(kind, p),
                model=DRILL_MODEL,
                system="You are a Japanese teacher who writes speaking drills. Reply with JSON only.",
            )
            drill = _parse(kind, reply)
            break
        except ValueError as exc:
            last_error = exc
    else:
        raise RuntimeError(f"Claude's drill couldn't be read: {last_error}")
    if get(p["id"]) is not None:
        p["sets"][kind] = drill
        _save()
    return drill


async def drill_set(p: dict, kind: str, regenerate: bool = False) -> dict:
    if not regenerate and kind in p["sets"]:
        return p["sets"][kind]
    key = (p["id"], kind)
    task = _generating.get(key)
    if task is None:
        task = asyncio.get_running_loop().create_task(_write(p, kind))
        _generating[key] = task
        task.add_done_callback(lambda _: _generating.pop(key, None))
    return await asyncio.shield(task)


async def judge(question: str, answer: str, pattern: str) -> dict:
    """Is a spontaneous answer to a question correct and natural? There's no single right answer to check against."""
    prompt = (
        f"A Japanese learner practicing the pattern 「{pattern}」 was asked: 「{question}」\n"
        f"They answered (speech recognition, so ignore punctuation and kanji/kana choices): 「{answer}」\n\n"
        "Judge whether the answer is grammatical, natural, and a sensible reply to the question. Any content"
        " the learner chooses is fine (be generous: a related time, place or detail counts), and so are small"
        " slips a native speaker would not notice. Fail it only for real grammar or word mistakes, or an"
        " answer that doesn't reply to the question. Return only JSON:\n"
        '{"ok": true or false, "better": "a natural corrected or model answer in Japanese",'
        ' "comment": "one short sentence of feedback in English"}'
    )
    reply = await ask(prompt, model=DRILL_MODEL, system="You are a kind but exact Japanese teacher. Reply with JSON only.")
    match = re.search(r"\{.*\}", reply, re.S)
    if match is None:
        raise RuntimeError("Claude's judgement couldn't be read")
    data = json.loads(match.group(0))
    return {"ok": bool(data.get("ok")), "better": _str(data.get("better")), "comment": _str(data.get("comment"))}
