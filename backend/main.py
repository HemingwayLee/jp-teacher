import json
from contextlib import asynccontextmanager
from typing import Literal, Optional

from dotenv import load_dotenv

# Without Docker: read the project .env (found by searching up from here). Under Docker Compose the same
# values arrive as environment variables, which take precedence.
load_dotenv()

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

import chats
import drills
import ocr
import ocr_history
import history
import jlpt
import vocabulary
from claude import DEFAULT_MODEL, MODELS, ask, credentials_configured
from furigana import furigana, tokens
from phonemes import phonemes


@asynccontextmanager
async def lifespan(_: FastAPI):
    chats.load()
    history.load()
    vocabulary.load()
    drills.load()
    ocr.load()
    ocr_history.load()
    jlpt.load()
    yield
    await chats.cancel_all()  # save partial answers of anything still running


app = FastAPI(title="JP Teacher API", version="2.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

TranslateLang = Literal["ja", "en", "zh-TW"]


class TranslateRequest(BaseModel):
    text: str = Field(min_length=1)
    source: TranslateLang
    target: TranslateLang


class VocabularyWord(BaseModel):
    japanese: str
    reading: Optional[str] = ""
    english: str
    level: str = "N5"


class ConversationCreate(BaseModel):
    model: Optional[str] = None


class ConversationUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    model: Optional[str] = None


class FuriganaRequest(BaseModel):
    texts: list[str] = Field(max_length=500)


class HistoryUpdate(BaseModel):
    starred: bool


class MessageRequest(BaseModel):
    content: str = Field(min_length=1)
    sensei: bool = False  # answer as a Japanese conversation partner


@app.get("/api/health")
def health():
    return {"status": "ok", "claude": "configured" if credentials_configured() else "missing credentials"}


# ---------- Claude Code chat ----------

@app.get("/api/models")
def list_models():
    return {"models": MODELS, "default": DEFAULT_MODEL}


@app.get("/api/prompts/history")
def prompt_history(limit: int = 200):
    return chats.prompt_history(min(max(limit, 1), 1000))


def _conversation(conversation_id: str) -> dict:
    convo = chats.get(conversation_id)
    if convo is None:
        raise HTTPException(404, "Conversation not found")
    return convo


@app.get("/api/conversations")
def list_conversations():
    return chats.list_conversations()


@app.post("/api/conversations", status_code=201)
def create_conversation(payload: ConversationCreate):
    return chats.summary(chats.create(payload.model or DEFAULT_MODEL))


@app.get("/api/conversations/{conversation_id}")
def get_conversation(conversation_id: str):
    convo = _conversation(conversation_id)
    return {**chats.summary(convo), "turns": convo["turns"]}


@app.patch("/api/conversations/{conversation_id}")
def update_conversation(conversation_id: str, payload: ConversationUpdate):
    convo = _conversation(conversation_id)
    return chats.summary(chats.update(convo, payload.model_dump(exclude_unset=True, exclude_none=True)))


@app.delete("/api/conversations/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: str):
    chats.delete(_conversation(conversation_id))


def _event_stream(turn_id: str) -> StreamingResponse:
    """Server-sent events for an answer, from its start. Disconnecting stops the stream, not the answer."""

    async def stream():
        async for event in chats.watch(turn_id):
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/conversations/{conversation_id}/messages")
async def send_message(conversation_id: str, payload: MessageRequest):
    """Ask Claude Code in a chat and stream the answer. The first event is {"type": "turn", "turn_id"}."""
    convo = _conversation(conversation_id)
    if not credentials_configured():
        raise HTTPException(503, "No Claude credentials: set CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY in .env")
    try:
        turn = chats.start_turn(convo, payload.content, payload.sensei)
    except chats.Busy as exc:
        raise HTTPException(409, str(exc)) from None
    return _event_stream(turn["id"])


@app.get("/api/turns/{turn_id}/stream")
def watch_turn(turn_id: str):
    """Watch an answer from its start: a running one live, a finished one as its saved copy."""
    if chats.find_turn(turn_id) is None:
        raise HTTPException(404, "Answer not found")
    return _event_stream(turn_id)


@app.post("/api/turns/{turn_id}/cancel", status_code=202)
def cancel_turn(turn_id: str):
    """Stop a running answer (the Stop button). The partial answer is saved as "stopped"."""
    found = chats.find_turn(turn_id)
    if found is None:
        raise HTTPException(404, "Answer not found")
    return {"stopping": chats.cancel(turn_id), "status": found[1]["status"]}


# ---------- Furigana ----------

@app.post("/api/furigana")
def get_furigana(req: FuriganaRequest):
    """Readings for the kanji in each text: a list of [text, reading or null] segments per text."""
    if sum(len(t) for t in req.texts) > 200_000:
        raise HTTPException(413, "Too much text")
    return {"results": [furigana(t) for t in req.texts]}


class PhonemesRequest(BaseModel):
    text: str = Field(max_length=2000)


@app.post("/api/phonemes")
def get_phonemes(req: PhonemesRequest):
    """Japanese text as Kokoro phonemes; the browser turns them into speech."""
    return {"phonemes": phonemes(req.text)}


class ReadingsRequest(BaseModel):
    texts: list[str] = Field(max_length=20)


@app.post("/api/readings")
def get_readings(req: ReadingsRequest):
    """Each text as words with their reading in hiragana (for shadowing: comparing speech with a sentence)."""
    if sum(len(t) for t in req.texts) > 10_000:
        raise HTTPException(413, "Too much text")
    return {"results": [tokens(t) for t in req.texts]}


# ---------- Translations of Claude's answers ----------

# Languages an answer can be translated into (the buttons under each answer).
ANSWER_LANGUAGES = {
    "en": "English",
    "zh-TW": "Traditional Chinese as written in Taiwan (繁體中文, Taiwanese wording)",
}


@app.post("/api/turns/{turn_id}/translations/{lang}")
async def translate_turn(turn_id: str, lang: str):
    """Translate an answer, once: the translation is saved with the answer and returned from then on."""
    found = chats.find_turn(turn_id)
    if found is None:
        raise HTTPException(404, "Answer not found")
    if lang not in ANSWER_LANGUAGES:
        raise HTTPException(404, f"Unknown language: {lang}")
    _, turn = found
    if turn["status"] == "running":
        raise HTTPException(409, "This answer is still being written")
    saved = (turn.get("translations") or {}).get(lang)
    if saved:
        return {"lang": lang, "text": saved}
    if not turn["content"].strip():
        raise HTTPException(409, "This answer has no text to translate")
    prompt = (
        f"Translate the following text into {ANSWER_LANGUAGES[lang]}. "
        "Keep the Markdown formatting, line breaks, code blocks and URLs exactly as they are, and don't translate code. "
        "Return only the translation.\n\n"
        f"Text:\n{turn['content']}"
    )
    try:
        text = await ask(prompt)
    except Exception as exc:
        raise HTTPException(502, f"Claude Code failed: {exc}") from None
    turn.setdefault("translations", {})[lang] = text
    chats.save()
    return {"lang": lang, "text": text}


# ---------- Translate ----------

@app.post("/api/translate")
async def translate(req: TranslateRequest):
    """The Translate tab: between Japanese and English or Traditional Chinese (Taiwan)."""
    if req.source == req.target:
        raise HTTPException(422, "Source and target languages are the same")
    names = {"ja": "Japanese", "en": "English", "zh-TW": "Traditional Chinese as written in Taiwan (繁體中文)"}
    extra = (
        "Use natural Japanese. Do not add readings in parentheses (the app shows furigana itself). "
        if req.target == "ja"
        else "Use Taiwanese wording and Traditional characters only. " if req.target == "zh-TW" else ""
    )
    prompt = (
        f"Translate the following {names[req.source]} text into {names[req.target]}. {extra}"
        "Return only the translation.\n\n"
        f"Text: {req.text}"
    )
    try:
        translation = await ask(prompt)
    except Exception as exc:
        raise HTTPException(502, f"Claude Code failed: {exc}") from None
    entry = history.add(req.source, req.target, req.text.strip(), translation)
    return {"translation": translation, "entry": entry}


# ---------- Translation history ----------

@app.get("/api/translations")
def list_translations():
    """Every saved translation, newest first."""
    return history.list_entries()


def _history_entry(entry_id: str) -> dict:
    entry = history.get(entry_id)
    if entry is None:
        raise HTTPException(404, "Translation not found")
    return entry


@app.patch("/api/translations/{entry_id}")
def update_translation(entry_id: str, payload: HistoryUpdate):
    return history.set_starred(_history_entry(entry_id), payload.starred)


@app.delete("/api/translations/{entry_id}", status_code=204)
def delete_translation(entry_id: str):
    history.delete(_history_entry(entry_id))


@app.delete("/api/translations")
def clear_translations(keep_starred: bool = True):
    """Clear the history; starred entries stay unless keep_starred=false."""
    return {"deleted": history.clear(keep_starred)}


# ---------- Vocabulary ----------

@app.get("/api/vocabulary")
def get_vocabulary():
    return vocabulary.list_words()


@app.post("/api/vocabulary")
def create_vocabulary(word: VocabularyWord):
    return vocabulary.add(word.model_dump())


@app.delete("/api/vocabulary/{word_id}")
def delete_vocabulary(word_id: str):
    word = vocabulary.get(word_id)
    if word is None:
        raise HTTPException(status_code=404, detail="Word not found")
    vocabulary.delete(word)
    return {"deleted": word_id}


@app.post("/api/vocabulary/{word_id}/examples")
async def generate_examples(word_id: str):
    """Have Claude write the word's 3 example sentences (again, if it has some). Returns the word."""
    word = vocabulary.get(word_id)
    if word is None:
        raise HTTPException(status_code=404, detail="Word not found")
    try:
        return await vocabulary.generate_examples(word)
    except Exception as exc:
        raise HTTPException(502, f"Claude Code failed: {exc}") from None


# ---------- Pattern drills (Practice tab) ----------

DrillType = Literal["substitution", "transformation", "expansion"]
JlptLevel = Literal["N5", "N4", "N3", "N2", "N1"]


class PatternCreate(BaseModel):
    pattern: str = Field(min_length=1, max_length=100)
    meaning: str = Field("", max_length=200)
    level: JlptLevel = "N5"


class DrillResult(BaseModel):
    type: DrillType
    total: int = Field(ge=0, le=1000)
    correct: int = Field(ge=0, le=1000)
    fast: int = Field(ge=0, le=1000)


class JudgeRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1, max_length=1000)
    pattern: str = Field("", max_length=100)


def _pattern(pattern_id: str) -> dict:
    p = drills.get(pattern_id)
    if p is None:
        raise HTTPException(404, "Pattern not found")
    return p


@app.get("/api/drills")
def list_drills():
    return drills.list_patterns()


@app.post("/api/drills")
def create_drill(req: PatternCreate):
    return drills.add(req.pattern.strip(), req.meaning.strip(), req.level)


@app.delete("/api/drills/{pattern_id}")
def delete_drill(pattern_id: str):
    drills.delete(_pattern(pattern_id))
    return {"deleted": pattern_id}


@app.post("/api/drills/{pattern_id}/sets/{kind}")
async def get_drill_set(pattern_id: str, kind: DrillType, regenerate: bool = False):
    """The pattern's drill of this type; Claude writes it the first time (or again, with regenerate)."""
    p = _pattern(pattern_id)
    try:
        return await drills.drill_set(p, kind, regenerate)
    except Exception as exc:
        raise HTTPException(502, f"Claude Code failed: {exc}") from None


@app.post("/api/drills/{pattern_id}/results")
def record_drill(pattern_id: str, req: DrillResult):
    return drills.record(_pattern(pattern_id), req.type, req.total, min(req.correct, req.total), min(req.fast, req.total))


@app.post("/api/drills/judge")
async def judge_answer(req: JudgeRequest):
    """Claude judges a spontaneous answer to a question (response drills have no single right answer)."""
    try:
        return await drills.judge(req.question, req.answer, req.pattern)
    except Exception as exc:
        raise HTTPException(502, f"Claude Code failed: {exc}") from None


# ---------- OCR (PP-OCR models in ONNX, run by onnxruntime) ----------

MAX_IMAGE_BYTES = 20 * 1024 * 1024  # matches client_max_body_size in frontend/nginx.conf


async def _ocr_image(file: UploadFile):
    engine = ocr.engine()
    if engine is None:
        raise HTTPException(503, "The OCR models aren't available on this server")
    if not (file.content_type or "").startswith("image/"):
        raise HTTPException(400, "The file must be an image")
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "The image is too large")
    image = ocr.decode(data)
    if image is None:
        raise HTTPException(400, "The image couldn't be decoded")
    return engine, image, data


