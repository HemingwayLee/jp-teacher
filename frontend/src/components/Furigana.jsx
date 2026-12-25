import { useEffect, useState } from 'react'
import { Box, FormControlLabel, Switch } from '@mui/material'
import { HAS_KANJI, cachedReadings, loadReadings, setFuriganaEnabled, useFuriganaEnabled } from '../furigana'

/** Ruby styling: small readings over the kanji. Put on a container of FuriganaText. */
export const rubySx = {
  // center: a reading longer than its kanji overhangs a little instead of spreading the kanji apart (勉 強)
  '& ruby': { rubyPosition: 'over', rubyAlign: 'center' },
  '& rt': { fontSize: '0.55em', color: 'text.secondary', fontWeight: 400, userSelect: 'none' },
}

/** `text` with furigana over its kanji (when furigana is on). Plain text until the readings arrive. */
export function FuriganaText({ text }) {
  const on = useFuriganaEnabled()
  const wanted = on && HAS_KANJI.test(text)
  const [, setLoaded] = useState(0) // re-render once this text's readings are in the cache
  const segments = wanted ? cachedReadings(text) : null

  useEffect(() => {
    if (!wanted || cachedReadings(text)) return undefined
    let stale = false
    loadReadings(text).then(() => !stale && setLoaded((n) => n + 1))
    return () => {
      stale = true
    }
  }, [text, wanted])

  if (!wanted || !segments) return text
  return segments.map(([part, reading], i) =>
    reading ? (
      <ruby key={i}>
        {part}
        <rp>(</rp>
        <rt>{reading}</rt>
        <rp>)</rp>
      </ruby>
    ) : (
      part
    )
  )
}

/** For react-markdown's `components`: renders the <furigana> elements made by rehypeFurigana. */
export function MarkdownFurigana({ children }) {
  return <FuriganaText text={String(children ?? '')} />
}

/** The ふりがな on/off switch (in the app bar). */
export function FuriganaSwitch() {
  const on = useFuriganaEnabled()
  return (
    <Box sx={{ ml: 'auto' }}>
      <FormControlLabel
        control={<Switch checked={on} onChange={(e) => setFuriganaEnabled(e.target.checked)} color="default" />}
        label="ふりがな"
        sx={{ mr: 0 }}
      />
    </Box>
  )
}
