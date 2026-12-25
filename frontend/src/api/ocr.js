// OCR tab: PP-OCR models (ONNX) on the backend. readText returns
//   {count, results: [{box, text, confidence}], hidden_count, elapsed_ms, entry_id}
// A box is four [x, y] corners in pixels of the original image, clockwise from top-left.

export const MAX_MEGABYTES = 20 // matches the backend and client_max_body_size in nginx.conf

/** An error whose message can be shown to the user as is. */
export class OcrError extends Error {}

function errorFor(status) {
  if (status === 400) return new OcrError("This image can't be opened. Try saving it as a PNG or JPEG.")
  if (status === 413) return new OcrError(`This image is too large. The limit is ${MAX_MEGABYTES} MB.`)
  if (status === 503) return new OcrError("The OCR models aren't available on the server.")
  if (status === 502 || status === 504) {
    return new OcrError("The server isn't responding. It may still be starting; try again shortly.")
  }
  return new OcrError(`Something went wrong on the server (error ${status}).`)
}

async function request(url, init) {
  let res
  try {
    res = await fetch(url, init)
  } catch (e) {
    if (e?.name === 'AbortError') throw e
    throw new OcrError("Can't reach the server. Check that it's running, then try again.")
  }
  if (!res.ok) throw errorFor(res.status)
  return res.json()
}

function postImage(url, file, signal) {
  const body = new FormData()
  body.append('file', file)
  return request(url, { method: 'POST', body, signal })
}

export const readText = (file, signal) => postImage('/api/ocr/read', file, signal)
export const getOcrStatus = () => request('/api/ocr')

/** Translations of OCR'd lines, one per line, in order. Nothing is saved on the server. target: "en" | "zh-TW" */
// With entryId and lines (the lines' numbers), they're kept in that OCR history entry.
export async function translateLines(texts, target, signal, { entryId, lines } = {}) {
  const data = await request('/api/ocr/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts, target, entry_id: entryId ?? null, lines: lines ?? null }),
    signal,
  })
  return data.translations
}

/** JLPT (N5-N1) words in each line: [[{word, reading, romaji, meaning, level, surface}], ...]. No Claude call. */
export async function findWords(texts, signal) {
  const data = await request('/api/ocr/words', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts }),
    signal,
  })
  return data.lines
}

// ---------- History: every image read (saved by readText) ----------
//   list   [{id, name, created_at, width, height, count, preview, text, translated}]
//   entry  {id, name, mime, width, height, created_at, results, hidden_count, elapsed_ms, translations}

export const getOcrHistory = () => request('/api/ocr/history')
export const getOcrEntry = (id) => request(`/api/ocr/history/${id}`)
export const ocrImageUrl = (id) => `/api/ocr/history/${id}/image`
export const ocrThumbUrl = (id) => `/api/ocr/history/${id}/thumb`

export async function deleteOcrEntry(id) {
  const res = await fetch(`/api/ocr/history/${id}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) throw errorFor(res.status)
}

export const clearOcrHistory = () => request('/api/ocr/history', { method: 'DELETE' })
