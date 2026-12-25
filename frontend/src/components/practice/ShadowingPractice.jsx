// Shadowing sessions: a queue of sentences (from the vocabulary examples, or pasted), one after another,
// with the same shadowing panel and scores as the Vocabulary tab.

import { useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, LinearProgress, Paper, Stack, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import CloseIcon from '@mui/icons-material/Close'
import ReplayIcon from '@mui/icons-material/Replay'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import { getVocabulary } from '../../api/client'
import { allBest, readJson, scoreColor, writeJson } from '../../pronunciation'
import { stopSpeaking } from '../../speech'
import { FuriganaText, rubySx } from '../Furigana'
import ShadowPanel, { canShadow } from '../Shadowing'

const PREFS_KEY = 'shadowSession'
const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1']
const COUNTS = [5, 10, 20]

const SOURCES = [
  { key: 'weak', label: 'Weakest first', hint: 'Sentences you tried and scored under 90%' },
  { key: 'new', label: 'Not tried yet', hint: 'Example sentences you have never shadowed' },
  { key: 'all', label: 'All examples', hint: 'Every vocabulary example, shuffled' },
  { key: 'own', label: 'My own text', hint: 'Paste Japanese: a dialogue, an answer from Claude…' },
]

function shuffle(list) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Pasted text as sentences. */
function splitSentences(text) {
  return text
    .split(/(?<=[。！？!?])|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[\u3040-\u30ff\u3400-\u9fff]/.test(s))
    .map((ja, i) => ({ key: `own:${i}`, ja }))
}

/** The sentence with furigana, and the vocabulary word in it highlighted. */
function Sentence({ text, word }) {
  const at = word ? text.indexOf(word) : -1
  if (at === -1) return <FuriganaText text={text} />
  return (
    <>
      <FuriganaText text={text.slice(0, at)} />
      <Box component="span" sx={{ bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.dark', fontWeight: 700, borderRadius: 0.75, px: 0.4 }}>
        <FuriganaText text={word} />
      </Box>
      <FuriganaText text={text.slice(at + word.length)} />
    </>
  )
}

function Setup({ sentences, loading, onStart }) {
  const [prefs, setPrefs] = useState(() => ({
    source: 'weak',
    level: 'all',
    count: 10,
    ...readJson(PREFS_KEY, {}),
  }))
  const [own, setOwn] = useState('')
  const best = useMemo(allBest, [])

  const set = (key, value) => {
    if (value == null) return
    const next = { ...prefs, [key]: value }
    setPrefs(next)
    writeJson(PREFS_KEY, next)
  }

  const pools = useMemo(() => {
    const inLevel = sentences.filter((s) => prefs.level === 'all' || s.level === prefs.level)
    return {
      weak: inLevel.filter((s) => best[s.ja] != null && best[s.ja] < 90).sort((a, b) => best[a.ja] - best[b.ja]),
      new: inLevel.filter((s) => best[s.ja] == null),
      all: inLevel,
      own: splitSentences(own),
    }
  }, [sentences, prefs.level, best, own])

  // An empty choice (e.g. nothing weak yet) falls back to one that has sentences, without changing the saved choice.
  const [fallback, setFallback] = useState(null)
  useEffect(() => {
    if (loading || prefs.source === 'own' || pools[prefs.source].length) return setFallback(null)
    setFallback(['new', 'all'].find((k) => pools[k].length) ?? null)
  }, [loading, prefs.source, pools])
  const source = fallback ?? prefs.source
  const pool = pools[source]
  const queue = () => {
    if (source === 'own') return pool
    const list = source === 'weak' ? pool : shuffle(pool)
    return list.slice(0, prefs.count)
  }
  const size = source === 'own' ? pool.length : Math.min(pool.length, prefs.count)

  return (
    <Paper elevation={2} sx={{ borderRadius: 3, p: 3, maxWidth: 820, mx: 'auto' }}>
      <Typography variant="h6" fontWeight={700}>Shadowing session</Typography>
      <Typography color="text.secondary" sx={{ mb: 2.5 }}>
        Hear each sentence, say it, and see how close you were. Then go on to the next one.
      </Typography>

      <Typography variant="overline" color="text.secondary">Sentences</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.25, mb: 2.5 }}>
        {SOURCES.map((s) => {
          const selected = source === s.key
          const n = s.key === 'own' ? null : pools[s.key].length
          return (
            <Box
              key={s.key}
              role="radio"
              aria-checked={selected}
              tabIndex={0}
              onClick={() => set('source', s.key)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), set('source', s.key))}
              sx={{
                p: 1.5,
                borderRadius: 2,
                border: 2,
                cursor: 'pointer',
                borderColor: selected ? 'primary.main' : 'divider',
                bgcolor: selected ? (t) => alpha(t.palette.primary.main, 0.06) : 'transparent',
                '&:hover': { borderColor: selected ? 'primary.main' : 'text.disabled' },
                outline: 0,
                '&:focus-visible': { boxShadow: (t) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.3)}` },
              }}
            >
              <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography fontWeight={700}>{s.label}</Typography>
                {n != null && <Chip size="small" label={n} color={selected ? 'primary' : 'default'} />}
              </Stack>
              <Typography variant="body2" color="text.secondary">{s.hint}</Typography>
            </Box>
          )
        })}
      </Box>

      {source === 'own' ? (
        <TextField
          multiline
          minRows={4}
          fullWidth
          value={own}
          onChange={(e) => setOwn(e.target.value)}
          placeholder="例：すみません、駅はどこですか。まっすぐ行って、右に曲がってください。"
          helperText={own ? `${pool.length} sentence${pool.length === 1 ? '' : 's'}` : 'Each sentence becomes one step.'}
          sx={{ mb: 2.5, '& textarea': { fontSize: '1.1rem' } }}
        />
      ) : (
        <Stack direction="row" sx={{ gap: 3, flexWrap: 'wrap', mb: 2.5 }}>
          <Box>
            <Typography variant="overline" color="text.secondary" sx={{ display: 'block' }}>Level</Typography>
            <Stack direction="row" sx={{ gap: 0.75 }}>
              {['all', ...LEVELS].map((l) => (
                <Chip
                  key={l}
                  label={l === 'all' ? 'All' : l}
                  size="small"
                  color={prefs.level === l ? 'primary' : 'default'}
                  variant={prefs.level === l ? 'filled' : 'outlined'}
                  onClick={() => set('level', l)}
                />
              ))}
            </Stack>
          </Box>
          <Box>
            <Typography variant="overline" color="text.secondary" sx={{ display: 'block' }}>How many</Typography>
            <ToggleButtonGroup size="small" exclusive value={prefs.count} onChange={(_, v) => set('count', v)}>
              {COUNTS.map((c) => (
                <ToggleButton key={c} value={c} sx={{ px: 1.5, py: 0.25 }}>{c}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        </Stack>
      )}

      {loading ? (
        <CircularProgress size={24} />
      ) : (
        <Stack direction="row" sx={{ alignItems: 'center', gap: 2 }}>
          <Button
            variant="contained"
            size="large"
            startIcon={<PlayArrowIcon />}
            disabled={!size}
            onClick={() => onStart(queue())}
            sx={{ borderRadius: 5, px: 3 }}
          >
            Start {size ? `· ${size} sentence${size === 1 ? '' : 's'}` : ''}
          </Button>
          {!size && (
            <Typography variant="body2" color="text.secondary">
              {source === 'weak' ? 'No weak sentences yet. Try "Not tried yet" first.' : source === 'own' ? 'Paste some Japanese first.' : 'No sentences here yet.'}
            </Typography>
          )}
        </Stack>
      )}
    </Paper>
  )
}

function Session({ queue, onFinish, onQuit }) {
  const [index, setIndex] = useState(0)
  const [scores, setScores] = useState({}) // index -> best score in this session
  const [meaning, setMeaning] = useState(() => readJson('shadowShowMeaning', true))
  const item = queue[index]
  const last = index === queue.length - 1
  const scored = scores[index] != null

  const toggleMeaning = () => {
    setMeaning(!meaning)
    writeJson('shadowShowMeaning', !meaning)
  }

  const next = () => {
    stopSpeaking()
    if (last) onFinish(queue.map((s, i) => ({ ...s, score: scores[i] ?? null })))
    else setIndex(index + 1)
  }

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 2, mb: 1 }}>
        <Typography fontWeight={700}>
          Sentence {index + 1} <Typography component="span" color="text.secondary">of {queue.length}</Typography>
        </Typography>
        <Stack direction="row" sx={{ gap: 0.5, flex: 1, flexWrap: 'wrap' }}>
          {queue.map((_, i) => (
            <Box
              key={i}
              sx={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                bgcolor: scores[i] != null ? `${scoreColor(scores[i])}.main` : i === index ? 'primary.main' : 'action.disabledBackground',
                outline: i === index ? 2 : 0,
                outlineColor: 'primary.light',
                outlineOffset: 1,
              }}
            />
          ))}
        </Stack>
        <Button size="small" startIcon={meaning ? <VisibilityOffIcon /> : <VisibilityIcon />} onClick={toggleMeaning}>
          {meaning ? 'Hide meaning' : 'Show meaning'}
        </Button>
        <Button size="small" color="inherit" startIcon={<CloseIcon />} onClick={onQuit}>End</Button>
      </Stack>
      <LinearProgress variant="determinate" value={(100 * index) / queue.length} sx={{ mb: 2.5, borderRadius: 1 }} />

      <Paper elevation={2} sx={{ borderRadius: 3, p: 3 }}>
        {item.word && (
          <Stack direction="row" sx={{ gap: 1, mb: 1 }}>
            <Chip size="small" label={`${item.wordJa} · ${item.wordEn}`} />
            {item.level && <Chip size="small" variant="outlined" label={item.level} />}
          </Stack>
        )}
        <Typography sx={{ fontSize: '1.7rem', lineHeight: 2.2, ...rubySx }}>
          <Sentence text={item.ja} word={item.word} />
        </Typography>
        {meaning && (item.en || item.zh_tw) && (
          <Box sx={{ mt: 0.5 }}>
            {item.en && <Typography color="text.secondary">{item.en}</Typography>}
            {item.zh_tw && <Typography color="text.secondary">{item.zh_tw}</Typography>}
          </Box>
        )}

        <ShadowPanel
          key={index}
          text={item.ja}
          autoStart={index > 0}
          onScore={(score) => setScores((s) => ({ ...s, [index]: Math.max(s[index] ?? 0, score) }))}
        />

        <Stack direction="row" sx={{ justifyContent: 'flex-end', gap: 1, mt: 2 }}>
          {!scored && <Button color="inherit" onClick={next}>Skip</Button>}
          <Button
            variant={scored ? 'contained' : 'outlined'}
            endIcon={<ArrowForwardIcon />}
            onClick={next}
            sx={{ borderRadius: 5, px: 2.5 }}
          >
            {last ? 'Finish' : 'Next sentence'}
          </Button>
        </Stack>
      </Paper>
    </Box>
  )
}

function Summary({ results, onAgain, onNew }) {
  const tried = results.filter((r) => r.score != null)
  const avg = tried.length ? Math.round(tried.reduce((n, r) => n + r.score, 0) / tried.length) : null
  const weak = results.filter((r) => r.score == null || r.score < 75)

  return (
    <Paper elevation={2} sx={{ borderRadius: 3, p: 3, maxWidth: 900, mx: 'auto' }}>
      <Stack direction="row" sx={{ alignItems: 'baseline', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Typography variant="h6" fontWeight={700}>Session done</Typography>
        {avg != null && (
          <Typography color={`${scoreColor(avg)}.main`} fontWeight={700} fontSize="1.3rem">
            Average {avg}%
          </Typography>
        )}
        <Typography color="text.secondary">
          {tried.length} of {results.length} sentences practiced
        </Typography>
      </Stack>

      {results.map((r, i) => (
        <Stack key={i} direction="row" sx={{ alignItems: 'center', gap: 2, py: 1, borderTop: 1, borderColor: 'divider' }}>
          <Typography sx={{ flex: 1, fontSize: '1.1rem', lineHeight: 2, ...rubySx }}>
            <FuriganaText text={r.ja} />
          </Typography>
          {r.score != null ? (
            <Chip label={`${r.score}%`} color={scoreColor(r.score)} sx={{ fontWeight: 700, minWidth: 64 }} />
          ) : (
            <Chip label="skipped" variant="outlined" sx={{ minWidth: 64 }} />
          )}
        </Stack>
      ))}

      <Stack direction="row" sx={{ gap: 1.5, mt: 2.5, flexWrap: 'wrap' }}>
        {weak.length > 0 && (
          <Button variant="contained" startIcon={<ReplayIcon />} onClick={() => onAgain(weak)} sx={{ borderRadius: 5 }}>
            Again with the {weak.length} under 75%
          </Button>
        )}
        <Button variant={weak.length ? 'outlined' : 'contained'} onClick={onNew} sx={{ borderRadius: 5 }}>
          New session
        </Button>
      </Stack>
    </Paper>
  )
}

export default function ShadowingPractice() {
  const [sentences, setSentences] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [queue, setQueue] = useState(null)
  const [results, setResults] = useState(null)
  const [run, setRun] = useState(0) // a new session remounts its steps

  useEffect(() => {
    getVocabulary()
      .then(({ data }) =>
        setSentences(
          data.flatMap((w) =>
            (w.examples ?? []).map((ex, i) => ({
              key: `${w.id}:${i}`,
              ...ex,
              wordJa: w.japanese,
              wordEn: w.english,
              level: w.level,
            })),
          ),
        ),
      )
      .catch(() => setError("Couldn't load the vocabulary examples."))
      .finally(() => setLoading(false))
    return stopSpeaking
  }, [])

  if (!canShadow()) {
    return <Alert severity="info">Shadowing needs speech recognition: open the app in Chrome or Edge.</Alert>
  }

  const start = (list) => {
    setResults(null)
    setQueue(list)
    setRun((n) => n + 1)
  }

  return (
    <>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {results ? (
        <Summary results={results} onAgain={(list) => start(list.map(({ score, ...s }) => s))} onNew={() => setResults(null)} />
      ) : queue ? (
        <Session
          key={run}
          queue={queue}
          onFinish={(r) => (setQueue(null), setResults(r))}
          onQuit={() => (stopSpeaking(), setQueue(null))}
        />
      ) : (
        <Setup sentences={sentences} loading={loading} onStart={start} />
      )}
    </>
  )
}
