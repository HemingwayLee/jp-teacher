// One pattern-drill session: cue → 3-second timer → speak → feedback → next, hands-free.
//
// The microphone opens by itself when a cue shows, the reaction time is measured from the cue to the first
// sound of the answer, and answers that were wrong or slow come back at the end of the session. Space pauses
// (or, in silent mode, reveals the answer), Esc ends the session.

import { useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, Paper, Stack, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import AddIcon from '@mui/icons-material/Add'
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward'
import CheckIcon from '@mui/icons-material/Check'
import CloseIcon from '@mui/icons-material/Close'
import HourglassBottomIcon from '@mui/icons-material/HourglassBottom'
import MicIcon from '@mui/icons-material/Mic'
import PauseIcon from '@mui/icons-material/Pause'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import ReplayIcon from '@mui/icons-material/Replay'
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import TransformIcon from '@mui/icons-material/AutoFixHigh'
import UnfoldMoreDoubleIcon from '@mui/icons-material/UnfoldMoreDouble'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import { judgeAnswer } from '../../api/client'
import { PASS, beep, check } from '../../pronunciation'
import { listen, speak, stopSpeaking } from '../../speech'
import { FuriganaText, rubySx } from '../Furigana'
import ShadowPanel, { Marked } from '../Shadowing'

export const DRILL_TYPES = {
  substitution: {
    ja: '替換', en: 'Substitution', color: '#1565c0', icon: SwapHorizIcon,
    desc: 'Same sentence, a new word in the slot. Say the whole sentence.',
  },
  transformation: {
    ja: '轉換', en: 'Transformation', color: '#6a1b9a', icon: TransformIcon,
    desc: 'Change the sentence: negative, question, past, plain form…',
  },
  expansion: {
    ja: '擴展・回應', en: 'Expansion & Response', color: '#2e7d32', icon: UnfoldMoreDoubleIcon,
    desc: 'Grow a sentence piece by piece, then answer surprise questions.',
  },
}

// Each transformation has its own color, so after a while the color alone tells what to do.
export const TAGS = {
  negative: { ja: '否定', en: 'NEGATIVE', color: '#d32f2f' },
  question: { ja: '疑問', en: 'QUESTION', color: '#1976d2' },
  past: { ja: '過去', en: 'PAST', color: '#7b1fa2' },
  past_negative: { ja: '過去否定', en: 'PAST NEG', color: '#ad1457' },
  plain: { ja: '普通形', en: 'PLAIN', color: '#2e7d32' },
  polite: { ja: '丁寧形', en: 'POLITE', color: '#00796b' },
  want: { ja: '〜たい', en: 'WANT TO', color: '#ef6c00' },
  request: { ja: '〜てください', en: 'PLEASE', color: '#6d4c41' },
  invite: { ja: '〜ませんか', en: 'INVITE', color: '#0097a7' },
  potential: { ja: '可能形', en: 'CAN', color: '#455a64' },
}

const STEP_COLORS = ['#1565c0', '#2e7d32', '#ef6c00', '#6a1b9a']
const SILENCE_MS = 1000 // the answer ends this long after the learner stops talking
const MORE_MS = 8000 // the longest an answer may go on after the time limit

/** The drill set from the server as a list of rounds. */
export function buildRounds(kind, set) {
  if (kind === 'substitution') {
    const n = set.items.length
    return set.items.map((it, i) => {
      // The frame fades as the rounds go on: full sentence, then only the cue, then only a spoken cue.
      const scaffold = i < Math.ceil(n / 3) ? 'full' : i < Math.ceil((2 * n) / 3) ? 'slot' : 'audio'
      return {
        id: `s${i}`, kind: 'substitution', frame: set.frame, cue: it.cue, en: it.en, scaffold,
        audio: scaffold === 'audio' ? it.cue : null, model: it.answer, answers: [it.answer, ...it.accept],
      }
    })
  }
  if (kind === 'transformation') {
    return set.items.map((it, i) => ({
      id: `t${i}`, kind: 'transformation', source: it.source, en: it.source_en, tag: it.tag,
      model: it.answer, answers: [it.answer, ...it.accept],
    }))
  }
  const rounds = []
  set.chains.forEach((chain, c) => {
    let current = chain.base
    chain.steps.forEach((step, s) => {
      rounds.push({
        id: `e${c}.${s}`, kind: 'expansion', current, label: step.label, add: step.add, step: s,
        steps: chain.steps.length, model: step.answer, answers: [step.answer, ...step.accept],
      })
      current = step.answer
    })
    // Surprise questions between and after the chains.
    set.questions.slice(c * 2, c * 2 + 2).forEach((q, k) => {
      rounds.push({ id: `q${c}.${k}`, kind: 'response', question: q.question, en: q.en, audio: q.question })
    })
  })
  return rounds
}

/** The sentence to shadow before drilling. */
export function modelSentence(kind, set) {
  if (kind === 'substitution') return set.frame.replace('{slot}', set.base || set.items[0]?.cue || '')
  if (kind === 'transformation') return set.items[0]?.source
  return set.chains[0]?.steps.at(-1)?.answer
}

function TimerRing({ start, limit, running }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!running) return
    let raf
    const tick = () => {
      setNow(performance.now())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [running, start])
  const elapsed = start ? Math.max(0, now - start) : 0
  const left = Math.max(0, limit - elapsed)
  const over = elapsed > limit
  const color = over ? 'error' : left < limit / 3 ? 'warning' : 'success'
  return (
    <Box sx={{ position: 'relative', display: 'inline-flex' }}>
      <CircularProgress variant="determinate" value={100} size={76} thickness={4} sx={{ color: 'action.hover', position: 'absolute' }} />
      <CircularProgress
        variant="determinate"
        value={over ? 100 : (100 * left) / limit}
        size={76}
        thickness={4}
        color={color}
        sx={{ '& circle': { transition: 'none' } }}
      />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography fontWeight={800} fontSize="1.35rem" color={`${color}.main`}>
          {over ? `+${((elapsed - limit) / 1000).toFixed(0)}` : Math.ceil(left / 1000)}
        </Typography>
      </Box>
    </Box>
  )
}