@app.get("/api/ocr")
def ocr_status():
    """Whether OCR can be used, and the language it reads."""
    return ocr.status()


@app.post("/api/ocr/read")
async def ocr_read(file: UploadFile = File(...), save: bool = True):
    """Detection + recognition: the text lines with their boxes and confidence. Saved to the OCR history
    (the same image again updates its entry); `entry_id` names the entry."""
    engine, image, data = await _ocr_image(file)
    result = await run_in_threadpool(engine.read, image)
    if not save:
        return result
    entry = await run_in_threadpool(
        ocr_history.add, (file.filename or "image")[:200], file.content_type, data, image, result
    )
    return {**result, "entry_id": entry["id"]}


class OcrWordsRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=200)


@app.post("/api/ocr/words")
def ocr_words(request: OcrWordsRequest):
    """JLPT (N5-N1) vocabulary in each line, from the bundled word list: no Claude call, nothing saved."""
    return {"lines": [jlpt.find(text[:500]) for text in request.texts]}


class OcrTranslateRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=200)
    target: Literal["en", "zh-TW"]
    # The OCR history entry the lines are from, and their line numbers in it: the translations are kept there.
    entry_id: Optional[str] = None
    lines: Optional[list[int]] = None


def _parse_lines(reply: str, count: int) -> list[str] | None:
    """Claude's JSON list of translations, if it has one per line."""
    start, end = reply.find("["), reply.rfind("]")
    if start == -1 or end == -1:
        return None
    try:
        items = json.loads(reply[start : end + 1])
    except ValueError:
        return None
    if not isinstance(items, list) or len(items) != count:
        return None
    return [str(item).strip() for item in items]


