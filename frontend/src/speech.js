// Speech: read text aloud (TTS: Kokoro in the browser, see kokoro.js) and dictate messages (STT, Web Speech API).
import { kokoroReady, speakKokoro } from './kokoro'

/** Answer text without Markdown syntax, code, links' URLs or English glosses in parentheses. */
function speakable(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>|~-]+/g, ' ')
    .replace(/\([^)]*[a-zA-Z][^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const hasBrowserVoice = () => typeof window !== 'undefined' && !!window.speechSynthesis

export const canSpeak = () => hasBrowserVoice() || kokoroReady()

let current = null // what is being said: { player, end }

function speakWithBrowser(text, { lang, rate, onStart, onEnd }) {
  if (!hasBrowserVoice()) return onEnd()
  const utter = new SpeechSynthesisUtterance(text)
  utter.lang = lang
  utter.rate = rate
  utter.onstart = onStart
  utter.onend = onEnd
  utter.onerror = onEnd
  window.speechSynthesis.speak(utter)
}

/**
 * Read `text` aloud with Kokoro (Japanese and English), or with the browser's voice for other languages, very
 * short words, and until Kokoro has loaded. onEnd runs once, also when stopped or interrupted.
 */
export function speak(text, { lang = 'ja-JP', rate = 0.9, onStart, onEnd } = {}) {
  if (!canSpeak()) return
  stopSpeaking()
  // English glosses in parentheses are dropped for Japanese only; in English text they are the text itself.
  const spoken = lang === 'ja-JP' ? speakable(text) : text
  let started = false
  let ended = false
  const start = () => {
    if (started || ended) return
    started = true
    onStart?.()
  }
  const me = {
    player: null,
    end: () => {
      if (ended) return
      ended = true
      if (current === me) current = null
      onEnd?.()
    },
  }
  current = me
  const browser = (rest) => speakWithBrowser(rest, { lang, rate, onStart: start, onEnd: me.end })
  if (kokoroReady() && /^(ja|en)/.test(lang)) {
    // Before the first sound, so the button can stop it while the audio is generated; but after the onEnd of
    // what this interrupted (see stopSpeaking).
    setTimeout(start, 0)
    me.player = speakKokoro(spoken, { rate, onEnd: me.end, onFallback: browser })
  } else {
    browser(spoken)
  }
}

export function stopSpeaking() {
  const stopped = current
  current = null
  stopped?.player?.stop()
  if (hasBrowserVoice()) window.speechSynthesis.cancel()
  // Later, as the browser's own voice does: callers update their state right after stopping.
  if (stopped) setTimeout(stopped.end, 0)
}

export const getRecognition = () => window.SpeechRecognition || window.webkitSpeechRecognition

/**
 * Listen for one answer in Japanese. Calls onSpeechStart once when the voice starts, onText with the text so
 * far, and onEnd(text) when recognition ends (after stop(), or by itself). abort() ends it without onEnd.
 */
export function listen({ lang = 'ja-JP', onSpeechStart, onText, onEnd, onError } = {}) {
  const Recognition = getRecognition()
  const rec = new Recognition()
  rec.lang = lang
  rec.continuous = true
  rec.interimResults = true
  let text = ''
  let started = false
  const speechStarted = () => {
    if (!started) {
      started = true
      onSpeechStart?.()
    }
  }
  rec.onspeechstart = speechStarted
  rec.onresult = (e) => {
    speechStarted()
    text = Array.from(e.results, (r) => r[0].transcript).join('')
    onText?.(text)
  }
  rec.onerror = (e) => onError?.(e.error)
  rec.onend = () => onEnd?.(text)
  try {
    rec.start()
  } catch {
    onError?.('start')
  }
  return {
    stop: () => {
      try {
        rec.stop()
      } catch {
        // already stopped
      }
    },
    abort: () => {
      rec.onend = null
      rec.onerror = null
      rec.onresult = null
      try {
        rec.abort()
      } catch {
        // already stopped
      }
    },
  }
}