const big = { fontSize: { xs: '1.4rem', md: '1.75rem' }, lineHeight: 2.2, fontWeight: 500, ...rubySx }

function Slot({ children, en, color = '#1565c0' }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', verticalAlign: 'top', mx: 0.5 }}>
      <Box
        component="span"
        sx={{
          px: 1.25,
          borderRadius: 1.5,
          border: '2px dashed',
          borderColor: color,
          color,
          bgcolor: alpha(color, 0.08),
          fontWeight: 700,
          animation: 'slotIn 300ms ease-out',
          '@keyframes slotIn': { from: { transform: 'translateY(-12px)', opacity: 0 }, to: { transform: 'none', opacity: 1 } },
        }}
      >
        {children}
      </Box>
      {en && <Typography component="span" variant="caption" color="text.secondary" sx={{ lineHeight: 1.4 }}>{en}</Typography>}
    </Box>
  )
}

function SpokenCue({ label, playing }) {
  return (
    <Stack sx={{ alignItems: 'center', gap: 1, py: 1 }}>
      <Box
        sx={{
          width: 72, height: 72, borderRadius: '50%', display: 'grid', placeItems: 'center',
          bgcolor: playing ? 'secondary.main' : 'action.hover', color: playing ? 'secondary.contrastText' : 'text.secondary',
          transition: 'all 200ms',
        }}
      >
        <VolumeUpIcon sx={{ fontSize: 36 }} />
      </Box>
      <Typography color="text.secondary">{label}</Typography>
    </Stack>
  )
}

