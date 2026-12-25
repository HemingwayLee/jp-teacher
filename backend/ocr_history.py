"""OCR history for the OCR tab: every image read, with its lines and the translations opened for them.

Saved next to the chats: DATA_DIR/ocr_history.json (newest first) and DATA_DIR/ocr_images/ holding each image
and a small JPEG thumbnail for the list. Reading the same image again (same bytes) updates its entry and moves
it to the top instead of adding a copy. Only the newest MAX_ENTRIES are kept.

Entry: {id, name, sha256, mime, ext, width, height, created_at, results, hidden_count, elapsed_ms,
        translations: {"en" | "zh-TW": {line index (str): text}}}
"""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from datetime import datetime, timezone

import cv2
import numpy as np

from chats import DATA_DIR

HISTORY_FILE = os.path.join(DATA_DIR, "ocr_history.json")
IMAGES_DIR = os.path.join(DATA_DIR, "ocr_images")
MAX_ENTRIES = 200
THUMB_WIDTH = 360
EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/bmp": "bmp"}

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


def image_path(entry: dict) -> str:
    return os.path.join(IMAGES_DIR, f"{entry['id']}.{entry['ext']}")


def thumb_path(entry: dict) -> str:
    return os.path.join(IMAGES_DIR, f"{entry['id']}.thumb.jpg")


def _remove_files(entry: dict) -> None:
    for path in (image_path(entry), thumb_path(entry)):
        try:
            os.remove(path)
        except FileNotFoundError:
            pass


def summary(entry: dict) -> dict:
    """An entry for the list: no lines, just a preview of the first ones."""
    texts = [r["text"] for r in entry["results"]]
    return {
        "id": entry["id"],
        "name": entry["name"],
        "created_at": entry["created_at"],
        "width": entry["width"],
        "height": entry["height"],
        "count": len(texts),
        "preview": " ".join(texts[:3])[:120],
        "text": "\n".join(texts),  # for searching
        "translated": sorted(entry.get("translations", {})),
    }


def list_entries() -> list[dict]:
    return [summary(e) for e in _entries]


def get(entry_id: str) -> dict | None:
    return next((e for e in _entries if e["id"] == entry_id), None)


def add(name: str, mime: str, data: bytes, image: np.ndarray, result: dict) -> dict:
    """Save a read: new entry, or the same image read again (its old translations kept if the lines match)."""
    digest = hashlib.sha256(data).hexdigest()
    now = datetime.now(timezone.utc).isoformat()
    existing = next((e for e in _entries if e["sha256"] == digest), None)
    if existing is not None:
        _entries.remove(existing)
        same_lines = [r["text"] for r in existing["results"]] == [r["text"] for r in result["results"]]
        existing.update(
            name=name,
            created_at=now,
            results=result["results"],
            hidden_count=result["hidden_count"],
            elapsed_ms=result["elapsed_ms"],
            translations=existing.get("translations", {}) if same_lines else {},
        )
        _entries.insert(0, existing)
        _save()
        return existing

    height, width = image.shape[:2]
    entry = {
        "id": str(uuid.uuid4()),
        "name": name,
        "sha256": digest,
        "mime": mime,
        "ext": EXTENSIONS.get(mime, "img"),
        "width": width,
        "height": height,
        "created_at": now,
        "results": result["results"],
        "hidden_count": result["hidden_count"],
        "elapsed_ms": result["elapsed_ms"],
        "translations": {},
    }
    os.makedirs(IMAGES_DIR, exist_ok=True)
    with open(image_path(entry), "wb") as f:
        f.write(data)
    scale = min(THUMB_WIDTH / width, 1.0)
    thumb = cv2.resize(image, (max(round(width * scale), 1), max(round(height * scale), 1)), interpolation=cv2.INTER_AREA)
    ok, jpeg = cv2.imencode(".jpg", thumb, [cv2.IMWRITE_JPEG_QUALITY, 82])
    if ok:
        with open(thumb_path(entry), "wb") as f:
            f.write(jpeg.tobytes())
    _entries.insert(0, entry)
    for old in _entries[MAX_ENTRIES:]:
        _remove_files(old)
    del _entries[MAX_ENTRIES:]
    _save()
    return entry


def save_translations(entry: dict, target: str, lines: list[int], texts: list[str]) -> None:
    """Keep translations opened for an entry's lines, so reopening it shows them without asking Claude again."""
    count = len(entry["results"])
    byline = {str(i): t for i, t in zip(lines, texts) if 0 <= i < count}
    entry.setdefault("translations", {})[target] = byline
    _save()


def delete(entry: dict) -> None:
    _entries.remove(entry)
    _remove_files(entry)
    _save()


def clear() -> int:
    count = len(_entries)
    for entry in _entries:
        _remove_files(entry)
    _entries.clear()
    _save()
    return count
