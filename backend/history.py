"""Translation history for the Translate tab, saved to a JSON file next to the chats.

Each entry: {id, source, target, text, translation, starred, created_at}, newest first. Translating the same text
in the same direction again moves the existing entry to the top instead of adding a copy. Starred entries are
kept forever; the rest are trimmed to the newest MAX_ENTRIES.
"""

import json
import os
import uuid
from datetime import datetime, timezone

from chats import DATA_DIR

HISTORY_FILE = os.path.join(DATA_DIR, "translations.json")
MAX_ENTRIES = 1000

_entries: list[dict] = []


def load() -> None:
    _entries.clear()
    try:
        with open(HISTORY_FILE, encoding="utf-8") as f:
            _entries.extend(json.load(f))
    except FileNotFoundError:
        pass


def _save() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = f"{HISTORY_FILE}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_entries, f, ensure_ascii=False)
    os.replace(tmp, HISTORY_FILE)


def list_entries() -> list[dict]:
    return _entries


def add(source: str, target: str, text: str, translation: str) -> dict:
    now = datetime.now(timezone.utc).isoformat()
    existing = next(
        (e for e in _entries if e["source"] == source and e["target"] == target and e["text"] == text), None
    )
    if existing is not None:
        _entries.remove(existing)
        existing.update(translation=translation, created_at=now)
        entry = existing
    else:
        entry = {
            "id": str(uuid.uuid4()),
            "source": source,
            "target": target,
            "text": text,
            "translation": translation,
            "starred": False,
            "created_at": now,
        }
    _entries.insert(0, entry)
    unstarred = [e for e in _entries if not e["starred"]]
    for old in unstarred[MAX_ENTRIES:]:
        _entries.remove(old)
    _save()
    return entry


def get(entry_id: str) -> dict | None:
    return next((e for e in _entries if e["id"] == entry_id), None)


def set_starred(entry: dict, starred: bool) -> dict:
    entry["starred"] = starred
    _save()
    return entry


def delete(entry: dict) -> None:
    _entries.remove(entry)
    _save()


def clear(keep_starred: bool) -> int:
    before = len(_entries)
    _entries[:] = [e for e in _entries if keep_starred and e["starred"]]
    _save()
    return before - len(_entries)