/** The cue card: what the learner has to say. */
function Cue({ round, phase, showText, onShowText }) {
  const done = phase === 'feedback' || phase === 'reveal'
  if (round.kind === 'substitution') {
    const [before, after] = round.frame.split('{slot}')
    if (round.scaffold === 'audio' && !done) {
      return <SpokenCue playing={phase === 'cue'} label={phase === 'cue' ? 'Listen to the new word…' : 'Say the whole sentence'} />
    }
    return (
      <Box sx={{ textAlign: 'center' }}>
        <Typography variant="overline" color="text.secondary">
          {round.scaffold === 'full' ? 'Say the whole sentence with' : 'Same sentence — new word'}
        </Typography>
        <Typography component="div" sx={big}>
          {round.scaffold === 'full' || done ? (
            <>
              <FuriganaText text={before} />
              <Slot en={round.en}><FuriganaText text={round.cue} /></Slot>
              <FuriganaText text={after} />
            </>
          ) : (
            <>
              <Box component="span" sx={{ color: 'text.disabled', letterSpacing: 4 }}>{before ? '・・・' : ''}</Box>
              <Slot en={round.en}><FuriganaText text={round.cue} /></Slot>
              <Box component="span" sx={{ color: 'text.disabled', letterSpacing: 4 }}>{after ? '・・・' : ''}</Box>
            </>
          )}
        </Typography>
      </Box>
    )
  }

  if (round.kind === 'transformation') {
    const tag = TAGS[round.tag] ?? { ja: round.tag, en: '', color: '#455a64' }
    return (
      <Stack sx={{ alignItems: 'center' }}>
        <Typography component="div" sx={{ ...big, textAlign: 'center' }}>
          <FuriganaText text={round.source} />
        </Typography>
        {round.en && <Typography variant="body2" color="text.secondary">{round.en}</Typography>}
        <ArrowDownwardIcon sx={{ color: 'text.disabled', my: 0.5 }} />
        <Box
          sx={{
            px: 2.5, py: 0.75, borderRadius: 5, bgcolor: tag.color, color: '#fff', fontWeight: 800, fontSize: '1.2rem',
            letterSpacing: 1, boxShadow: `0 4px 14px ${alpha(tag.color, 0.4)}`,
            animation: 'tagIn 250ms ease-out', '@keyframes tagIn': { from: { transform: 'scale(0.8)', opacity: 0 }, to: { transform: 'none', opacity: 1 } },
          }}
        >
          {tag.ja} {tag.en && <Box component="span" sx={{ fontSize: '0.8rem', opacity: 0.85, ml: 0.5 }}>{tag.en}</Box>}
        </Box>
      </Stack>
    )
  }

  if (round.kind === 'expansion') {
    const color = STEP_COLORS[round.step % STEP_COLORS.length]
    const [label, labelEn] = round.label.split(/\s+(.+)/)
    return (
      <Stack sx={{ alignItems: 'center' }}>
        <Stack direction="row" sx={{ gap: 0.5, mb: 1 }}>
          {Array.from({ length: round.steps }, (_, s) => (
            <Box key={s} sx={{ width: 26, height: 6, borderRadius: 3, bgcolor: s <= round.step ? STEP_COLORS[s % STEP_COLORS.length] : 'action.hover' }} />
          ))}
        </Stack>
        <Typography component="div" sx={{ ...big, textAlign: 'center' }}>
          <FuriganaText text={round.current} />
        </Typography>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1, mt: 0.5 }}>
          <AddIcon sx={{ color }} />
          <Box sx={{ px: 1.5, py: 0.5, borderRadius: 2, bgcolor: alpha(color, 0.1), border: `2px solid ${color}`, display: 'flex', alignItems: 'baseline', gap: 1 }}>
            <Typography variant="caption" sx={{ color, fontWeight: 700 }}>{label}{labelEn ? ` · ${labelEn}` : ''}</Typography>
            <Typography sx={{ fontSize: '1.3rem', fontWeight: 700, lineHeight: 1.9, color, ...rubySx }}>
              <FuriganaText text={round.add} />
            </Typography>
          </Box>
        </Stack>
      </Stack>
    )
  }

  // response: the question is heard, not read (the text can be shown if needed)
  return (
    <Stack sx={{ alignItems: 'center' }}>
      <Chip size="small" label="Surprise question · answer freely with the pattern" color="success" variant="outlined" sx={{ mb: 1 }} />
      {showText || done ? (
        <>
          <Typography component="div" sx={{ ...big, textAlign: 'center' }}>
            <FuriganaText text={round.question} />
          </Typography>
          {round.en && <Typography variant="body2" color="text.secondary">{round.en}</Typography>}
        </>
      ) : (
        <>
          <SpokenCue playing={phase === 'cue'} label={phase === 'cue' ? 'Listen to the question…' : 'Answer the question'} />
          <Button size="small" startIcon={<VisibilityIcon />} onClick={onShowText} color="inherit">Show the question</Button>
        </>
      )}
    </Stack>
  )
}

