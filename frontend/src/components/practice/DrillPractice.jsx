// Pattern Drill: the pattern library, the drill setup, and the session.

import { useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  LinearProgress, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import AddIcon from '@mui/icons-material/Add'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import AutorenewIcon from '@mui/icons-material/Autorenew'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import MicIcon from '@mui/icons-material/Mic'
import PsychologyIcon from '@mui/icons-material/Psychology'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import { addDrill, deleteDrill, getDrillSet, getDrills, recordDrill } from '../../api/client'
import { readJson, writeJson } from '../../pronunciation'
import { getRecognition, stopSpeaking } from '../../speech'
import { FuriganaText, rubySx } from '../Furigana'
import DrillSession, { DRILL_TYPES, buildRounds, modelSentence } from './DrillSession'

const PREFS_KEY = 'drillPrefs'
const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1']
const LEVEL_COLORS = { N5: 'success', N4: 'info', N3: 'primary', N2: 'warning', N1: 'error' }
const SECONDS = [3, 5, 8]

const mastery = (p, kind) => p.stats?.[kind]?.mastery ?? null

function MasteryBars({ pattern }) {
  return (
    <Stack direction="row" sx={{ gap: 0.5, mt: 0.75 }}>
      {Object.entries(DRILL_TYPES).map(([kind, t]) => {
        const m = mastery(pattern, kind)
        return (
          <Tooltip key={kind} title={`${t.en}: ${m == null ? 'not drilled yet' : `${m}% automatic`}`}>
            <Box sx={{ flex: 1 }}>
              <LinearProgress
                variant="determinate"
                value={m ?? 0}
                sx={{ height: 5, borderRadius: 3, bgcolor: alpha(t.color, 0.12), '& .MuiLinearProgress-bar': { bgcolor: t.color } }}
              />
            </Box>
          </Tooltip>
        )
      })}
    </Stack>
  )
}

function Library({ patterns, selected, onSelect, onAdd, onDelete }) {
  return (
    <Paper elevation={2} sx={{ borderRadius: 3, overflow: 'hidden', alignSelf: 'start' }}>
      <Stack direction="row" sx={{ alignItems: 'center', px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
        <Typography fontWeight={700} sx={{ flex: 1 }}>Patterns</Typography>
        <Button size="small" startIcon={<AddIcon />} onClick={onAdd}>New</Button>
      </Stack>
      <Box sx={{ maxHeight: { md: 'calc(100dvh - 260px)' }, overflowY: 'auto' }}>
        {LEVELS.map((level) => {
          const list = patterns.filter((p) => p.level === level)
          if (!list.length) return null
          return (
            <Box key={level}>
              <Typography variant="overline" color="text.secondary" sx={{ display: 'block', px: 2, pt: 1, bgcolor: 'background.paper', position: 'sticky', top: 0, zIndex: 1 }}>
                {level}
              </Typography>
              {list.map((p) => {
                const active = p.id === selected
                return (
                  <Box
                    key={p.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(p.id)}
                    onKeyDown={(e) => e.key === 'Enter' && onSelect(p.id)}
                    sx={{
                      px: 2, py: 1, cursor: 'pointer', position: 'relative',
                      bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.08) : 'transparent',
                      boxShadow: active ? (t) => `inset 3px 0 0 ${t.palette.primary.main}` : 'none',
                      '&:hover': { bgcolor: active ? undefined : 'action.hover' },
                      '&:hover .delete': { opacity: 1 },
                      outline: 0,
                      '&:focus-visible': { bgcolor: 'action.focus' },
                    }}
                  >
                    <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography fontWeight={700} sx={{ fontSize: '1.05rem', lineHeight: 1.9, ...rubySx }}>
                          <FuriganaText text={p.pattern} />
                        </Typography>
                        <Typography variant="body2" color="text.secondary" noWrap>{p.meaning}</Typography>
                      </Box>
                      <IconButton
                        className="delete"
                        size="small"
                        sx={{ opacity: 0, transition: 'opacity 150ms' }}
                        onClick={(e) => (e.stopPropagation(), onDelete(p))}
                        aria-label={`Delete ${p.pattern}`}
                      >
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                    <MasteryBars pattern={p} />
                  </Box>
                )
              })}
            </Box>
          )
        })}
        {!patterns.length && (
          <Typography color="text.secondary" sx={{ p: 2 }}>No patterns yet. Add one!</Typography>
        )}
      </Box>
    </Paper>
  )
}

function Setup({ pattern, prefs, setPref, preparing, error, onStart, onRegenerate }) {
  const ready = pattern.ready ?? []
  return (
    <Paper elevation={2} sx={{ borderRadius: 3, p: { xs: 2, md: 3 } }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mb: 0.5 }}>
        <Typography sx={{ fontSize: '2rem', fontWeight: 700, lineHeight: 1.7, ...rubySx }}>
          <FuriganaText text={pattern.pattern} />
        </Typography>
        <Chip size="small" label={pattern.level} color={LEVEL_COLORS[pattern.level]} />
      </Stack>
      <Typography color="text.secondary" sx={{ mb: 2.5 }}>{pattern.meaning}</Typography>

      <Typography variant="overline" color="text.secondary">Drill</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 1.5, mb: 2.5 }}>
        {Object.entries(DRILL_TYPES).map(([kind, t]) => {
          const active = prefs.kind === kind
          const m = mastery(pattern, kind)
          const sessions = pattern.stats?.[kind]?.sessions ?? 0
          return (
            <Box
              key={kind}
              role="radio"
              aria-checked={active}
              tabIndex={0}
              onClick={() => setPref('kind', kind)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setPref('kind', kind))}
              sx={{
                p: 1.75, borderRadius: 2, border: 2, cursor: 'pointer', display: 'flex', flexDirection: 'column',
                borderColor: active ? t.color : 'divider',
                bgcolor: active ? alpha(t.color, 0.06) : 'transparent',
                '&:hover': { borderColor: active ? t.color : 'text.disabled' },
                outline: 0,
                '&:focus-visible': { boxShadow: `0 0 0 3px ${alpha(t.color, 0.3)}` },
              }}
            >
              <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: 1.5, display: 'grid', placeItems: 'center', bgcolor: alpha(t.color, 0.12), color: t.color }}>
                  <t.icon fontSize="small" />
                </Box>
                <Box>
                  <Typography fontWeight={800} lineHeight={1.2} sx={{ color: active ? t.color : 'text.primary' }}>{t.ja}</Typography>
                  <Typography variant="caption" color="text.secondary">{t.en}</Typography>
                </Box>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1, flex: 1 }}>{t.desc}</Typography>
              <Stack direction="row" sx={{ alignItems: 'center', gap: 1, mt: 1.25 }}>
                <LinearProgress
                  variant="determinate"
                  value={m ?? 0}
                  sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: alpha(t.color, 0.12), '& .MuiLinearProgress-bar': { bgcolor: t.color } }}
                />
                <Typography variant="caption" fontWeight={700} sx={{ minWidth: 34, textAlign: 'right' }}>
                  {m == null ? '—' : `${m}%`}
                </Typography>
              </Stack>
              <Typography variant="caption" color="text.disabled">
                {ready.includes(kind)
                  ? `${sessions} session${sessions === 1 ? '' : 's'}`
                  : '✨ Claude writes it on first start'}
              </Typography>
            </Box>
          )
        })}
      </Box>

      <Stack direction="row" sx={{ gap: 3, flexWrap: 'wrap', mb: 3 }}>
        <Box>
          <Typography variant="overline" color="text.secondary" sx={{ display: 'block' }}>Time to answer</Typography>
          <ToggleButtonGroup size="small" exclusive value={prefs.seconds} onChange={(_, v) => setPref('seconds', v)}>
            {SECONDS.map((s) => (
              <ToggleButton key={s} value={s} sx={{ px: 1.75, py: 0.4, textTransform: 'none' }}>{s}s</ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Box>
        <Box>
          <Typography variant="overline" color="text.secondary" sx={{ display: 'block' }}>Answer</Typography>
          <ToggleButtonGroup size="small" exclusive value={prefs.silent} onChange={(_, v) => setPref('silent', v)}>
            <ToggleButton value={false} sx={{ textTransform: 'none', gap: 0.75, px: 1.5, py: 0.4 }}>
              <MicIcon fontSize="small" /> Out loud
            </ToggleButton>
            <ToggleButton value={true} sx={{ textTransform: 'none', gap: 0.75, px: 1.5, py: 0.4 }}>
              <PsychologyIcon fontSize="small" /> Silent
            </ToggleButton>
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {prefs.silent ? 'In your head, then reveal and grade yourself' : 'Checked by speech recognition'}
          </Typography>
        </Box>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Stack direction="row" sx={{ alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Button
          variant="contained"
          size="large"
          disabled={preparing}
          startIcon={preparing ? <CircularProgress size={18} color="inherit" /> : <PlayArrowIcon />}
          onClick={onStart}
          sx={{ borderRadius: 5, px: 3, bgcolor: DRILL_TYPES[prefs.kind].color, '&:hover': { bgcolor: alpha(DRILL_TYPES[prefs.kind].color, 0.85) } }}
        >
          {preparing ? (ready.includes(prefs.kind) ? 'Loading…' : 'Claude is writing the drill…') : 'Start'}
        </Button>
        {ready.includes(prefs.kind) && (
          <Tooltip title="Have Claude write a new set of cues for this drill">
            <span>
              <Button color="inherit" startIcon={<AutorenewIcon />} disabled={preparing} onClick={onRegenerate}>
                New cues
              </Button>
            </span>
          </Tooltip>
        )}
      </Stack>
    </Paper>
  )
}

export default function DrillPractice() {
  const [patterns, setPatterns] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(() => readJson('drillPattern', null))
  const [prefs, setPrefs] = useState(() => ({ kind: 'substitution', seconds: 3, silent: false, ...readJson(PREFS_KEY, {}) }))
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState('')
  const [session, setSession] = useState(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ pattern: '', meaning: '', level: 'N5' })
  const [deleting, setDeleting] = useState(null)

  useEffect(() => {
    getDrills()
      .then(({ data }) => setPatterns(data))
      .catch(() => setError("Couldn't load the patterns."))
      .finally(() => setLoading(false))
    return stopSpeaking
  }, [])

  const pattern = useMemo(() => patterns.find((p) => p.id === selected) ?? patterns[0], [patterns, selected])
  const canSpeakAnswers = !!getRecognition()
  const silent = prefs.silent || !canSpeakAnswers

  const setPref = (key, value) => {
    if (value == null) return
    const next = { ...prefs, [key]: value }
    setPrefs(next)
    writeJson(PREFS_KEY, next)
  }

  const select = (id) => {
    setSelected(id)
    setError('')
    writeJson('drillPattern', id)
  }

  const replace = (p) => setPatterns((list) => list.map((x) => (x.id === p.id ? p : x)))

  const start = async (regenerate = false) => {
    setPreparing(true)
    setError('')
    try {
      const { data } = await getDrillSet(pattern.id, prefs.kind, regenerate)
      const ready = [...new Set([...(pattern.ready ?? []), prefs.kind])]
      replace({ ...pattern, ready })
      setSession({
        key: Date.now(),
        pattern,
        kind: prefs.kind,
        set: data,
        rounds: buildRounds(prefs.kind, data),
        model: modelSentence(prefs.kind, data),
        record: true,
        warmup: true,
      })
    } catch (e) {
      setError(e.response?.data?.detail || "Couldn't get the drill.")
    } finally {
      setPreparing(false)
    }
  }

  const record = async (result) => {
    try {
      const { data } = await recordDrill(session.pattern.id, result)
      replace(data)
    } catch {
      // the session still counts for the learner; only the mastery bar misses it
    }
  }

  const handleAdd = async () => {
    const { data } = await addDrill(form)
    setPatterns((list) => [...list, data])
    select(data.id)
    setAdding(false)
    setForm({ pattern: '', meaning: '', level: form.level })
  }

  const handleDelete = async () => {
    const p = deleting
    setDeleting(null)
    await deleteDrill(p.id)
    setPatterns((list) => list.filter((x) => x.id !== p.id))
  }

  if (loading) return <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress /></Box>

  if (session) {
    return (
      <DrillSession
        key={session.key}
        pattern={session.pattern}
        kind={session.kind}
        rounds={session.rounds}
        model={session.model}
        warmup={session.warmup}
        seconds={prefs.seconds}
        silent={silent}
        onRecord={session.record ? record : null}
        onAgain={(rounds) => setSession({ ...session, key: Date.now(), rounds, record: false, warmup: false })}
        onRestart={() => setSession({ ...session, key: Date.now(), rounds: buildRounds(session.kind, session.set), record: true, warmup: false })}
        onExit={() => setSession(null)}
      />
    )
  }

  return (
    <>
      {!canSpeakAnswers && (
        <Alert severity="info" sx={{ mb: 2 }}>
          This browser has no speech recognition, so drills run in silent mode. Open the app in Chrome or Edge to answer out loud.
        </Alert>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '320px 1fr' }, gap: 2.5 }}>
        <Library
          patterns={patterns}
          selected={pattern?.id}
          onSelect={select}
          onAdd={() => setAdding(true)}
          onDelete={setDeleting}
        />
        {pattern ? (
          <Setup
            pattern={pattern}
            prefs={prefs}
            setPref={setPref}
            preparing={preparing}
            error={error}
            onStart={() => start(false)}
            onRegenerate={() => start(true)}
          />
        ) : (
          <Paper sx={{ p: 3, borderRadius: 3 }}>
            <Typography color="text.secondary">Add a pattern to start drilling.</Typography>
          </Paper>
        )}
      </Box>

      <Dialog open={adding} onClose={() => setAdding(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New pattern</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField
            label="Pattern"
            placeholder="〜ながら"
            value={form.pattern}
            onChange={(e) => setForm({ ...form, pattern: e.target.value })}
            inputProps={{ style: { fontSize: '1.2rem' } }}
            autoFocus
            required
            sx={{ mt: 1 }}
          />
          <TextField
            label="Meaning"
            placeholder="while doing ~"
            value={form.meaning}
            onChange={(e) => setForm({ ...form, meaning: e.target.value })}
          />
          <Stack direction="row" sx={{ gap: 1 }}>
            {LEVELS.map((l) => (
              <Chip
                key={l}
                label={l}
                color={LEVEL_COLORS[l]}
                variant={form.level === l ? 'filled' : 'outlined'}
                onClick={() => setForm({ ...form, level: l })}
              />
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <AutoAwesomeIcon sx={{ fontSize: 14 }} /> Claude writes the drills for it, at this level, the first time you start one.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdding(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleAdd} disabled={!form.pattern.trim()}>Add</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!deleting} onClose={() => setDeleting(null)}>
        <DialogTitle>Delete {deleting?.pattern}?</DialogTitle>
        <DialogContent>
          <Typography>Its drills and progress are deleted too.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={handleDelete}>Delete</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
