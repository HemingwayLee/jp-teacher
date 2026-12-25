// JLPT vocabulary (N5 to N1) in the OCR'd lines: a row of small word chips under each line, a header control
// to choose which levels show, and a dialog to add a word to the Vocabulary tab.
//
// Words come from the bundled JLPT list on the server (/api/ocr/words), so they appear right away with a
// reading and meaning. Words already in the vocabulary are marked with a tick.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, ListItemIcon,
  ListItemText, Menu, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import CheckIcon from '@mui/icons-material/Check'
import MenuBookIcon from '@mui/icons-material/MenuBook'
import { addVocabulary, getVocabulary } from '../../api/client'
import { findWords } from '../../api/ocr'
import { rubySx } from '../Furigana'

// Easy to hard: green, blue, purple, orange, red.
const WORD_LEVELS = [
  { level: 'N5', color: '#2e7d32' },
  { level: 'N4', color: '#0277bd' },
  { level: 'N3', color: '#7b1fa2' },
  { level: 'N2', color: '#e65100' },
  { level: 'N1', color: '#c62828' },
]
const COLOR = Object.fromEntries(WORD_LEVELS.map((l) => [l.level, l.color]))
const LEVELS_KEY = 'ocrWordLevels'

/** The words of every line (fetched once per result) and the user's vocabulary, to mark what's saved. */
export function useOcrWords(lines) {
  const [words, setWords] = useState(null) // per line, or null while loading
  const [saved, setSaved] = useState(() => new Set()) // vocabulary words, by their Japanese
  const [levels, setLevelsState] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(LEVELS_KEY))
      if (Array.isArray(stored)) return new Set(stored)
    } catch {
      // fall through to every level
    }
    return new Set(WORD_LEVELS.map((l) => l.level))
  })

  const texts = lines.map((line) => line.text)
  const key = texts.join('\n')
  useEffect(() => {
    const controller = new AbortController()
    setWords(null)
    findWords(texts, controller.signal)
      .then(setWords)
      .catch(() => !controller.signal.aborted && setWords(texts.map(() => [])))
    return () => controller.abort()
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    getVocabulary()
      .then(({ data }) => setSaved(new Set(data.map((w) => w.japanese.trim()))))
      .catch(() => {})
  }, [])

  const setLevels = useCallback((next) => {
    setLevelsState(next)
    localStorage.setItem(LEVELS_KEY, JSON.stringify([...next]))
  }, [])

  const markSaved = useCallback((japanese) => setSaved((s) => new Set(s).add(japanese.trim())), [])

  // Distinct words across the whole text, per level, for the header's counts.
  const counts = useMemo(() => {
    const seen = new Map()
    for (const line of words ?? []) for (const w of line) seen.set(w.word, w.level)
    const byLevel = Object.fromEntries(WORD_LEVELS.map((l) => [l.level, 0]))
    for (const level of seen.values()) byLevel[level] += 1
    return byLevel
  }, [words])

  return { words, saved, levels, setLevels, markSaved, counts }
}