@app.post("/api/ocr/translate")
async def ocr_translate(req: OcrTranslateRequest):
    """Translate OCR'd lines one by one, in a single call so each line has the others as context.

    Nothing is saved: these don't go into the Translate tab's history.
    """
    if sum(len(t) for t in req.texts) > 20_000:
        raise HTTPException(413, "Too much text")
    name = "English" if req.target == "en" else "Traditional Chinese as written in Taiwan (繁體中文)"
    extra = "Use Taiwanese wording and Traditional characters only. " if req.target == "zh-TW" else ""
    prompt = (
        f"These are lines of Japanese text read by OCR from one image (a sign, menu, page...). Translate each line"
        f" into {name}. {extra}Use the other lines as context, but translate every line on its own, in the same"
        " order; a line may be a fragment. Keep numbers, prices and codes as they are. If OCR clearly misread a"
        " character, translate what was meant.\n\n"
        f"Return only a JSON list of {len(req.texts)} strings, one per line, nothing else.\n\n"
        f"Lines:\n{json.dumps(req.texts, ensure_ascii=False)}"
    )
    for _ in range(2):  # one retry if the reply isn't a list of the right length
        try:
            reply = await ask(prompt, system="You are a precise translator. Reply with JSON only.")
        except Exception as exc:
            raise HTTPException(502, f"Claude Code failed: {exc}") from None
        lines = _parse_lines(reply, len(req.texts))
        if lines is not None:
            entry = ocr_history.get(req.entry_id) if req.entry_id else None
            if entry is not None and req.lines is not None and len(req.lines) == len(lines):
                ocr_history.save_translations(entry, req.target, req.lines, lines)
            return {"target": req.target, "translations": lines}
    raise HTTPException(502, "Claude's translation couldn't be read. Try again.")



