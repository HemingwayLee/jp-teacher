// Kokoro-82M speech, generated in this browser by a Web Worker. Used by speech.js, which falls back to the
// browser's own voice while the model loads, if it can't load, and for what Kokoro doesn't read well.

const MAX_CHUNK = 100 // characters; the model takes at most about 500 phonemes at a time
const MIN_MORAE = 4 // Kokoro garbles shorter Japanese (橋, 雨) said on its own
const CACHE_SIZE = 40

const JAPANESE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]/

let worker = null
let loading = null // promise of true / false
let ready = false
let nextId = 0
let context = null
const waiting = new Map() // request id -> { resolve, reject }
const cache = new Map() // key -> AudioBuffer, oldest first

function fail(error) {
  ready = false
  worker?.terminate()
  worker = null
  for (const { reject } of waiting.values()) reject(error)
  waiting.clear()
}

function request(message) {
  if (!worker) return Promise.reject(new Error('Kokoro is not loaded'))
  return new Promise((resolve, reject) => {
    const id = ++nextId
    waiting.set(id, { resolve, reject })
    worker.postMessage({ id, ...message })
  })
}

/** Download (the first time) and start the model. Safe to call more than once. */
export function loadKokoro() {
  if (loading) return loading
  loading = (async () => {
    try {
      worker = new Worker(new URL('./kokoro.worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => {
        const call = waiting.get(data.id)
        waiting.delete(data.id)
        if (data.error) call?.reject(new Error(data.error))
        else call?.resolve(data)
      }
      worker.onerror = (e) => fail(new Error(e.message || 'The Kokoro worker stopped'))
      await request({ type: 'load' })
      ready = true
    } catch (e) {
      console.warn('Kokoro voice unavailable, using the browser voice:', e)
      fail(e)
    }
    return ready
  })()
  return loading
}

export const kokoroReady = () => ready

/** Sentences, with long ones cut at commas (or anywhere, as a last resort). */
export function splitText(text) {
  const chunks = []
  for (const sentence of text.match(/[^。！？!?\n]+[。！？!?]*[」』）)"”]*|[。！？!?]+/g) ?? []) {
    let rest = sentence.trim()
    while (rest.length > MAX_CHUNK) {
      const head = rest.slice(0, MAX_CHUNK)
      const at = Math.max(head.lastIndexOf('、'), head.lastIndexOf('，'), head.lastIndexOf(', '), head.lastIndexOf('. '), head.lastIndexOf(' '))
      const cut = at > 0 ? at + 1 : MAX_CHUNK
      chunks.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) chunks.push(rest)
  }
  return chunks.filter((c) => /[\p{L}\p{N}]/u.test(c))
}

async function toPhonemes(text) {
  const res = await fetch('/api/phonemes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!res.ok) throw new Error(`Phonemes: HTTP ${res.status}`)
  return (await res.json()).phonemes
}

const morae = (phonemes) => (phonemes.match(/[aeiouɯɨɴŋʔː]|[nmɲ](?![aeiouɯɨʲ])/g) ?? []).length

/** The chunk as an AudioBuffer; null if it has nothing to say, or is too short for Kokoro and `alone`. */
async function synthesize(text, speed, alone) {
  const key = `${speed}|${text}`
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const message = { type: 'speak', speed }
  if (JAPANESE.test(text)) {
    message.lang = 'ja'
    message.phonemes = await toPhonemes(text)
    if (!message.phonemes) return null
    if (alone && morae(message.phonemes) < MIN_MORAE) return null
    // Without an ending, the last sound of a word is often cut off.
    if (!/[.!?,…]\W*$/.test(message.phonemes)) message.phonemes += '.'
  } else {
    message.lang = 'en'
    message.text = text
  }
  const { samples, sampleRate } = await request(message)
  const buffer = context.createBuffer(1, samples.length, sampleRate)
  buffer.copyToChannel(samples, 0)
  cache.set(key, buffer)
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value)
  return buffer
}

/**
 * Say `text`, sentence by sentence: the next one is generated while one plays. Returns { stop }.
 * onEnd runs when it has all been said; onFallback(rest) runs instead if `rest` needs another voice.
 */
export function speakKokoro(text, { rate, onEnd, onFallback }) {
  const chunks = splitText(text)
  let stopped = false
  let source = null
  let finishChunk = null

  const play = (buffer) =>
    new Promise((resolve) => {
      finishChunk = resolve
      source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = resolve
      source.start()
    })

  const run = async () => {
    let i = 0
    try {
      context ??= new AudioContext()
      if (context.state !== 'running') {
        // Stays pending if the page has had no click yet; the browser voice then decides what to do.
        await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 500))])
        if (stopped) return
        if (context.state !== 'running') throw new Error('Audio is blocked until the page is clicked')
      }
      const make = (n) => {
        const made = synthesize(chunks[n], rate, chunks.length === 1)
        made.catch(() => {}) // reported when awaited
        return made
      }
      let next = chunks.length ? make(0) : null
      for (; i < chunks.length; i++) {
        const buffer = await next
        if (stopped) return
        next = i + 1 < chunks.length ? make(i + 1) : null
        if (buffer) await play(buffer)
        else if (chunks.length === 1) return onFallback(chunks[0])
        if (stopped) return
      }
      onEnd()
    } catch (e) {
      if (stopped) return
      console.warn('Kokoro failed, using the browser voice:', e)
      onFallback(chunks.slice(i).join(' '))
    }
  }
  run()

  return {
    stop: () => {
      stopped = true
      if (source) {
        source.onended = null
        try {
          source.stop()
        } catch {
          // already ended
        }
      }
      finishChunk?.()
    },
  }
}
