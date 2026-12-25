// The text read from the image, one row per line, numbered like the boxes on the image.
//
// Each Japanese line has EN / 中 toggles that open its translation right under it; the EN / 中文 buttons at
// the top open or close that language under every line. All lines of a language are translated together in
// one request (so each line has the others as context) the first time any of them is opened, and kept for
// this result. Translations stay in this tab: nothing goes to the Translate tab or its history.
//
// Under each line, its JLPT words (N5-N1) as small chips; clicking one asks to add it to the Vocabulary tab.

import { useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, IconButton, Paper, Snackbar, Stack, Tooltip, Typography,
} from '@mui/material'
import { useNavigate } from 'react-router-dom'
import { alpha } from '@mui/material/styles'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DownloadIcon from '@mui/icons-material/Download'
import StopCircleIcon from '@mui/icons-material/StopCircle'
import TranslateIcon from '@mui/icons-material/Translate'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import SpeedIcon from '@mui/icons-material/Speed'
import { translateLines } from '../../api/ocr'
import { canSpeak, speak, stopSpeaking } from '../../speech'
import { FuriganaText, rubySx } from '../Furigana'
import { confidenceLevel } from './confidence'
import { AddWordDialog, LineWords, WordsControl, useOcrWords } from './OcrWords'

const SHOW_PCT_KEY = 'ocrShowConfidence'

const LEVELS = {
  high: { color: 'success.main', note: 'read reliably' },
  mid: { color: 'warning.main', note: 'worth checking' },
  low: { color: 'error.main', note: 'probably misread somewhere' },
}

/** The line number, with a tiny meter under it for the confidence (or the number itself, when asked for). */
function LineNumber({ n, confidence, showPct }) {
  const level = confidenceLevel(confidence)
  const pct = confidence * 100
  return (
    <Tooltip title={`Confidence ${pct.toFixed(1)}% · ${LEVELS[level].note}`} placement="left">
      <Box sx={{ width: 30, flexShrink: 0, textAlign: 'center', cursor: 'default' }}>
        <Typography
          variant="body2"
          sx={{ lineHeight: 1.2, color: level === 'high' ? 'text.secondary' : LEVELS[level].color, fontWeight: level === 'high' ? 400 : 700 }}
        >
          {n}
        </Typography>
        {showPct ? (
          <Typography sx={{ fontSize: '0.62rem', lineHeight: 1.3, fontWeight: 700, color: LEVELS[level].color }}>
            {pct >= 99.95 ? '100' : pct.toFixed(pct >= 99 ? 1 : 0)}%
          </Typography>
        ) : (
          <Box sx={{ mx: 'auto', mt: 0.4, width: 22, height: 3, borderRadius: 2, bgcolor: 'action.hover', overflow: 'hidden' }}>
            <Box sx={{ width: `${pct}%`, height: '100%', bgcolor: LEVELS[level].color, opacity: level === 'high' ? 0.55 : 1 }} />
          </Box>
        )}
      </Box>
    </Tooltip>
  )
}
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/

const LANGS = [
  { lang: 'en', short: 'EN', label: 'EN', name: 'English', speech: 'en-US', color: '#1565c0' },
  { lang: 'zh-TW', short: '中', label: '中文', name: '繁體中文', speech: 'zh-TW', color: '#e65100' },
]

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

/** Translations saved with the history entry ({lang: {"line": text}}) as the starting state. */
const initial = (saved) => ({
  texts: Object.fromEntries(
    Object.entries(saved ?? {}).map(([lang, byLine]) => [lang, Object.fromEntries(Object.entries(byLine).map(([i, t]) => [Number(i), t]))]),
  ),
  open: { en: new Set(), 'zh-TW': new Set() },
  loading: {},
  errors: {},
})

