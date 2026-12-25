"""Chats with Claude Code: a JSON-file store, and answers that run as background jobs.

Ported from info-center's jobs.py, with a JSON file instead of Postgres. An answer keeps running when the
browser disconnects; its events are kept while it runs, so the page can watch it from the start after a reload,
and Stop cancels it (the partial answer is saved as "stopped"). Jobs live in this process only: on startup,
answers left "running" by an earlier process are marked as interrupted.
"""

import asyncio
import json
import logging
import os
import uuid
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from typing import Any

from claude import SENSEI_PROMPT, SENSEI_REMINDER, run_turn

logger = logging.getLogger(__name__)

DATA_DIR = os.environ.get("DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "data"))
DATA_FILE = os.path.join(DATA_DIR, "conversations.json")
MAX_CONCURRENT_TURNS = int(os.environ.get("MAX_CONCURRENT_TURNS", "3"))

_conversations: dict[str, dict] = {}
_slots = asyncio.Semaphore(MAX_CONCURRENT_TURNS)
_jobs: dict[str, "Job"] = {}  # turn id -> job, while it runs


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------- store ----------

def load() -> None:
    _conversations.clear()
    try:
        with open(DATA_FILE, encoding="utf-8") as f:
            for convo in json.load(f):
                _conversations[convo["id"]] = convo
    except FileNotFoundError:
        return
    interrupted = 0
    for convo in _conversations.values():
        for turn in convo["turns"]:
            if turn["status"] == "running":
                turn["status"] = "error"
                turn["error"] = "Interrupted: the server restarted while this answer was being written"
                interrupted += 1
    if interrupted:
        logger.warning("Marked %d answers interrupted by a restart as errors", interrupted)
        save()


def save() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = f"{DATA_FILE}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(list(_conversations.values()), f, ensure_ascii=False)
    os.replace(tmp, DATA_FILE)  # atomic: a crash never leaves a half-written file


def summary(convo: dict) -> dict:
    return {k: v for k, v in convo.items() if k not in ("turns", "claude_session_id")}


def list_conversations() -> list[dict]:
    return sorted((summary(c) for c in _conversations.values()), key=lambda c: c["updated_at"], reverse=True)


def get(conversation_id: str) -> dict | None:
    return _conversations.get(conversation_id)


def create(model: str) -> dict:
    now = _now()
    convo = {
        "id": str(uuid.uuid4()),
        "title": "New conversation",
        "model": model,
        "claude_session_id": None,
        "created_at": now,
        "updated_at": now,
        "turns": [],
    }
    _conversations[convo["id"]] = convo
    save()
    return convo


def update(convo: dict, data: dict) -> dict:
    convo.update(data)  # renaming doesn't touch updated_at, so it doesn't reorder the list
    save()
    return convo


def delete(convo: dict) -> None:
    for turn in convo["turns"]:  # stop an answer still being written; there's nowhere to save it
        cancel(turn["id"])
    _conversations.pop(convo["id"], None)
    save()


def prompt_history(limit: int = 200) -> list[str]:
    """Recently sent prompts across all chats, newest first, for Up/Down recall in the composer."""
    turns = sorted(
        (t for c in _conversations.values() for t in c["turns"]), key=lambda t: t["created_at"], reverse=True
    )
    prompts: list[str] = []
    for t in turns:
        if t["question"] and (not prompts or prompts[-1] != t["question"]):
            prompts.append(t["question"])
        if len(prompts) >= limit:
            break
    return prompts


def find_turn(turn_id: str) -> tuple[dict, dict] | None:
    for convo in _conversations.values():
        for turn in convo["turns"]:
            if turn["id"] == turn_id:
                return convo, turn
    return None


# ---------- jobs ----------

class Answer:
    """Folds streamed events into the answer being written (mirrors applyEvent in frontend/src/api/chat.js)."""

    def __init__(self) -> None:
        self.text = ""
        self.activity: list[dict] = []
        self.errors: list[str] = []
        self.new_message = False

    def add(self, event: dict) -> None:
        kind = event["type"]
        if kind == "text":
            # Text from consecutive assistant messages (e.g. before and after a tool call) is new paragraphs.
            if self.new_message and self.text and not self.text.endswith("\n\n"):
                self.text = self.text.rstrip("\n") + "\n\n"
            self.new_message = False
            self.text += event["text"]
        elif kind == "message_start":
            self.new_message = True
        elif kind in ("tool_use", "tool_result"):
            self.activity.append(dict(event))
        elif kind == "error":
            self.errors.append(event["text"])


class Job:
    def __init__(self, turn_id: str) -> None:
        self.turn_id = turn_id
        self.events: list[dict] = []
        self._listeners: set[asyncio.Queue] = set()
        self.task: asyncio.Task | None = None

    def publish(self, event: dict | None) -> None:
        """Send an event to everyone watching; None ends their streams."""
        if event is not None:
            self.events.append(event)
        for queue in self._listeners:
            queue.put_nowait(event)

    async def watch(self) -> AsyncIterator[dict]:
        """Every event from the start, then new ones as they happen, until the job ends."""
        queue: asyncio.Queue = asyncio.Queue()
        backlog = list(self.events)  # no await between copying and subscribing, so nothing is missed
        self._listeners.add(queue)
        try:
            for event in backlog:
                yield event
            while (event := await queue.get()) is not None:
                yield event
        finally:
            self._listeners.discard(queue)


class Busy(Exception):
    """The chat is still answering an earlier question."""


def start_turn(convo: dict, question: str, sensei: bool) -> dict:
    """Save the question and start answering it in the background. Returns the turn (status "running")."""
    if any(t["status"] == "running" for t in convo["turns"]):
        raise Busy("This chat is still answering an earlier question")
    if not convo["turns"]:
        convo["title"] = question.strip().splitlines()[0][:80] or "New conversation"

    turn = {
        "id": str(uuid.uuid4()),
        "question": question,
        "model": convo["model"],
        "mode": "sensei" if sensei else "normal",
        "content": "",
        "activity": [],
        "status": "running",
        "error": None,
        "cost_usd": None,
        "created_at": _now(),
    }
    convo["turns"].append(turn)
    convo["updated_at"] = turn["created_at"]
    save()  # saved before Claude runs, so the question is kept even if the answer fails

    job = Job(turn["id"])
    _jobs[turn["id"]] = job
    job.publish({"type": "turn", "turn_id": turn["id"]})
    job.task = asyncio.get_running_loop().create_task(
        _run(
            job,
            convo["id"],
            SENSEI_REMINDER + question if sensei else question,  # the saved turn keeps the plain question
            convo["model"],
            convo["claude_session_id"],
            SENSEI_PROMPT if sensei else None,
        )
    )
    return turn


async def _run(job: Job, conversation_id: str, question: str, model: str, resume: str | None, system_extra: str | None) -> None:
    answer = Answer()
    session_id, cost, finished = resume, None, False
    try:
        async with _slots:
            async for event in run_turn(question, model, resume, system_extra):
                if event["type"] == "session":
                    session_id = event["session_id"] or session_id
                    continue
                if event["type"] == "result":
                    session_id = event["session_id"] or session_id
                    cost, finished = event["cost_usd"], True
                    if event["is_error"]:
                        answer.add({"type": "error", "text": event["result"] or event["subtype"]})
                answer.add(event)
                job.publish(event)
    except asyncio.CancelledError:
        pass  # Stop / cancel: keep the partial answer, saved as "stopped" below
    except Exception as exc:  # surface SDK/CLI failures to whoever is watching
        logger.exception("Claude turn failed")
        if not answer.errors:  # the SDK also raises after an error result; don't report it twice
            answer.add({"type": "error", "text": str(exc)})
            job.publish({"type": "error", "text": str(exc)})
    finally:
        try:
            saved = _save(job.turn_id, conversation_id, answer, session_id, cost, finished)
            if saved is not None:
                job.publish({"type": "saved", "turn": saved})
            job.publish({"type": "done"})
        finally:
            _jobs.pop(job.turn_id, None)
            job.publish(None)


def _save(turn_id: str, conversation_id: str, answer: Answer, session_id, cost, finished) -> dict | None:
    convo = _conversations.get(conversation_id)
    turn = next((t for t in convo["turns"] if t["id"] == turn_id), None) if convo else None
    if turn is None:  # the chat was deleted while answering
        return None
    turn["content"] = answer.text
    turn["activity"] = answer.activity
    turn["error"] = "\n".join(answer.errors) or None
    turn["status"] = "error" if answer.errors else "complete" if finished else "stopped"
    turn["cost_usd"] = cost
    # Only resume from sessions that actually produced output; a turn that failed
    # before Claude responded may not have a transcript on disk.
    if answer.text or answer.activity:
        convo["claude_session_id"] = session_id
    convo["updated_at"] = _now()
    save()
    return turn


def cancel(turn_id: str) -> bool:
    """Stop a running answer; its partial text is saved as "stopped". False if it isn't running here."""
    job = _jobs.get(turn_id)
    if job is None or job.task is None or job.task.done():
        return False
    job.task.cancel()
    return True


async def watch(turn_id: str) -> AsyncIterator[dict[str, Any]]:
    """A running job's events from the start; for a finished turn, just its saved copy."""
    job = _jobs.get(turn_id)
    if job is not None:
        async for event in job.watch():
            yield event
        return
    found = find_turn(turn_id)
    if found is not None:
        yield {"type": "turn", "turn_id": turn_id}
        yield {"type": "saved", "turn": found[1]}
    yield {"type": "done"}


async def cancel_all() -> None:
    """On shutdown: stop running answers so their partial text is saved."""
    tasks = [job.task for job in list(_jobs.values()) if job.task is not None and not job.task.done()]
    for task in tasks:
        task.cancel()
    if tasks:
        await asyncio.wait(tasks, timeout=10)
