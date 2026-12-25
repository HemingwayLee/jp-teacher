// Furigana for kanji text: readings come from the backend (/api/furigana), batched and cached here.
import { useSyncExternalStore } from 'react'

export const HAS_KANJI = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆ヶ]/

const BATCH_DELAY_MS = 30
const MAX_BATCH = 200

const cache = new Map() // text -> segments [[text, reading|null], ...]
const pending = new Map() // text -> [{resolve}]
let timer = null

async function flush() {
  timer = null
  const batch = new Map(pending)
  pending.clear()
  const texts = [...batch.keys()]
  for (let i = 0; i < texts.length; i += MAX_BATCH) {
    const chunk = texts.slice(i, i + MAX_BATCH)
    let results = null
    try {
      const res = await fetch('/api/furigana', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: chunk }),
      })
      if (res.ok) results = (await res.json()).results
    } catch {
      // Backend unreachable: show the text without readings.
    }
    chunk.forEach((text, j) => {
      const segments = results?.[j] ?? null
      if (segments) cache.set(text, segments)
      for (const { resolve } of batch.get(text)) resolve(segments)
    })
  }
}

export const cachedReadings = (text) => cache.get(text) ?? null

/** Segments for `text`, or null if they can't be had. Requests made close together share one call. */
export function loadReadings(text) {
  if (cache.has(text)) return Promise.resolve(cache.get(text))
  return new Promise((resolve) => {
    if (!pending.has(text)) pending.set(text, [])
    pending.get(text).push({ resolve })
    if (!timer) timer = setTimeout(flush, BATCH_DELAY_MS)
  })
}

// ---- on/off switch, shared by every tab and remembered per browser ----

const KEY = 'furigana'
const listeners = new Set()
let enabled = (() => {
  try {
    return localStorage.getItem(KEY) !== 'false' // on by default
  } catch {
    return true
  }
})()

export function setFuriganaEnabled(on) {
  enabled = on
  try {
    localStorage.setItem(KEY, String(on))
  } catch {
    // not remembered, still works
  }
  listeners.forEach((l) => l())
}

export function useFuriganaEnabled() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => enabled,
    () => enabled
  )
}

/**
 * Rehype plugin: wraps each text node that has kanji (outside code) in a <furigana> element, which
 * react-markdown renders with the component given for "furigana" (FuriganaText).
 */
export function rehypeFurigana() {
  const skip = new Set(['code', 'pre', 'furigana', 'rt', 'rp', 'ruby'])
  const walk = (node) => {
    if (!node.children || skip.has(node.tagName)) return
    node.children = node.children.map((child) => {
      if (child.type === 'text' && HAS_KANJI.test(child.value)) {
        return { type: 'element', tagName: 'furigana', properties: {}, children: [child] }
      }
      walk(child)
      return child
    })
  }
  return (tree) => walk(tree)
}