/** Line-by-line translations for this result's lines. */
function useLineTranslations(lines, jaLines, entryId, saved, onTranslated) {
  const [state, setState] = useState(() => initial(saved))
  const requests = useRef({}) // lang -> AbortController

  // A new result (another image, Read text again, or one from the history) starts over.
  useEffect(() => {
    setState(initial(saved))
    return () => Object.values(requests.current).forEach((c) => c.abort())
  }, [lines]) // eslint-disable-line react-hooks/exhaustive-deps

  const fetchAll = async (lang) => {
    if (state.texts[lang] || state.loading[lang]) return
    const controller = new AbortController()
    requests.current[lang] = controller
    setState((s) => ({ ...s, loading: { ...s.loading, [lang]: true }, errors: { ...s.errors, [lang]: null } }))
    try {
      const translated = await translateLines(jaLines.map((i) => lines[i].text), lang, controller.signal, {
        entryId,
        lines: jaLines,
      })
      const byLine = Object.fromEntries(jaLines.map((line, k) => [line, translated[k]]))
      setState((s) => ({ ...s, texts: { ...s.texts, [lang]: byLine }, loading: { ...s.loading, [lang]: false } }))
      onTranslated?.(lang)
    } catch (e) {
      if (controller.signal.aborted) return
      setState((s) => ({
        ...s,
        loading: { ...s.loading, [lang]: false },
        errors: { ...s.errors, [lang]: e.message || 'Translation failed. Try again.' },
      }))
    }
  }

  const setOpen = (lang, next) => setState((s) => ({ ...s, open: { ...s.open, [lang]: next } }))

  /** Show or hide one line's translation. */
  const toggleLine = (lang, i) => {
    const next = new Set(state.open[lang])
    if (next.has(i)) next.delete(i)
    else next.add(i)
    setOpen(lang, next)
    if (next.has(i)) fetchAll(lang)
  }

  /** Show the translation under every line, or hide them all if they're all shown. */
  const toggleAll = (lang) => {
    if (allOpen(lang)) return setOpen(lang, new Set())
    setOpen(lang, new Set(jaLines))
    fetchAll(lang)
  }

  const allOpen = (lang) => jaLines.length > 0 && jaLines.every((i) => state.open[lang].has(i))

  const retry = (lang) => {
    setState((s) => ({ ...s, errors: { ...s.errors, [lang]: null } }))
    fetchAll(lang)
  }

  return { ...state, toggleLine, toggleAll, allOpen, retry }
}

function LineTranslation({ meta, text, loading, error, speaking, onSpeak, onCopy, onRetry }) {
  return (
    <Stack
      direction="row"
      sx={{
        alignItems: 'flex-start',
        gap: 1,
        mt: 0.25,
        mb: 0.5,
        ml: '38px', // under the text, past the line number
        pl: 1,
        py: 0.25,
        borderLeft: 3,
        borderColor: meta.color,
        bgcolor: alpha(meta.color, 0.05),
        borderRadius: '0 6px 6px 0',
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 800, color: meta.color, minWidth: 18, pt: 0.4 }}>
        {meta.short}
      </Typography>
      <Box sx={{ flex: 1, minWidth: 0, py: 0.25 }}>
        {loading ? (
          <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
            <CircularProgress size={12} sx={{ color: meta.color }} />
            <Typography variant="body2" color="text.secondary">Translating…</Typography>
          </Stack>
        ) : error ? (
          <Typography variant="body2" color="error">
            {error}{' '}
            <Button size="small" onClick={onRetry} sx={{ minWidth: 0, p: 0, verticalAlign: 'baseline' }}>Retry</Button>
          </Typography>
        ) : (
          // No furigana: Chinese uses kanji too, and Japanese readings over it would be wrong.
          <Typography variant="body2" sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}>{text}</Typography>
        )}
      </Box>
      {text && !loading && (
        <>
          {canSpeak() && (
            <IconButton size="small" aria-label={`Listen (${meta.name})`} onClick={onSpeak} sx={{ p: 0.25 }}>
              {speaking ? <StopCircleIcon sx={{ fontSize: 15 }} color="primary" /> : <VolumeUpIcon sx={{ fontSize: 15 }} />}
            </IconButton>
          )}
          <IconButton size="small" aria-label={`Copy (${meta.name})`} onClick={onCopy} sx={{ p: 0.25 }}>
            <ContentCopyIcon sx={{ fontSize: 14 }} />
          </IconButton>
        </>
      )}
    </Stack>
  )
}

