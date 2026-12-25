// 影子跟讀 (shadowing): hear a sentence, say it, and see how close it was.
//
// Speech recognition writes down what the learner said; both texts are turned into hiragana readings on the
// server (MeCab) and compared sound by sound, so 橋 / はし or 行く / いく still count as right. The learner's
// voice is also recorded, to play back next to the original.

import { useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, LinearProgress, Stack, ToggleButton,
  ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import CloseIcon from '@mui/icons-material/Close'
import HeadphonesIcon from '@mui/icons-material/Headphones'
import HearingIcon from '@mui/icons-material/Hearing'
import MicIcon from '@mui/icons-material/Mic'
import PersonIcon from '@mui/icons-material/Person'
import ReplayIcon from '@mui/icons-material/Replay'
import StopIcon from '@mui/icons-material/Stop'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import { getReadings } from '../api/client'
import { beep, compare, getBest, readJson, saveBest, verdict, writeJson } from '../pronunciation'
import { getRecognition, speak, stopSpeaking } from '../speech'
import { FuriganaText, rubySx } from './Furigana'

const PREFS_KEY = 'shadowPrefs'
const SPEEDS = [0.6, 0.8, 1]
const SILENCE_MS = 1400 // after the learner stops talking, the attempt ends
const NOTHING_MS = 6000 // ...or this long after their turn starts if they say nothing

const MODES = {
  repeat: { label: 'Listen → Repeat', hint: 'Hear the sentence, then say it after the beep.' },
  shadow: { label: 'Shadow along', hint: 'Speak along with the voice, a moment behind it.' },
}

export const canShadow = () => typeof window !== 'undefined' && !!getRecognition()
export { getBest }

const STATUS_SX = {
  ok: { borderBottom: '2px solid', borderColor: 'success.light' },
  partial: { bgcolor: (t) => alpha(t.palette.warning.main, 0.18), borderBottom: '2px solid', borderColor: 'warning.main' },
  missed: { bgcolor: (t) => alpha(t.palette.error.main, 0.14), color: 'error.dark', borderBottom: '2px dashed', borderColor: 'error.main' },
  extra: { bgcolor: (t) => alpha(t.palette.warning.main, 0.18), color: 'warning.dark' },
}

/** A sentence word by word, each marked by how well it was said. */
export function Marked({ tokens, side }) {
  return tokens.map((t, i) => {
    const status = side === 'said' ? (t.status === 'missed' ? 'extra' : null) : t.status
    return (
      <Box key={i} component="span" sx={{ borderRadius: 0.5, px: status ? 0.15 : 0, ...(status ? STATUS_SX[status] : null) }}>
        {side === 'said' ? t.surface : <FuriganaText text={t.surface} />}
      </Box>
    )
  })
}

export function Legend() {
  const dot = (status, label) => (
    <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5 }}>
      <Box sx={{ width: 14, height: 10, borderRadius: 0.5, ...STATUS_SX[status] }} />
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Stack>
  )
  return (
    <Stack direction="row" sx={{ gap: 1.5, flexWrap: 'wrap' }}>
      {dot('ok', 'said right')}
      {dot('partial', 'partly')}
      {dot('missed', 'missed')}
      {dot('extra', 'different / extra')}
    </Stack>
  )
}