# ---------- OCR history ----------

def _ocr_entry(entry_id: str) -> dict:
    entry = ocr_history.get(entry_id)
    if entry is None:
        raise HTTPException(404, "Not in the OCR history")
    return entry


@app.get("/api/ocr/history")
def ocr_history_list():
    """Every image read, newest first, without its lines (a preview of the first ones)."""
    return ocr_history.list_entries()


@app.get("/api/ocr/history/{entry_id}")
def ocr_history_entry(entry_id: str):
    """One read in full: its lines, boxes, confidence and the translations opened for them."""
    entry = _ocr_entry(entry_id)
    return {k: v for k, v in entry.items() if k not in ("sha256", "ext")}


@app.get("/api/ocr/history/{entry_id}/image")
def ocr_history_image(entry_id: str):
    entry = _ocr_entry(entry_id)
    return FileResponse(ocr_history.image_path(entry), media_type=entry["mime"], headers={"Cache-Control": "private, max-age=31536000, immutable"})


@app.get("/api/ocr/history/{entry_id}/thumb")
def ocr_history_thumb(entry_id: str):
    entry = _ocr_entry(entry_id)
    return FileResponse(ocr_history.thumb_path(entry), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"})


@app.delete("/api/ocr/history/{entry_id}", status_code=204)
def ocr_history_delete(entry_id: str):
    ocr_history.delete(_ocr_entry(entry_id))


@app.delete("/api/ocr/history")
def ocr_history_clear():
    return {"deleted": ocr_history.clear()}