export default function TextResults({ data, fileName, active, onActiveChange, onCopy, entryId, savedTranslations, onTranslated }) {
  const listRef = useRef(null)
  const [speaking, setSpeaking] = useState(null) // what is being read aloud: 'all', a line index, or "lang:index"
  const { results: lines, hidden_count: hidden, elapsed_ms: elapsed } = data
  const allText = lines.map((line) => line.text).join('\n')
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'text'
  const jaLines = lines.flatMap((line, i) => (JAPANESE.test(line.text) ? [i] : []))
  const tr = useLineTranslations(lines, jaLines, entryId, savedTranslations, onTranslated)
  const [showPct, setShowPct] = useState(() => localStorage.getItem(SHOW_PCT_KEY) === 'true')
  const doubtful = lines.flatMap((line, i) => (confidenceLevel(line.confidence) !== 'high' ? [i] : []))
  const average = lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length
  const vocab = useOcrWords(lines)
  const [pick, setPick] = useState(null) // {word, line}: the word chip clicked
  const [added, setAdded] = useState(null) // the word just added, for the snackbar
  const navigate = useNavigate()

  const togglePct = () => {
    setShowPct(!showPct)
    localStorage.setItem(SHOW_PCT_KEY, String(!showPct))
  }

  // "N to check": each click highlights the next unsure line (and its box), scrolling to it.
  const nextDoubtful = () => {
    const after = doubtful.find((i) => active === null || i > active)
    onActiveChange(after ?? doubtful[0])
  }

  useEffect(() => stopSpeaking, [])

  // Bring the line into view when its box is hovered. Scrolls only the list.
  useEffect(() => {
    const list = listRef.current
    const row = active === null ? null : list?.children[active]
    if (!list || !row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
    }
  }, [active])

  const say = (key, text, lang = 'ja-JP') => {
    if (speaking === key) {
      stopSpeaking()
      setSpeaking(null)
      return
    }
    speak(text, { lang, onStart: () => setSpeaking(key), onEnd: () => setSpeaking(null) })
  }

  if (lines.length === 0) {
    return (
      <Alert severity="info">
        {hidden > 0
          ? "There seems to be text here, but it's too unclear to read. Try a sharper or larger image."
          : 'No text found in this image.'}
      </Alert>
    )
  }

  return (
    <Paper variant="outlined" sx={{ borderRadius: 2 }}>
      <Box sx={{ p: 1.5, borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" sx={{ alignItems: 'baseline', gap: 1, mb: 1 }}>
          <Typography variant="subtitle1" component="h2" fontWeight={600}>
            Text
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            {lines.length} {lines.length === 1 ? 'line' : 'lines'} · {(elapsed / 1000).toFixed(2)} s
          </Typography>
          {doubtful.length > 0 && (
            <Tooltip title="Lines the model is less than 90% sure of. Click to go through them.">
              <Chip
                label={`${doubtful.length} to check`}
                size="small"
                color="warning"
                variant="outlined"
                onClick={nextDoubtful}
                sx={{ height: 22, alignSelf: 'center' }}
              />
            </Tooltip>
          )}
          {jaLines.length > 0 && <WordsControl vocab={vocab} />}
          <Tooltip title={showPct ? 'Hide confidence numbers' : 'Show confidence numbers'}>
            <Chip
              label={`${(average * 100).toFixed(average >= 0.995 ? 0 : 1)}%`}
              size="small"
              aria-pressed={showPct}
              onClick={togglePct}
              variant={showPct ? 'filled' : 'outlined'}
              icon={<SpeedIcon sx={{ fontSize: 15 }} />}
              sx={{ height: 22, alignSelf: 'center', color: 'text.secondary', '& .MuiChip-icon': { color: 'inherit' } }}
            />
          </Tooltip>
        </Stack>
        <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button variant="outlined" size="small" startIcon={<ContentCopyIcon />} onClick={() => onCopy(allText)}>
            Copy all
          </Button>
          {jaLines.length > 0 && (
            <>
              {LANGS.map((meta) => {
                const on = tr.allOpen(meta.lang)
                return (
                  <Tooltip key={meta.lang} title={on ? `Hide ${meta.name} under every line` : `Show ${meta.name} under every line`}>
                    <Button
                      size="small"
                      variant={on ? 'contained' : 'outlined'}
                      aria-pressed={on}
                      onClick={() => tr.toggleAll(meta.lang)}
                      startIcon={tr.loading[meta.lang] ? <CircularProgress size={14} color="inherit" /> : <TranslateIcon />}
                      sx={{
                        textTransform: 'none',
                        minWidth: 0,
                        ...(on
                          ? { bgcolor: meta.color, '&:hover': { bgcolor: alpha(meta.color, 0.85) } }
                          : { color: meta.color, borderColor: alpha(meta.color, 0.5) }),
                      }}
                    >
                      {meta.label}
                    </Button>
                  </Tooltip>
                )
              })}
              {canSpeak() && (
                <Button
                  size="small"
                  startIcon={speaking === 'all' ? <StopCircleIcon /> : <VolumeUpIcon />}
                  onClick={() => say('all', lines.map((l) => l.text).join('。'))}
                >
                  {speaking === 'all' ? 'Stop' : 'Listen'}
                </Button>
              )}
            </>
          )}
          <Button
            size="small"
            color="inherit"
            startIcon={<DownloadIcon />}
            onClick={() => download(`${baseName}.txt`, allText + '\n', 'text/plain;charset=utf-8')}
          >
            TXT
          </Button>
          <Button
            size="small"
            color="inherit"
            startIcon={<DownloadIcon />}
            onClick={() => download(`${baseName}.json`, JSON.stringify(lines, null, 2), 'application/json')}
          >
            JSON
          </Button>
        </Stack>
      </Box>

      <Box
        component="ul"
        ref={listRef}
        onMouseLeave={() => onActiveChange(null)}
        sx={{ position: 'relative', listStyle: 'none', m: 0, p: 0, maxHeight: '65vh', overflow: 'auto' }}
      >
        {lines.map((line, i) => {
          const japanese = JAPANESE.test(line.text)
          return (
            <Box
              component="li"
              key={i}
              onMouseEnter={() => onActiveChange(i)}
              onFocus={() => onActiveChange(i)}
              sx={{ px: 1.5, py: 0.5, borderBottom: 1, borderColor: 'divider', bgcolor: i === active ? 'action.selected' : undefined }}
            >
              <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                <LineNumber n={i + 1} confidence={line.confidence} showPct={showPct} />
                <Typography sx={{ flex: 1, overflowWrap: 'anywhere', fontSize: '1.1rem', lineHeight: 2, ...rubySx }}>
                  <FuriganaText text={line.text} />
                </Typography>
                {japanese &&
                  LANGS.map((meta) => {
                    const on = tr.open[meta.lang].has(i)
                    return (
                      <Tooltip key={meta.lang} title={on ? `Hide ${meta.name}` : `Show ${meta.name}`}>
                        <Chip
                          label={meta.short}
                          size="small"
                          clickable
                          aria-pressed={on}
                          onClick={() => tr.toggleLine(meta.lang, i)}
                          variant={on ? 'filled' : 'outlined'}
                          sx={{
                            height: 22,
                            minWidth: 30,
                            fontWeight: 700,
                            '& .MuiChip-label': { px: 0.75 },
                            ...(on
                              ? { bgcolor: meta.color, color: '#fff', '&:hover': { bgcolor: alpha(meta.color, 0.85) } }
                              : { color: meta.color, borderColor: alpha(meta.color, 0.45) }),
                          }}
                        />
                      </Tooltip>
                    )
                  })}
                {canSpeak() && japanese && (
                  <Tooltip title={speaking === i ? 'Stop' : 'Listen'}>
                    <IconButton size="small" aria-label={`Listen to line ${i + 1}`} onClick={() => say(i, line.text)}>
                      {speaking === i ? <StopCircleIcon fontSize="inherit" color="primary" /> : <VolumeUpIcon fontSize="inherit" />}
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip title="Copy line">
                  <IconButton size="small" aria-label={`Copy line ${i + 1}`} onClick={() => onCopy(line.text)}>
                    <ContentCopyIcon fontSize="inherit" />
                  </IconButton>
                </Tooltip>
              </Stack>

              {japanese && (
                <LineWords words={vocab.words?.[i]} vocab={vocab} onPick={(word) => setPick({ word, line: line.text })} />
              )}

              {japanese &&
                LANGS.map((meta) => {
                  const text = tr.texts[meta.lang]?.[i]
                  const key = `${meta.lang}:${i}`
                  return (
                    <Collapse key={meta.lang} in={tr.open[meta.lang].has(i)} timeout={180} unmountOnExit>
                      <LineTranslation
                        meta={meta}
                        text={text}
                        loading={!!tr.loading[meta.lang]}
                        error={tr.errors[meta.lang]}
                        speaking={speaking === key}
                        onSpeak={() => say(key, text, meta.speech)}
                        onCopy={() => onCopy(text)}
                        onRetry={() => tr.retry(meta.lang)}
                      />
                    </Collapse>
                  )
                })}
            </Box>
          )
        })}
      </Box>
      {hidden > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
          {hidden} unclear {hidden === 1 ? 'line' : 'lines'} hidden. A sharper or larger image may help.
        </Typography>
      )}

      <AddWordDialog
        pick={pick}
        vocab={vocab}
        onClose={() => setPick(null)}
        onAdded={(word) => {
          setPick(null)
          setAdded(word)
        }}
      />
      <Snackbar
        open={added !== null}
        autoHideDuration={4000}
        onClose={() => setAdded(null)}
        message={`Added ${added ?? ''} to Vocabulary`}
        action={
          <Button color="secondary" size="small" onClick={() => navigate('/vocabulary')}>
            Open
          </Button>
        }
      />
    </Paper>
  )
}