const OUTCOMES = {
  ok: { color: 'success', icon: <CheckIcon />, label: (o) => `正解 · ${(o.ms / 1000).toFixed(1)}s` },
  slow: { color: 'warning', icon: <HourglassBottomIcon />, label: (o) => `Right, but slow · ${(o.ms / 1000).toFixed(1)}s — again later` },
  wrong: { color: 'error', icon: <CloseIcon />, label: () => 'Not quite — again later' },
  timeout: { color: 'error', icon: <HourglassBottomIcon />, label: () => "Time's up — again later" },
  error: { color: 'warning', icon: <CloseIcon />, label: () => "Couldn't check this one" },
}

function Feedback({ round, outcome }) {
  const o = OUTCOMES[outcome.status]
  return (
    <Box sx={{ mt: 2.5, textAlign: 'center' }}>
      <Chip
        icon={o.icon}
        color={o.color}
        label={o.label(outcome)}
        sx={{ fontWeight: 700, fontSize: '1rem', height: 36, px: 1, animation: 'pop 200ms ease-out', '@keyframes pop': { from: { transform: 'scale(0.7)' }, to: { transform: 'none' } } }}
      />
      {round.kind === 'response' ? (
        <Box sx={{ mt: 1.5 }}>
          {outcome.said && <Typography color="text.secondary">You said: {outcome.said}</Typography>}
          {outcome.comment && <Typography sx={{ mt: 0.5 }}>{outcome.comment}</Typography>}
          {outcome.better && outcome.status !== 'ok' && (
            <Typography sx={{ fontSize: '1.25rem', lineHeight: 2.1, mt: 0.5, ...rubySx }}>
              <FuriganaText text={outcome.better} />
            </Typography>
          )}
        </Box>
      ) : (
        <Box sx={{ mt: 1.5 }}>
          <Typography sx={{ fontSize: '1.3rem', lineHeight: 2.1, ...rubySx }}>
            {outcome.diff && outcome.status === 'wrong' ? (
              <Marked tokens={outcome.diff.original} side="original" />
            ) : (
              <FuriganaText text={round.model} />
            )}
          </Typography>
          {outcome.said && outcome.status !== 'ok' && (
            <Typography color="text.secondary">
              You said:{' '}
              {outcome.diff ? <Marked tokens={outcome.diff.said} side="said" /> : outcome.said}
            </Typography>
          )}
        </Box>
      )}
    </Box>
  )
}