/** Header control: "単語 12" with a menu to pick the levels that show under the lines. */
export function WordsControl({ vocab }) {
  const [anchor, setAnchor] = useState(null)
  const { levels, setLevels, counts, words } = vocab
  const shown = WORD_LEVELS.reduce((n, l) => n + (levels.has(l.level) ? counts[l.level] : 0), 0)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  const toggle = (level) => {
    const next = new Set(levels)
    if (next.has(level)) next.delete(level)
    else next.add(level)
    setLevels(next)
  }
  if (words && total === 0) return null
  return (
    <>
      <Tooltip title="JLPT words in the text: choose the levels to show">
        <Chip
          label={words ? `単語 ${shown}` : '単語 …'}
          size="small"
          icon={<MenuBookIcon sx={{ fontSize: 15 }} />}
          variant={levels.size ? 'filled' : 'outlined'}
          onClick={(e) => setAnchor(e.currentTarget)}
          aria-haspopup="menu"
          sx={{ height: 22, alignSelf: 'center', color: 'text.secondary', '& .MuiChip-icon': { color: 'inherit' } }}
        />
      </Tooltip>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        <Typography variant="overline" color="text.secondary" sx={{ px: 2 }}>
          Show JLPT words
        </Typography>
        {WORD_LEVELS.map(({ level, color }) => (
          <MenuItem key={level} dense onClick={() => toggle(level)} disabled={!counts[level]}>
            <ListItemIcon>
              <Checkbox size="small" edge="start" checked={levels.has(level)} tabIndex={-1} disableRipple sx={{ p: 0.5 }} />
            </ListItemIcon>
            <ListItemText>
              <Box component="span" sx={{ color, fontWeight: 700, mr: 1 }}>
                {level}
              </Box>
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {counts[level]} {counts[level] === 1 ? 'word' : 'words'}
              </Box>
            </ListItemText>
          </MenuItem>
        ))}
        <Stack direction="row" sx={{ px: 1, pt: 0.5, gap: 0.5 }}>
          <Button size="small" onClick={() => setLevels(new Set(WORD_LEVELS.map((l) => l.level)))}>
            All
          </Button>
          <Button size="small" color="inherit" onClick={() => setLevels(new Set())}>
            None
          </Button>
        </Stack>
      </Menu>
    </>
  )
}

/** One word: a small level badge and the word. Ticked when it's already in the vocabulary. */
function WordChip({ word, saved, onClick }) {
  const color = COLOR[word.level]
  return (
    <Tooltip
      title={
        <>
          <b>{word.word}</b> {word.reading !== word.word && `· ${word.reading}`} · {word.meaning}
          <br />
          {saved ? 'In your Vocabulary' : 'Click to add to Vocabulary'}
        </>
      }
    >
      <Box
        component="button"
        type="button"
        onClick={onClick}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          height: 24,
          pl: 0.25,
          pr: 0.75,
          border: 1,
          borderColor: alpha(color, saved ? 0.25 : 0.45),
          borderRadius: 3,
          bgcolor: saved ? 'transparent' : alpha(color, 0.06),
          color: saved ? 'text.secondary' : 'text.primary',
          font: 'inherit',
          fontSize: '0.85rem',
          cursor: 'pointer',
          transition: 'background-color 120ms, border-color 120ms',
          '&:hover': { bgcolor: alpha(color, 0.14), borderColor: color },
          '&:focus-visible': { outline: 2, outlineColor: color, outlineOffset: 1 },
        }}
      >
        <Box
          component="span"
          sx={{
            px: 0.5,
            borderRadius: 2,
            bgcolor: saved ? alpha(color, 0.5) : color,
            color: '#fff',
            fontSize: '0.65rem',
            fontWeight: 700,
            lineHeight: '16px',
          }}
        >
          {word.level}
        </Box>
        {word.word}
        {saved && <CheckIcon sx={{ fontSize: 14, color: 'success.main' }} />}
      </Box>
    </Tooltip>
  )
}

/** The chips under one line (only the levels chosen in the header). */
export function LineWords({ words, vocab, onPick }) {
  const visible = (words ?? []).filter((w) => vocab.levels.has(w.level))
  if (!visible.length) return null
  return (
    <Stack direction="row" sx={{ ml: '38px', mb: 0.75, gap: 0.5, flexWrap: 'wrap' }}>
      {visible.map((w) => (
        <WordChip key={w.word} word={w} saved={vocab.saved.has(w.word)} onClick={() => onPick(w)} />
      ))}
    </Stack>
  )
}

