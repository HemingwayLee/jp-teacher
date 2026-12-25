import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, InputAdornment, InputBase, Paper, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import AddIcon from '@mui/icons-material/Add'
import AutorenewIcon from '@mui/icons-material/Autorenew'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import UnfoldLessIcon from '@mui/icons-material/UnfoldLess'
import UnfoldMoreIcon from '@mui/icons-material/UnfoldMore'
import SearchIcon from '@mui/icons-material/Search'
import StopCircleIcon from '@mui/icons-material/StopCircle'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import RecordVoiceOverIcon from '@mui/icons-material/RecordVoiceOver'
import { addVocabulary, deleteVocabulary, generateExamples, getVocabulary } from '../api/client'
import { canSpeak, speak, stopSpeaking } from '../speech'
import { FuriganaText, rubySx } from './Furigana'
import ShadowPanel, { canShadow, getBest } from './Shadowing'

const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1']
const LEVEL_COLORS = { N5: 'success', N4: 'info', N3: 'primary', N2: 'warning', N1: 'error' }
const SHOW_KEY = 'vocabTranslations'
const HIDDEN_KEY = 'vocabHiddenExamples' // ids of words whose examples are folded away
const PARALLEL_GENERATIONS = 2 // words whose examples are written at the same time

const TRANSLATIONS = [
  { key: 'en', label: 'EN' },
  { key: 'zh_tw', label: '繁中' },
]

function readHidden() {
  try {
    const saved = JSON.parse(localStorage.getItem(HIDDEN_KEY))
    if (Array.isArray(saved)) return new Set(saved)
  } catch {
    // fall through
  }
  return new Set()
}

function readShown() {
  try {
    const saved = JSON.parse(localStorage.getItem(SHOW_KEY))
    if (Array.isArray(saved)) return saved
  } catch {
    // fall through
  }
  return ['en', 'zh_tw']
}

/** The sentence with furigana, and the vocabulary word in it highlighted. */
function Sentence({ text, word }) {
  const at = word ? text.indexOf(word) : -1
  if (at === -1) return <FuriganaText text={text} />
  return (
    <>
      <FuriganaText text={text.slice(0, at)} />
      <Box
        component="span"
        sx={{
          bgcolor: (t) => alpha(t.palette.primary.main, 0.12),
          color: 'primary.dark',
          fontWeight: 700,
          borderRadius: 0.75,
          px: 0.4,
        }}
      >
        <FuriganaText text={word} />
      </Box>
      <FuriganaText text={text.slice(at + word.length)} />
    </>
  )
}