function Summary({ rounds, results, onAgain, onRestart, onExit }) {
  const first = rounds.map((r, i) => ({ round: r, outcome: results[i] })).filter((x) => !x.round.retry && x.outcome)
  const counted = first.filter((x) => x.outcome.status !== 'error')
  const correct = counted.filter((x) => ['ok', 'slow'].includes(x.outcome.status)).length
  const fast = counted.filter((x) => x.outcome.status === 'ok').length
  const times = counted.filter((x) => x.outcome.ms != null && ['ok', 'slow'].includes(x.outcome.status)).map((x) => x.outcome.ms)
  const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length / 1000 : null
  const weak = first.filter((x) => x.outcome.status !== 'ok')
  const stat = (value, label, color) => (
    <Box sx={{ textAlign: 'center', minWidth: 110 }}>
      <Typography fontWeight={800} fontSize="1.8rem" color={color}>{value}</Typography>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
    </Box>
  )

  return (
    <Box>
      <Typography variant="h6" fontWeight={700} sx={{ mb: 1.5 }}>Session done</Typography>
      <Stack direction="row" sx={{ gap: 3, flexWrap: 'wrap', mb: 2.5 }}>
        {stat(`${correct}/${counted.length}`, 'right first time', 'text.primary')}
        {stat(`${fast}/${counted.length}`, 'automatic (in time)', 'success.main')}
        {stat(avg != null ? `${avg.toFixed(1)}s` : '—', 'average reaction', 'text.primary')}
      </Stack>

      {weak.length > 0 && (
        <>
          <Typography variant="overline" color="text.secondary">To work on</Typography>
          {weak.map(({ round, outcome }) => {
            const o = OUTCOMES[outcome.status]
            return (
              <Stack key={round.id} direction="row" sx={{ alignItems: 'center', gap: 2, py: 0.75, borderTop: 1, borderColor: 'divider' }}>
                <Typography sx={{ flex: 1, fontSize: '1.05rem', lineHeight: 2, ...rubySx }}>
                  <FuriganaText text={round.kind === 'response' ? round.question : round.model} />
                </Typography>
                <Chip size="small" color={o.color} icon={o.icon} label={outcome.ms != null && outcome.status === 'slow' ? `${(outcome.ms / 1000).toFixed(1)}s` : outcome.status} />
              </Stack>
            )
          })}
        </>
      )}

      <Stack direction="row" sx={{ gap: 1.5, mt: 2.5, flexWrap: 'wrap' }}>
        {weak.length > 0 && (
          <Button variant="contained" startIcon={<ReplayIcon />} onClick={() => onAgain(weak.map((x) => x.round))} sx={{ borderRadius: 5 }}>
            Drill these {weak.length} again
          </Button>
        )}
        <Button variant={weak.length ? 'outlined' : 'contained'} startIcon={<ReplayIcon />} onClick={onRestart} sx={{ borderRadius: 5 }}>
          Whole drill again
        </Button>
        <Button onClick={onExit} sx={{ borderRadius: 5 }}>Back to patterns</Button>
      </Stack>
    </Box>
  )
}

