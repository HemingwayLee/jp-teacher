// Checking spoken Japanese, shared by shadowing (Vocabulary and Practice tabs) and pattern drills.
//
// Speech recognition writes down what the learner said; the server turns texts into hiragana readings (MeCab),
// and they are compared sound by sound, so 橋 / はし or 行く / いく still count as right.

import { getReadings } from './api/client'

export const PASS = 85 // a drill answer scoring at least this counts as right

export function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback
  } catch {
    return fallback
  }
}

export function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // not remembered
  }
}

// ---------- Best shadowing score per sentence ----------

const BEST_KEY = 'shadowBest' // sentence -> best score

export const getBest = (text) => readJson(BEST_KEY, {})[text] ?? null
export const allBest = () => readJson(BEST_KEY, {})

/** Saves the score if it beats the best; returns whether it did. */
export function saveBest(text, score) {
  const all = readJson(BEST_KEY, {})
  if ((all[text] ?? -1) >= score) return false
  all[text] = score
  writeJson(BEST_KEY, all)
  return true
}

// ---------- Comparing by sound ----------

// Sounds that recognition and dictionaries spell either way.
const SAME_SOUND = { ぢ: 'じ', づ: 'ず', ゔ: 'ぶ' }

function chars(tokens) {
  const out = []
  tokens.forEach(([, reading], tok) => {
    for (const c of reading) out.push({ c: SAME_SOUND[c] ?? c, tok })
  })
  return out
}

/**
 * Compare two texts given as [[surface, reading], ...]: longest common subsequence over the readings, then
 * each word marked ok / partial / missed (null for punctuation). Score 0-100.
 */
export function compare(original, said) {
  const a = chars(original)
  const b = chars(said)
  const n = a.length
  const m = b.length
  const w = m + 1
  const dp = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i].c === b[j].c ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    }
  }
  const hitA = new Array(n).fill(false)
  const hitB = new Array(m).fill(false)
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i].c === b[j].c) {
      hitA[i++] = true
      hitB[j++] = true
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++
    else j++
  }

  const mark = (tokens, list, hits) => {
    const total = tokens.map(() => 0)
    const hit = tokens.map(() => 0)
    list.forEach(({ tok }, k) => {
      total[tok] += 1
      if (hits[k]) hit[tok] += 1
    })
    return tokens.map(([surface, reading], t) => ({
      surface,
      reading,
      status: !total[t] ? null : hit[t] === total[t] ? 'ok' : hit[t] === 0 ? 'missed' : 'partial',
    }))
  }

  return {
    score: n + m ? Math.round((200 * dp[0]) / (n + m)) : 0,
    original: mark(original, a, hitA),
    said: mark(said, b, hitB),
  }
}

/** What was said, checked against a sentence and its other correct forms: the closest one wins. */
export async function check(answers, said) {
  const { data } = await getReadings([...answers, said])
  const spoken = data.results[answers.length]
  let best = null
  answers.forEach((_, i) => {
    const r = compare(data.results[i], spoken)
    if (!best || r.score > best.score) best = { ...r, answer: answers[i] }
  })
  return best
}

export function verdict(score) {
  if (score >= 90) return { text: '素晴らしい！ Excellent', color: 'success' }
  if (score >= 75) return { text: 'いいね！ Almost there', color: 'success' }
  if (score >= 50) return { text: 'Good try. もう一度！', color: 'warning' }
  return { text: 'Keep practicing. がんばって！', color: 'error' }
}

export const scoreColor = (score) => (score >= 75 ? 'success' : score >= 50 ? 'warning' : 'error')

/** A short beep: "your turn". */
export function beep(freq = 880) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0.15, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.15)
    osc.onended = () => ctx.close()
  } catch {
    // no sound, no problem
  }
}