function Example({ n, example, shown, speaking, onSpeak, shadowing, onShadow }) {
  const [best, setBest] = useState(() => getBest(example.ja))
  return (
    <Stack direction="row" sx={{ gap: 1.5, py: 1.25, '& + &': { borderTop: 1, borderColor: 'divider' } }}>
      <Typography sx={{ color: 'text.disabled', fontWeight: 700, minWidth: 18, pt: 0.9 }}>{n}</Typography>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: '1.15rem', lineHeight: 2.1, ...rubySx }}>
          <Sentence text={example.ja} word={example.word} />
        </Typography>
        {TRANSLATIONS.filter((t) => shown.includes(t.key) && example[t.key]).map((t) => (
          <Stack key={t.key} direction="row" sx={{ gap: 1, alignItems: 'baseline', mt: 0.25 }}>
            <Typography
              variant="caption"
              sx={{ fontWeight: 700, color: 'text.disabled', minWidth: 30, flexShrink: 0 }}
            >
              {t.label}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {example[t.key]}
            </Typography>
          </Stack>
        ))}
        {shadowing && (
          <ShadowPanel
            text={example.ja}
            onClose={onShadow}
            onScore={(score) => setBest((b) => Math.max(b ?? 0, score))}
          />
        )}
      </Box>
      <Stack sx={{ alignSelf: 'flex-start', alignItems: 'center', mt: 0.5 }}>
        {canSpeak() && (
          <Tooltip title={speaking ? 'Stop' : 'Listen'}>
            <IconButton size="small" onClick={onSpeak} sx={{ color: speaking ? 'primary.main' : 'text.disabled' }}>
              {speaking ? <StopCircleIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
        )}
        {canSpeak() && canShadow() && (
          <Tooltip title={shadowing ? 'Close shadowing' : `影子跟讀 Shadowing: say it and compare${best != null ? ` (best ${best}%)` : ''}`}>
            <IconButton
              size="small"
              onClick={onShadow}
              aria-pressed={shadowing}
              sx={{
                color: shadowing ? 'secondary.contrastText' : 'text.disabled',
                bgcolor: shadowing ? 'secondary.main' : 'transparent',
                '&:hover': { bgcolor: shadowing ? 'secondary.dark' : 'action.hover' },
              }}
            >
              <RecordVoiceOverIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        {best != null && !shadowing && (
          <Typography
            variant="caption"
            sx={{ fontWeight: 700, lineHeight: 1, color: best >= 75 ? 'success.main' : best >= 50 ? 'warning.main' : 'error.main' }}
          >
            {best}%
          </Typography>
        )}
      </Stack>
    </Stack>
  )
}

function WordCard({ word, open, onToggle, generating, error, shown, speakingKey, onSpeak, shadowKey, onShadow, onRegenerate, onDelete }) {
  const examples = word.examples ?? []
  const stop = (e) => e.stopPropagation() // buttons in the header don't fold the card
  return (
    <Paper elevation={2} sx={{ borderRadius: 3, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {/* The word */}
      {/* Clicking the header shows or hides the examples. */}
      <Stack
        direction="row"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), onToggle())}
        sx={{
          alignItems: 'center',
          gap: 2,
          px: 2.5,
          py: 1.75,
          borderBottom: open ? 1 : 0,
          borderColor: 'divider',
          bgcolor: 'action.hover',
          cursor: 'pointer',
          userSelect: 'none',
          '&:hover': { bgcolor: 'action.selected' },
          outline: 0,
          '&:focus-visible': { boxShadow: (t) => `inset 0 0 0 2px ${t.palette.primary.main}` },
        }}
      >
        <Typography sx={{ fontSize: '2rem', fontWeight: 700, lineHeight: 1.6, ...rubySx }}>
          <FuriganaText text={word.japanese} />
        </Typography>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography fontWeight={600} noWrap>
            {word.english}
          </Typography>
          {word.reading && (
            <Typography variant="body2" color="text.secondary" noWrap>
              {word.reading}
            </Typography>
          )}
        </Box>
        <Chip label={word.level} color={LEVEL_COLORS[word.level] || 'default'} size="small" />
        <Tooltip title="Write new example sentences">
          <span onClick={stop}>
            <IconButton size="small" onClick={onRegenerate} disabled={generating}>
              <AutorenewIcon
                fontSize="small"
                sx={generating ? { animation: 'spin 1s linear infinite', '@keyframes spin': { to: { transform: 'rotate(360deg)' } } } : undefined}
              />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Delete word">
          <IconButton size="small" onClick={(e) => (stop(e), onDelete())}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={open ? 'Hide examples' : `Show ${examples.length || 3} examples`}>
          <IconButton size="small" onClick={(e) => (stop(e), onToggle())} aria-label={open ? 'Hide examples' : 'Show examples'}>
            <ExpandMoreIcon
              fontSize="small"
              sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 200ms' }}
            />
          </IconButton>
        </Tooltip>
      </Stack>

      {/* Its examples */}
      <Collapse in={open} timeout={200}>
      <Box sx={{ px: 2.5, py: 0.75 }}>
        {error ? (
          <Alert
            severity="error"
            sx={{ my: 1.5 }}
            action={<Button color="inherit" size="small" onClick={onRegenerate}>Retry</Button>}
          >
            {error}
          </Alert>
        ) : generating && examples.length === 0 ? (
          [0, 1, 2].map((i) => (
            <Box key={i} sx={{ py: 1.25 }}>
              <Skeleton width="85%" height={32} />
              <Skeleton width="60%" />
            </Box>
          ))
        ) : (
          <Box sx={{ opacity: generating ? 0.45 : 1, transition: 'opacity 150ms' }}>
            {examples.map((ex, i) => (
              <Example
                key={`${i}-${ex.ja}`}
                n={i + 1}
                example={ex}
                shown={shown}
                speaking={speakingKey === `${word.id}:${i}`}
                onSpeak={() => onSpeak(`${word.id}:${i}`, ex.ja)}
                shadowing={shadowKey === `${word.id}:${i}`}
                onShadow={() => onShadow(`${word.id}:${i}`)}
              />
            ))}
          </Box>
        )}
      </Box>
      </Collapse>
    </Paper>
  )
}