export default function DrillSession({ pattern, kind, rounds: initial, model, seconds, silent, warmup = true, onRecord, onAgain, onRestart, onExit }) {
  const limit = seconds * 1000
  const type = DRILL_TYPES[kind]
  const [rounds, setRounds] = useState(initial)
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState(warmup ? 'warmup' : 'ready') // warmup | ready | cue | answer | check | reveal | feedback | paused | summary
  const [heard, setHeard] = useState('')
  const [outcome, setOutcome] = useState(null)
  const [results, setResults] = useState({}) // round index -> outcome
  const [timerStart, setTimerStart] = useState(null)
  const [showText, setShowText] = useState(false)
  const [error, setError] = useState('')
  const roundsRef = useRef(initial)
  const resultsRef = useRef({})
  const runRef = useRef(0) // each round run has a token; anything from an older run is ignored
  const live = useRef({ timers: {} })
  const pausedFrom = useRef(null)
  const phaseRef = useRef(phase)
  phaseRef.current = phase

  const cleanup = () => {
    const l = live.current
    l.listener?.abort()
    Object.values(l.timers).forEach(clearTimeout)
    live.current = { timers: {}, t0: l.t0 }
    stopSpeaking()
  }

  useEffect(
    () => () => {
      runRef.current += 1
      cleanup()
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const finish = () => {
    runRef.current += 1
    cleanup()
    const list = roundsRef.current
    const first = list.map((r, i) => [r, resultsRef.current[i]]).filter(([r, o]) => !r.retry && o && o.status !== 'error')
    if (first.length >= 3 && onRecord) { // a session ended after a round or two doesn't move the mastery bar
      onRecord({
        type: kind,
        total: first.length,
        correct: first.filter(([, o]) => o.status === 'ok' || o.status === 'slow').length,
        fast: first.filter(([, o]) => o.status === 'ok').length,
      })
    }
    setPhase('summary')
  }

  const advance = (i) => {
    if (i + 1 < roundsRef.current.length) play(i + 1)
    else finish()
  }

  const conclude = (i, result, { quiet = false } = {}) => {
    const token = runRef.current
    const round = roundsRef.current[i]
    setOutcome(result)
    setPhase('feedback')
    resultsRef.current = { ...resultsRef.current, [i]: result }
    setResults(resultsRef.current)
    if (result.status !== 'ok' && result.status !== 'error' && !round.retry) {
      roundsRef.current = [...roundsRef.current, { ...round, id: `${round.id}r`, retry: true }]
      setRounds(roundsRef.current)
    }
    const next = (ms) => {
      if (runRef.current === token) live.current.timers.next = setTimeout(() => advance(i), ms)
    }
    if (quiet) return next(500)
    // Every round ends with the model answer, said aloud.
    const say = round.kind === 'response' ? (result.status === 'ok' ? null : result.better) : round.model
    const pause = result.status === 'ok' ? 600 : 1500
    if (say) speak(say, { rate: 1, onEnd: () => next(pause) })
    else next(round.kind === 'response' ? 2200 : pause)
  }

  const evaluate = async (i, said, ms, token) => {
    setPhase('check')
    const round = roundsRef.current[i]
    try {
      if (round.kind === 'response') {
        const { data } = await judgeAnswer(round.question, said, pattern.pattern)
        if (runRef.current !== token) return
        conclude(i, { status: data.ok ? (ms <= limit ? 'ok' : 'slow') : 'wrong', ms, said, better: data.better, comment: data.comment })
      } else {
        const r = await check(round.answers, said)
        if (runRef.current !== token) return
        const right = r.score >= PASS
        conclude(i, { status: right ? (ms <= limit ? 'ok' : 'slow') : 'wrong', ms, said, diff: r })
      }
    } catch {
      if (runRef.current !== token) return
      conclude(i, { status: 'error', ms, said })
    }
  }

  const play = (i) => {
    cleanup()
    const token = ++runRef.current
    const alive = () => runRef.current === token
    const round = roundsRef.current[i]
    setIndex(i)
    setHeard('')
    setOutcome(null)
    setShowText(false)

    const begin = () => {
      if (!alive()) return
      const t0 = performance.now()
      live.current.t0 = t0
      setTimerStart(t0)
      setPhase('answer')
      if (silent) return // waits for Space: reveal

      const timers = live.current.timers
      let speechAt = null
      let text = ''
      let finished = false
      const end = () => {
        if (finished || !alive()) return
        finished = true
        clearTimeout(timers.silence)
        clearTimeout(timers.limit)
        clearTimeout(timers.max)
        listener.abort()
        if (!text.trim()) conclude(i, { status: 'timeout' })
        else evaluate(i, text, (speechAt ?? performance.now()) - t0, token)
      }
      const listener = listen({
        onSpeechStart: () => {
          speechAt ??= performance.now()
        },
        onText: (t) => {
          speechAt ??= performance.now()
          text = t
          setHeard(t)
          clearTimeout(timers.silence)
          timers.silence = setTimeout(end, SILENCE_MS)
        },
        onEnd: end,
        onError: (e) => {
          if (['not-allowed', 'service-not-allowed', 'network', 'start'].includes(e)) {
            finished = true
            runRef.current += 1
            cleanup()
            setError(
              e === 'network'
                ? 'Speech recognition needs an internet connection.'
                : 'The microphone is blocked. Allow it in the browser, or use silent mode.',
            )
            pausedFrom.current = 'answer'
            setPhase('paused')
          }
        },
      })
      live.current.listener = listener
      timers.limit = setTimeout(() => speechAt == null && end(), limit)
      timers.max = setTimeout(end, limit + MORE_MS)
    }

    if (round.audio) {
      setPhase('cue')
      speak(round.audio, { rate: 0.95, onEnd: () => alive() && (live.current.timers.cue = setTimeout(begin, 150)) })
    } else {
      begin()
    }
  }

  const startDrill = () => {
    stopSpeaking()
    setError('')
    beep(660)
    setTimeout(() => play(0), 250)
  }

  const pause = () => {
    pausedFrom.current = phaseRef.current
    runRef.current += 1
    cleanup()
    setPhase('paused')
  }

  const resume = () => {
    setError('')
    if (pausedFrom.current === 'feedback') advance(index)
    else play(index)
  }

  // Silent mode: say it in your head, reveal, grade yourself.
  const reveal = () => {
    live.current.revealMs = performance.now() - live.current.t0
    setPhase('reveal')
    const round = roundsRef.current[index]
    if (round.kind !== 'response') speak(round.model, { rate: 1 })
  }

  const grade = (got) => {
    stopSpeaking()
    const ms = live.current.revealMs
    conclude(index, { status: got ? (ms <= limit ? 'ok' : 'slow') : 'wrong', ms }, { quiet: true })
  }

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, textarea, [contenteditable]')) return
      const ph = phaseRef.current
      if (e.code === 'Space') {
        e.preventDefault()
        if (ph === 'warmup' || ph === 'ready') startDrill()
        else if (ph === 'answer' && silent) reveal()
        else if (ph === 'paused') resume()
        else if (['cue', 'answer', 'check', 'feedback'].includes(ph)) pause()
      } else if (ph === 'reveal' && (e.key === '1' || e.key === 'ArrowRight')) grade(true)
      else if (ph === 'reveal' && (e.key === '2' || e.key === 'ArrowLeft')) grade(false)
      else if (e.key === 'Escape' && !['summary', 'warmup', 'ready'].includes(ph)) finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const round = rounds[index]
  const running = ['cue', 'answer', 'check', 'reveal', 'feedback', 'paused'].includes(phase)
  const firstCount = rounds.filter((r) => !r.retry).length

  return (
    <Paper elevation={2} sx={{ borderRadius: 3, overflow: 'hidden', maxWidth: 960, mx: 'auto' }}>
      {/* Header */}
      <Stack
        direction="row"
        sx={{ alignItems: 'center', gap: 1.5, px: 2.5, py: 1.25, bgcolor: alpha(type.color, 0.08), borderBottom: 1, borderColor: 'divider', flexWrap: 'wrap' }}
      >
        <type.icon sx={{ color: type.color }} />
        <Typography fontWeight={700} sx={{ ...rubySx }}>
          <FuriganaText text={pattern.pattern} />
        </Typography>
        <Typography color="text.secondary">
          {type.ja} · {type.en}
        </Typography>
        <Box sx={{ flex: 1 }} />
        {running && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mr: 0.5 }}>
              {Math.min(index + 1, rounds.length)} / {rounds.length}
            </Typography>
            <Tooltip title={phase === 'paused' ? 'Resume (Space)' : 'Pause (Space)'}>
              <IconButton size="small" onClick={phase === 'paused' ? resume : pause}>
                {phase === 'paused' ? <PlayArrowIcon /> : <PauseIcon />}
              </IconButton>
            </Tooltip>
            <Tooltip title="End the session (Esc)">
              <IconButton size="small" onClick={finish}>
                <CloseIcon />
              </IconButton>
            </Tooltip>
          </>
        )}
        {!running && phase !== 'summary' && (
          <Button size="small" color="inherit" onClick={onExit}>Back</Button>
        )}
      </Stack>

      {/* Progress: one dot per round; retries are marked ↻ */}
      {running && (
        <Stack direction="row" sx={{ gap: 0.5, px: 2.5, pt: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {rounds.map((r, i) => {
            const o = results[i]
            const color = o ? `${OUTCOMES[o.status].color}.main` : i === index ? 'primary.main' : 'action.disabledBackground'
            return (
              <Box
                key={r.id}
                title={r.retry ? 'again' : undefined}
                sx={{
                  width: r.retry ? 12 : 10, height: 10, borderRadius: r.retry ? 1 : '50%', bgcolor: color,
                  outline: i === index ? 2 : 0, outlineColor: 'primary.light', outlineOffset: 1,
                  ml: i === firstCount ? 1.5 : 0,
                }}
              />
            )
          })}
        </Stack>
      )}

      <Box sx={{ p: { xs: 2, md: 3.5 } }}>
        {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}

        {(phase === 'warmup' || phase === 'ready') && (
          <Box>
            {phase === 'warmup' && model && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="overline" color="text.secondary">Warm up · shadow the model sentence first (optional)</Typography>
                <Typography sx={{ ...big, mt: -0.5 }}>
                  <FuriganaText text={model} />
                </Typography>
                <ShadowPanel text={model} />
              </Box>
            )}
            <Stack direction="row" sx={{ alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Button
                variant="contained"
                size="large"
                startIcon={<MicIcon />}
                onClick={startDrill}
                sx={{ borderRadius: 5, px: 3, bgcolor: type.color, '&:hover': { bgcolor: alpha(type.color, 0.85) } }}
              >
                Start drill · {rounds.length} rounds
              </Button>
              <Typography variant="body2" color="text.secondary">
                {silent
                  ? `Silent mode: say each answer in your head, press Space to check it, then 1 = got it, 2 = missed.`
                  : `Answer out loud within ${seconds} seconds. The microphone opens by itself. Space pauses, Esc ends.`}
              </Typography>
            </Stack>
          </Box>
        )}

        {running && round && (
          <Box>
            <Box sx={{ minHeight: 190, display: 'grid', placeItems: 'center' }}>
              <Cue round={round} phase={phase} showText={showText} onShowText={() => setShowText(true)} />
            </Box>

            {/* Timer and what's heard */}
            <Stack sx={{ alignItems: 'center', mt: 2, minHeight: 110 }}>
              {phase === 'answer' && (
                <>
                  <TimerRing start={timerStart} limit={limit} running />
                  {silent ? (
                    <Button variant="outlined" sx={{ mt: 1.5, borderRadius: 5 }} onClick={reveal}>
                      Check answer (Space)
                    </Button>
                  ) : (
                    <Typography sx={{ mt: 1, fontSize: '1.15rem', minHeight: 32 }} color={heard ? 'text.primary' : 'text.disabled'}>
                      {heard || '🎤 …'}
                    </Typography>
                  )}
                </>
              )}
              {phase === 'check' && (
                <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mt: 2 }}>
                  <CircularProgress size={20} />
                  <Typography color="text.secondary">
                    {round.kind === 'response' ? 'Claude is checking your answer…' : heard}
                  </Typography>
                </Stack>
              )}
              {phase === 'reveal' && (
                <Box sx={{ textAlign: 'center' }}>
                  {round.kind !== 'response' && (
                    <Typography sx={{ fontSize: '1.3rem', lineHeight: 2.1, ...rubySx }}>
                      <FuriganaText text={round.model} />
                    </Typography>
                  )}
                  <Stack direction="row" sx={{ gap: 1.5, justifyContent: 'center', mt: 1 }}>
                    <Button variant="contained" color="success" startIcon={<CheckIcon />} onClick={() => grade(true)}>Got it (1)</Button>
                    <Button variant="outlined" color="error" startIcon={<CloseIcon />} onClick={() => grade(false)}>Missed (2)</Button>
                  </Stack>
                </Box>
              )}
              {phase === 'feedback' && outcome && <Feedback round={round} outcome={outcome} />}
              {phase === 'paused' && (
                <Button variant="contained" size="large" startIcon={<PlayArrowIcon />} onClick={resume} sx={{ borderRadius: 5, mt: 2 }}>
                  Resume (Space)
                </Button>
              )}
            </Stack>
          </Box>
        )}

        {phase === 'summary' && (
          <Summary rounds={rounds} results={results} onAgain={onAgain} onRestart={onRestart} onExit={onExit} />
        )}
      </Box>
    </Paper>
  )
}
