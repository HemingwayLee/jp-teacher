# JP Teacher

A Japanese language learning web app powered by Claude Code (via the Claude Agent SDK).

**Features:**
- **Claude Code** — Talk to Claude Code: chat list, streamed answers with tool calls, Stop, model picker.
  Turn on **Sensei** to practice Japanese conversation; speak with the 🎤 button (Web Speech API) and
  hear answers with **Text + Voice**. Answers keep running if you switch tabs or reload.
- **Vocabulary** — Build a personal word list with JLPT level tags (N5–N1); Claude writes 3 example sentences
  per word at its level (word highlighted, with furigana, 🔊, and EN / 繁中 translations). Saved in `chat-data`
- **Translate** — 日本語 ↔ English / 繁體中文 (Claude Haiku by default); speak with 🎤 and it translates when you stop.
  **History** panel: search, filter by direction, ★ star (kept when clearing), click to reopen
- **練習 Practice** — Speaking practice (Chrome / Edge, for speech recognition):
  - **影子跟讀 Shadowing** — hear a sentence, say it, and get a score with a word-by-word diff (compared by
    sound via MeCab readings, `POST /api/readings`), plus your recording to compare. Also on every Vocabulary
    example (the 🗣 button). Sessions: weakest sentences first, not tried yet, all, or your own pasted text.
  - **句型訓練 Pattern Drill** — answer within 3 seconds, hands-free: Substitution (替換), Transformation
    (轉換) and Expansion & Response (擴展・回應, answers judged by Claude). Claude writes each pattern's drills
    the first time; wrong or slow answers come back at the end; mastery = right *and* in time. Silent mode
    for when you can't speak aloud. Drills are written with the translate model (`CLAUDE_TRANSLATE_MODEL`)
- **OCR (文字認識)** — Read Japanese text from an image (choose, drop or paste a screenshot): horizontal and
  vertical lines, numbered boxes on a zoomable image linked to the lines, furigana and 🔊 per line, copy,
  TXT / JSON, **EN / 中** toggles that show each line's translation under it (or every line's, from the top;
  `POST /api/ocr/translate`). Confidence per line as a small meter
  by its number (amber / red and dashed boxes when under 90% / 80%, "N to check" in the header, % on demand).
  **History**: every image read is kept (image, thumbnail, lines and the translations opened) in `chat-data`
  (`ocr_history.json` + `ocr_images/`, newest 200): recent scans on the start screen, a searchable drawer,
  reopen without reading again (`/api/ocr/history`).
  **JLPT words**: under each line, its N5–N1 words as small chips (the 単語 menu picks the levels); clicking one
  opens a confirm dialog that adds it to Vocabulary (`POST /api/ocr/words`, no Claude call). Word list
  `backend/jlpt_vocab.json` from [elzup/jlpt-word-list](https://github.com/elzup/jlpt-word-list) (MIT), based on
  Jonathan Waller's JLPT lists ([tanos.co.uk](http://www.tanos.co.uk/jlpt/), CC BY); levels are a guide Runs the PP-OCR models
  converted to ONNX (from `../pp-ocr-onnx`) with `onnxruntime` + OpenCV, no PaddlePaddle:
  `backend/ocr.py`, models in `backend/ocr_models/japan/` (`det.onnx` PP-OCRv3 multilingual detection,
  `cls.onnx` angle classifier, `rec.onnx` PP-OCRv4 Japanese recognition, `dict.txt` its character list,
  which must not be edited). `POST /api/ocr/read` (images up to 20 MB)
- **ふりがな** — Furigana over kanji in chat and translations, like the JLPT site (readings from MeCab via
  `fugashi` + `unidic-lite`, `POST /api/furigana`); switch it off in the app bar
- **Voice** — Japanese and English are read aloud by [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX)
  (ONNX, 8-bit) running in the browser (`frontend/src/kokoro.js`, `kokoro.worker.js`); the backend only turns
  Japanese into phonemes (`POST /api/phonemes`, `backend/phonemes.py`). The model (~92 MB) is downloaded from
  Hugging Face on the first visit, then cached. The browser's own voice is used until it has loaded, if it fails,
  for Chinese, and for very short Japanese words, which Kokoro garbles. Voices: `VOICES` in `kokoro.worker.js`

## Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18 + MUI v6 + Vite |
| Backend | FastAPI (Python) |
| AI | Claude Code via `claude-agent-sdk` |
| Container | Docker + docker-compose |

## Setup

Copy `.env.example` to `.env` and set **one** of:

- `CLAUDE_CODE_OAUTH_TOKEN` — uses your Claude Pro/Max plan; get it with `claude setup-token`
- `ANTHROPIC_API_KEY` — pay-as-you-go API billing

Claude Code works inside `./workspace` (it can read, write and run commands there). Chats are saved in the
`chat-data` Docker volume and Claude Code's sessions in `claude-config`, so conversations resume after restarts.

## Development (hot reload)

```bash
docker-compose -f docker-compose.dev.yml up --build -V
```

(`-V` refreshes the frontend's `node_modules` volume after dependencies change.)

- Frontend HMR via Vite → `http://localhost:3000`
- Backend auto-reload via uvicorn `--reload` → `http://localhost:8000`
- Edit files on your host; changes reflect instantly in the container.

## Production

```bash
docker-compose up --build
```

Serves an optimised Vite build behind nginx on `http://localhost:3000`.

## Local Development (no Docker)

**Backend:**
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload   # reads ../.env; needs Python 3.10+
```

**Frontend** (update proxy target to `http://localhost:8000` in `vite.config.js`):
```bash
cd frontend
npm install
npm run dev
```