export default function Vocabulary() {
  const [words, setWords] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [generating, setGenerating] = useState({}) // word id -> true while its examples are written
  const [errors, setErrors] = useState({}) // word id -> message
  const [shown, setShown] = useState(readShown) // which translations to show under each sentence
  const [hidden, setHidden] = useState(readHidden) // words whose examples are folded away
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('all')
  const [speakingKey, setSpeakingKey] = useState(null)
  const [shadowKey, setShadowKey] = useState(null) // the one example being practiced (one microphone)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ japanese: '', reading: '', english: '', level: 'N5' })
  const [saving, setSaving] = useState(false)
  const queueRef = useRef([]) // word ids waiting for examples
  const startedRef = useRef(new Set()) // so each word is only queued once (React may run effects twice)
  const runningRef = useRef(0)

  useEffect(() => {
    getVocabulary()
      .then(({ data }) => setWords(data))
      .catch(() => setLoadError("Couldn't load the vocabulary."))
      .finally(() => setLoading(false))
    return stopSpeaking
  }, [])

  const generate = async (id) => {
    setGenerating((g) => ({ ...g, [id]: true }))
    setErrors((e) => ({ ...e, [id]: null }))
    try {
      const { data } = await generateExamples(id)
      setWords((list) => list.map((w) => (w.id === id ? data : w)))
    } catch (e) {
      setErrors((errs) => ({ ...errs, [id]: e.response?.data?.detail || "Couldn't write example sentences." }))
    } finally {
      setGenerating((g) => ({ ...g, [id]: false }))
    }
  }

  const pump = () => {
    while (runningRef.current < PARALLEL_GENERATIONS && queueRef.current.length) {
      const id = queueRef.current.shift()
      runningRef.current += 1
      generate(id).finally(() => {
        runningRef.current -= 1
        pump()
      })
    }
  }

  // Words without examples (new, or from before examples existed) get theirs written automatically.
  useEffect(() => {
    const missing = words.filter((w) => !w.examples?.length && !startedRef.current.has(w.id))
    if (!missing.length) return
    for (const w of missing) {
      startedRef.current.add(w.id)
      queueRef.current.push(w.id)
      setGenerating((g) => ({ ...g, [w.id]: true })) // show the placeholders while it waits its turn
    }
    pump()
  }, [words]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleShown = (key) => {
    const next = shown.includes(key) ? shown.filter((k) => k !== key) : [...shown, key]
    setShown(next)
    try {
      localStorage.setItem(SHOW_KEY, JSON.stringify(next))
    } catch {
      // not remembered
    }
  }

  const saveHidden = (next) => {
    setHidden(next)
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]))
    } catch {
      // not remembered
    }
  }

  const toggleExamples = (id) => {
    const next = new Set(hidden)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    saveHidden(next)
  }

  const say = (key, text) => {
    if (speakingKey === key) {
      stopSpeaking()
      setSpeakingKey(null)
      return
    }
    speak(text, { onStart: () => setSpeakingKey(key), onEnd: () => setSpeakingKey(null) })
  }

  const handleAdd = async () => {
    if (!form.japanese || !form.english) return
    setSaving(true)
    try {
      const { data } = await addVocabulary(form)
      setWords((prev) => [data, ...prev]) // the effect above starts writing its examples
      setOpen(false)
      setForm({ japanese: '', reading: '', english: '', level: 'N5' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id) => {
    await deleteVocabulary(id)
    setWords((prev) => prev.filter((w) => w.id !== id))
    if (hidden.has(id)) toggleExamples(id) // forget it
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return words.filter(
      (w) =>
        (level === 'all' || w.level === level) &&
        (!q || [w.japanese, w.reading, w.english].some((f) => f?.toLowerCase().includes(q)))
    )
  }, [words, query, level])

  // The toolbar button folds every card the filters show, or unfolds them all if they're all folded.
  const anyOpen = visible.some((w) => !hidden.has(w.id))
  const toggleAll = () => {
    const next = new Set(hidden)
    for (const w of visible) {
      if (anyOpen) next.add(w.id)
      else next.delete(w.id)
    }
    saveHidden(next)
  }

  return (
    <Box sx={{ maxWidth: 1500, mx: 'auto' }}>
      {/* Toolbar */}
      <Stack direction="row" sx={{ alignItems: 'center', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Typography variant="h5" fontWeight={600} sx={{ mr: 'auto' }}>
          Vocabulary <Typography component="span" color="text.disabled">{words.length}</Typography>
        </Typography>
        <Button
          variant="outlined"
          startIcon={anyOpen ? <UnfoldLessIcon /> : <UnfoldMoreIcon />}
          onClick={toggleAll}
          disabled={!visible.length}
        >
          {anyOpen ? 'Hide all examples' : 'Show all examples'}
        </Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
          Add Word
        </Button>
      </Stack>

      <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mb: 2.5, flexWrap: 'wrap' }}>
        <InputBase
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search words"
          startAdornment={
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          }
          sx={{ px: 1.5, py: 0.5, borderRadius: 5, bgcolor: 'background.paper', border: 1, borderColor: 'divider', width: 240 }}
        />
        <Stack direction="row" sx={{ gap: 0.75 }}>
          {['all', ...LEVELS].map((l) => (
            <Chip
              key={l}
              label={l === 'all' ? 'All' : l}
              size="small"
              color={level === l ? (l === 'all' ? 'primary' : LEVEL_COLORS[l]) : 'default'}
              variant={level === l ? 'filled' : 'outlined'}
              onClick={() => setLevel(l)}
            />
          ))}
        </Stack>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 0.75, ml: { md: 'auto' } }}>
          <Typography variant="body2" color="text.secondary">
            Translations
          </Typography>
          {TRANSLATIONS.map((t) => (
            <Chip
              key={t.key}
              label={t.label}
              size="small"
              color={shown.includes(t.key) ? 'secondary' : 'default'}
              variant={shown.includes(t.key) ? 'filled' : 'outlined'}
              onClick={() => toggleShown(t.key)}
              aria-pressed={shown.includes(t.key)}
            />
          ))}
        </Stack>
      </Stack>

      {loadError && <Alert severity="error" sx={{ mb: 2 }}>{loadError}</Alert>}

      {loading ? (
        <Box sx={{ textAlign: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : visible.length === 0 ? (
        <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
          {words.length ? 'No words match.' : 'No words yet. Add your first vocabulary!'}
        </Typography>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2.5, alignItems: 'start' }}>
          {visible.map((word) => (
            <WordCard
              key={word.id}
              word={word}
              open={!hidden.has(word.id)}
              onToggle={() => toggleExamples(word.id)}
              generating={!!generating[word.id]}
              error={errors[word.id]}
              shown={shown}
              speakingKey={speakingKey}
              onSpeak={say}
              shadowKey={shadowKey}
              onShadow={(key) => setShadowKey((k) => (k === key ? null : key))}
              onRegenerate={() => generate(word.id)}
              onDelete={() => handleDelete(word.id)}
            />
          ))}
        </Box>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Add Vocabulary Word</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          <TextField
            label="Japanese"
            value={form.japanese}
            onChange={(e) => setForm({ ...form, japanese: e.target.value })}
            inputProps={{ style: { fontFamily: '"Noto Sans JP", sans-serif', fontSize: '1.1rem' } }}
            required
            sx={{ mt: 1 }}
          />
          <TextField
            label="Reading (Hiragana/Romaji)"
            value={form.reading}
            onChange={(e) => setForm({ ...form, reading: e.target.value })}
          />
          <TextField
            label="English meaning"
            value={form.english}
            onChange={(e) => setForm({ ...form, english: e.target.value })}
            required
          />
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {LEVELS.map((l) => (
              <Chip
                key={l}
                label={l}
                color={LEVEL_COLORS[l]}
                variant={form.level === l ? 'filled' : 'outlined'}
                onClick={() => setForm({ ...form, level: l })}
                clickable
              />
            ))}
          </Box>
          <Typography variant="caption" color="text.secondary">
            Claude writes 3 example sentences for the word once it's added.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleAdd} disabled={!form.japanese || !form.english || saving}>
            {saving ? <CircularProgress size={20} /> : 'Add'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