/** Confirm (and adjust) a word before it goes into the Vocabulary tab. */
export function AddWordDialog({ pick, vocab, onClose, onAdded }) {
  const navigate = useNavigate()
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const word = pick?.word
  const already = word ? vocab.saved.has(word.word) : false

  useEffect(() => {
    if (!word) return
    setError(null)
    setForm({
      japanese: word.word,
      reading: word.reading === word.word ? word.romaji : `${word.reading} (${word.romaji})`,
      english: word.meaning,
      level: word.level,
    })
  }, [word])

  const add = async () => {
    if (!form.japanese.trim() || !form.english.trim()) return
    setSaving(true)
    setError(null)
    try {
      await addVocabulary({ ...form, japanese: form.japanese.trim(), english: form.english.trim() })
      vocab.markSaved(form.japanese)
      onAdded(form.japanese.trim())
    } catch (e) {
      setError(e.response?.data?.detail || "Couldn't add the word. Is the server running?")
    } finally {
      setSaving(false)
    }
  }

  // Where the word was found: the line, with the word's text picked out.
  const context = pick && (() => {
    const at = pick.line.indexOf(word.surface)
    if (at < 0) return pick.line
    return (
      <>
        {pick.line.slice(0, at)}
        <Box component="mark" sx={{ bgcolor: alpha(COLOR[word.level], 0.18), color: 'inherit', borderRadius: 0.5, px: 0.25 }}>
          {word.surface}
        </Box>
        {pick.line.slice(at + word.surface.length)}
      </>
    )
  })()

  return (
    <Dialog open={Boolean(word)} onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      {word && form && (
        <>
          <DialogTitle sx={{ pb: 1 }}>{already ? 'Already in your Vocabulary' : 'Add to Vocabulary?'}</DialogTitle>
          <DialogContent>
            <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mb: 1 }}>
              <Typography component="div" sx={{ fontSize: '2rem', fontWeight: 600, lineHeight: 2.2, ...rubySx }}>
                {word.reading !== word.word ? (
                  <ruby>
                    {word.word}
                    <rt>{word.reading}</rt>
                  </ruby>
                ) : (
                  word.word
                )}
              </Typography>
              <Chip label={word.level} size="small" sx={{ bgcolor: COLOR[word.level], color: '#fff', fontWeight: 700 }} />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {word.romaji} · {word.meaning}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Found in
            </Typography>
            <Typography sx={{ mb: 2, p: 1, bgcolor: 'action.hover', borderRadius: 1, overflowWrap: 'anywhere' }}>{context}</Typography>

            {already ? (
              <Alert severity="success" icon={<CheckIcon />}>
                {word.word} is already in your Vocabulary.
              </Alert>
            ) : (
              <Stack sx={{ gap: 1.5 }}>
                <Stack direction="row" sx={{ gap: 1.5 }}>
                  <TextField
                    label="Japanese"
                    size="small"
                    value={form.japanese}
                    onChange={(e) => setForm({ ...form, japanese: e.target.value })}
                    sx={{ flex: 1 }}
                  />
                  <TextField
                    select
                    label="Level"
                    size="small"
                    value={form.level}
                    onChange={(e) => setForm({ ...form, level: e.target.value })}
                    sx={{ width: 90 }}
                  >
                    {WORD_LEVELS.map(({ level }) => (
                      <MenuItem key={level} value={level}>
                        {level}
                      </MenuItem>
                    ))}
                  </TextField>
                </Stack>
                <TextField label="Reading" size="small" value={form.reading} onChange={(e) => setForm({ ...form, reading: e.target.value })} />
                <TextField
                  label="English"
                  size="small"
                  multiline
                  maxRows={3}
                  value={form.english}
                  onChange={(e) => setForm({ ...form, english: e.target.value })}
                />
                <Typography variant="caption" color="text.secondary">
                  Claude writes 3 example sentences for it in the Vocabulary tab.
                </Typography>
                {error && <Alert severity="error">{error}</Alert>}
              </Stack>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            {already ? (
              <>
                <Button onClick={onClose}>Close</Button>
                <Button variant="contained" startIcon={<MenuBookIcon />} onClick={() => navigate('/vocabulary')}>
                  Open Vocabulary
                </Button>
              </>
            ) : (
              <>
                <Button onClick={onClose} disabled={saving}>
                  Cancel
                </Button>
                <Button
                  variant="contained"
                  onClick={add}
                  disabled={saving || !form.japanese.trim() || !form.english.trim()}
                  autoFocus
                >
                  {saving ? 'Adding…' : 'Add'}
                </Button>
              </>
            )}
          </DialogActions>
        </>
      )}
    </Dialog>
  )
}