export function ScoreRing({ score }) {
  const v = verdict(score)
  return (
    <Box sx={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
      <CircularProgress variant="determinate" value={100} size={72} thickness={5} sx={{ color: 'action.hover', position: 'absolute' }} />
      <CircularProgress variant="determinate" value={score} size={72} thickness={5} color={v.color} />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography fontWeight={800} fontSize="1.25rem">
          {score}
          <Typography component="span" variant="caption" fontWeight={700}>%</Typography>
        </Typography>
      </Box>
    </Box>
  )
}

const pulse = {
  animation: 'shadowPulse 1.2s ease-in-out infinite',
  '@keyframes shadowPulse': {
    '0%, 100%': { boxShadow: '0 0 0 0 rgba(211,47,47,0.45)' },
    '50%': { boxShadow: '0 0 0 10px rgba(211,47,47,0)' },
  },
}

/**
 * Practice one sentence. In the Vocabulary tab it opens under the example (with onClose); in the Practice tab it
 * is one step of a session (autoStart: the attempt starts as soon as it shows).
 */
export default function ShadowPanel({ text, onClose, onScore, autoStart = false }) {
  const [prefs, setPrefs] = useState(() => ({ mode: 'repeat', rate: 0.8, ...readJson(PREFS_KEY, {}) }))
  const [phase, setPhase] = useState('idle') // idle | playing | recording | checking | done
  const [heard, setHeard] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [recording, setRecording] = useState(null) // object URL of the learner's voice
  const [playing, setPlaying] = useState(null) // 'original' | 'mine' | 'both'
  const [best, setBest] = useState(() => getBest(text))
  const [newBest, setNewBest] = useState(false)
  const session = useRef(null)
  const audio = useRef(null)
  const recordingRef = useRef(null)
  const playId = useRef(0) // a stopped playback must not go on to its second half

  const setPref = (key, value) => {
    if (value == null) return
    const next = { ...prefs, [key]: value }
    setPrefs(next)
    writeJson(PREFS_KEY, next)
  }

  const stopPlayback = () => {
    playId.current += 1
    audio.current?.pause()
    audio.current = null
    stopSpeaking()
    setPlaying(null)
  }

  const release = (s) => {
    clearTimeout(s.silence)
    clearTimeout(s.max)
    s.stream?.getTracks().forEach((t) => t.stop())
  }

  /** Abandon the attempt without scoring it. */
  const abort = () => {
    const s = session.current
    session.current = null
    if (!s) return
    s.finished = true
    stopSpeaking()
    try {
      s.rec?.abort()
    } catch {
      // already stopped
    }
    if (s.recorder?.state === 'recording') {
      s.recorder.onstop = null
      s.recorder.stop()
    }
    release(s)
  }

  useEffect(
    () => () => {
      abort()
      audio.current?.pause()
      if (recordingRef.current) URL.revokeObjectURL(recordingRef.current)
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const check = async (said) => {
    setPhase('checking')
    try {
      const { data } = await getReadings([text, said])
      const r = compare(data.results[0], data.results[1])
      setResult(r)
      const improved = saveBest(text, r.score)
      setNewBest(improved && best != null)
      if (improved) setBest(r.score)
      onScore?.(r.score)
      setPhase('done')
    } catch {
      setError("Couldn't check the sentence. Try again.")
      setPhase('idle')
    }
  }

  /** End the learner's turn and score it. */
  const finish = () => {
    const s = session.current
    if (!s || s.finished) return
    s.finished = true
    session.current = null
    stopSpeaking()
    try {
      s.rec?.stop()
    } catch {
      // already stopped
    }
    if (s.recorder?.state === 'recording') {
      s.recorder.onstop = () => {
        const url = URL.createObjectURL(new Blob(s.chunks, { type: s.recorder.mimeType }))
        if (recordingRef.current) URL.revokeObjectURL(recordingRef.current)
        recordingRef.current = url
        setRecording(url)
        release(s)
      }
      s.recorder.stop()
    } else {
      release(s)
    }
    const said = s.transcript.trim()
    if (s.error) {
      setError(s.error)
      setPhase('idle')
    } else if (!said) {
      setError("I didn't hear anything. Try again a little louder or closer to the microphone.")
      setPhase('idle')
    } else {
      check(said)
    }
  }

  const start = async () => {
    abort()
    stopPlayback()
    setError('')
    setResult(null)
    setHeard('')
    setNewBest(false)
    const Recognition = getRecognition()
    if (!Recognition) {
      setError('This browser has no speech recognition. Try Chrome or Edge.')
      return
    }
    const s = { transcript: '', heardAny: false, ttsDone: false, finished: false, chunks: [] }
    session.current = s

    // The microphone, to record the learner's voice for playback. Recognition opens its own.
    try {
      s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      if (window.MediaRecorder) {
        s.recorder = new MediaRecorder(s.stream)
        s.recorder.ondataavailable = (e) => e.data.size && s.chunks.push(e.data)
      }
    } catch {
      if (session.current === s) session.current = null
      setError('Microphone access is blocked. Allow it in the browser to practice speaking.')
      return
    }
    if (session.current !== s) return release(s) // stopped while asking for the microphone

    const armSilence = () => {
      clearTimeout(s.silence)
      if (s.ttsDone) s.silence = setTimeout(finish, s.heardAny ? SILENCE_MS : NOTHING_MS)
    }

    const listen = () => {
      if (s.finished) return
      const rec = new Recognition()
      rec.lang = 'ja-JP'
      rec.continuous = true
      rec.interimResults = true
      rec.onresult = (e) => {
        s.transcript = Array.from(e.results, (r) => r[0].transcript).join('')
        s.heardAny = !!s.transcript.trim()
        setHeard(s.transcript)
        armSilence()
      }
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') s.error = 'Speech recognition is blocked. Allow the microphone in the browser.'
        else if (e.error === 'network') s.error = 'Speech recognition needs an internet connection.'
      }
      rec.onend = finish // Chrome ends by itself after a long silence
      s.rec = rec
      try {
        rec.start()
      } catch {
        s.error = "Couldn't start speech recognition."
        return finish()
      }
      if (s.recorder?.state === 'inactive') s.recorder.start()
      s.max = setTimeout(finish, 10000 + (text.length * 450) / prefs.rate)
      setPhase('recording')
      armSilence()
    }

    if (prefs.mode === 'repeat') {
      setPhase('playing')
      speak(text, {
        rate: prefs.rate,
        onEnd: () => {
          if (s.finished) return
          s.ttsDone = true
          beep()
          setTimeout(listen, 200)
        },
      })
    } else {
      listen()
      speak(text, {
        rate: prefs.rate,
        onEnd: () => {
          s.ttsDone = true
          if (!s.finished) armSilence()
        },
      })
    }
  }

  // In a session the next sentence starts by itself. A timer, not a direct call, so React's double effect
  // run in development starts it only once.
  useEffect(() => {
    if (!autoStart) return
    const t = setTimeout(start, 400)
    return () => clearTimeout(t)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = () => {
    abort()
    setPhase(result ? 'done' : 'idle')
  }

  const playOriginal = (then) => {
    stopPlayback()
    setPlaying(then ? 'both' : 'original')
    const id = playId.current
    speak(text, {
      rate: prefs.rate,
      onEnd: () => {
        if (playId.current !== id) return
        if (then) then()
        else setPlaying(null)
      },
    })
  }

  const playMine = (fromBoth) => {
    if (!fromBoth) stopPlayback()
    if (!recording) return setPlaying(null)
    const a = new Audio(recording)
    audio.current = a
    setPlaying(fromBoth ? 'both' : 'mine')
    a.onended = () => setPlaying(null)
    a.play().catch(() => setPlaying(null))
  }

  const toggle = (which, play) => (playing === which ? stopPlayback() : play())
  const busy = phase === 'playing' || phase === 'recording' || phase === 'checking'
  const practice = result ? [...new Map(result.original.filter((t) => t.status === 'missed' || t.status === 'partial').map((t) => [t.surface, t])).values()] : []

  return (
    <Box
      sx={{
        mt: 1.25,
        p: 1.75,
        borderRadius: 2,
        border: 1,
        borderColor: (t) => alpha(t.palette.secondary.main, 0.35),
        bgcolor: (t) => alpha(t.palette.secondary.main, 0.05),
      }}
    >
      {/* Settings */}
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
        <Typography fontWeight={700} sx={{ mr: 0.5 }}>
          影子跟讀 <Typography component="span" variant="body2" color="text.secondary">Shadowing</Typography>
        </Typography>
        <ToggleButtonGroup size="small" exclusive value={prefs.mode} onChange={(_, v) => setPref('mode', v)} disabled={busy}>
          {Object.entries(MODES).map(([key, m]) => (
            <ToggleButton key={key} value={key} sx={{ textTransform: 'none', py: 0.25, px: 1.25 }}>
              {m.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <ToggleButtonGroup size="small" exclusive value={prefs.rate} onChange={(_, v) => setPref('rate', v)} disabled={busy}>
          {SPEEDS.map((r) => (
            <Tooltip key={r} title={r === 1 ? 'Normal speed' : 'Slower'}>
              <ToggleButton value={r} sx={{ textTransform: 'none', py: 0.25, px: 1 }}>{r}×</ToggleButton>
            </Tooltip>
          ))}
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        {best != null && (
          <Chip size="small" variant="outlined" color={verdict(best).color} label={`Best ${best}%`} />
        )}
        {onClose && (
          <Tooltip title="Close">
            <IconButton size="small" onClick={() => (abort(), stopPlayback(), onClose())}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      {error && (
        <Alert severity="warning" sx={{ mb: 1.5 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {/* The attempt */}
      {phase === 'idle' && (
        <Stack direction="row" sx={{ alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <Button variant="contained" color="secondary" startIcon={<MicIcon />} onClick={start} sx={{ borderRadius: 5, px: 2.5 }}>
            Start
          </Button>
          <Box>
            <Typography variant="body2">{MODES[prefs.mode].hint}</Typography>
            {prefs.mode === 'shadow' && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <HeadphonesIcon sx={{ fontSize: 14 }} /> Use headphones, so the microphone hears only you.
              </Typography>
            )}
          </Box>
        </Stack>
      )}

      {phase === 'playing' && (
        <Stack direction="row" sx={{ alignItems: 'center', gap: 2 }}>
          <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'secondary.main', color: 'secondary.contrastText' }}>
            <HearingIcon />
          </Box>
          <Box sx={{ flex: 1 }}>
            <Typography fontWeight={600}>Listen…</Typography>
            <LinearProgress color="secondary" sx={{ mt: 0.75, borderRadius: 1 }} />
          </Box>
          <Button onClick={cancel} startIcon={<StopIcon />}>Stop</Button>
        </Stack>
      )}

      {phase === 'recording' && (
        <Stack direction="row" sx={{ alignItems: 'center', gap: 2 }}>
          <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'error.main', color: '#fff', flexShrink: 0, ...pulse }}>
            <MicIcon />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontWeight={600}>{prefs.mode === 'repeat' ? 'Your turn — say it now' : 'Speak along with the voice'}</Typography>
            <Typography color={heard ? 'text.primary' : 'text.disabled'} sx={{ fontSize: '1.05rem' }}>
              {heard || '…'}
            </Typography>
          </Box>
          <Button variant="contained" color="error" onClick={finish} sx={{ borderRadius: 5 }}>Done</Button>
          <Button onClick={cancel}>Cancel</Button>
        </Stack>
      )}

      {phase === 'checking' && (
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5 }}>
          <CircularProgress size={20} color="secondary" />
          <Typography color="text.secondary">Comparing with the original…</Typography>
        </Stack>
      )}

      {phase === 'done' && result && (
        <Box>
          <Stack direction="row" sx={{ gap: 2, alignItems: 'center' }}>
            <ScoreRing score={result.score} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700} color={`${verdict(result.score).color}.main`}>
                {verdict(result.score).text}
                {newBest && <Chip size="small" color="success" label="New best!" sx={{ ml: 1, height: 20 }} />}
              </Typography>
              <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mb: 0.25 }}>Original</Typography>
              <Typography sx={{ fontSize: '1.1rem', lineHeight: 2.1, ...rubySx }}>
                <Marked tokens={result.original} side="original" />
              </Typography>
              <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>You said</Typography>
              <Typography sx={{ fontSize: '1.05rem', lineHeight: 1.8 }}>
                <Marked tokens={result.said} side="said" />
              </Typography>
            </Box>
          </Stack>

          {practice.length > 0 && (
            <Stack direction="row" sx={{ alignItems: 'center', gap: 0.75, mt: 1.25, flexWrap: 'wrap' }}>
              <Typography variant="body2" color="text.secondary">Practice:</Typography>
              {practice.map((t) => (
                <Chip
                  key={t.surface}
                  size="small"
                  icon={<VolumeUpIcon />}
                  label={t.reading && t.reading !== t.surface ? `${t.surface}（${t.reading}）` : t.surface}
                  onClick={() => (stopPlayback(), speak(t.surface, { rate: 0.7 }))}
                  color={t.status === 'missed' ? 'error' : 'warning'}
                  variant="outlined"
                />
              ))}
            </Stack>
          )}

          <Box sx={{ mt: 1.25 }}>
            <Legend />
          </Box>

          <Stack direction="row" sx={{ gap: 1, mt: 1.5, flexWrap: 'wrap' }}>
            <Button variant="contained" color="secondary" startIcon={<ReplayIcon />} onClick={start} sx={{ borderRadius: 5 }}>
              Try again
            </Button>
            <Button
              size="small"
              variant={playing === 'original' ? 'contained' : 'outlined'}
              startIcon={playing === 'original' ? <StopIcon /> : <VolumeUpIcon />}
              onClick={() => toggle('original', () => playOriginal())}
            >
              Original
            </Button>
            {recording && (
              <>
                <Button
                  size="small"
                  variant={playing === 'mine' ? 'contained' : 'outlined'}
                  startIcon={playing === 'mine' ? <StopIcon /> : <PersonIcon />}
                  onClick={() => toggle('mine', () => playMine())}
                >
                  My voice
                </Button>
                <Tooltip title="The original, then your voice">
                  <Button
                    size="small"
                    variant={playing === 'both' ? 'contained' : 'outlined'}
                    startIcon={playing === 'both' ? <StopIcon /> : <VolumeUpIcon />}
                    onClick={() => toggle('both', () => playOriginal(() => playMine(true)))}
                  >
                    Compare
                  </Button>
                </Tooltip>
              </>
            )}
          </Stack>
        </Box>
      )}
    </Box>
  )
}
