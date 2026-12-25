import { useEffect, useRef, useState } from 'react'
import {
  Alert, Badge, Box, Button, CircularProgress, Drawer, IconButton, Paper, Snackbar, Stack,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery,
} from '@mui/material'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import HistoryIcon from '@mui/icons-material/History'
import MicIcon from '@mui/icons-material/Mic'
import MicOffIcon from '@mui/icons-material/MicOff'
import StopCircleIcon from '@mui/icons-material/StopCircle'
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import TranslateIcon from '@mui/icons-material/Translate'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import {
  clearTranslationHistory, deleteTranslation, getTranslationHistory, starTranslation, translateText,
} from '../api/client'
import { canSpeak, getRecognition, speak, stopSpeaking } from '../speech'
import { FuriganaText, rubySx } from './Furigana'
import TranslationHistory from './TranslationHistory'

// Japanese is always on one side; the other side ("partner") is English or Traditional Chinese.
const LANGUAGES = {
  ja: { name: '日本語', short: '日本語', speech: 'ja-JP', placeholder: '日本語で入力するか、🎤で話してください…' },
  en: { name: 'English', short: 'EN', speech: 'en-US', placeholder: 'Type, or speak with 🎤, in English…' },
  'zh-TW': { name: '繁體中文', short: '繁中', speech: 'zh-TW', placeholder: '輸入中文，或按 🎤 說話…' },
}
const PARTNERS = ['en', 'zh-TW']
const PARTNER_KEY = 'translatePartner'
const JA_SOURCE_KEY = 'translateJaSource'
const HISTORY_OPEN_KEY = 'translateHistoryOpen'
const HISTORY_WIDTH = 380

function readSetting(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

function writeSetting(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // not remembered, still works
  }
}

// Furigana after kanji, e.g. 寿司(すし): read once, not twice.
const withoutFurigana = (text) => text.replace(/[(（][\u3040-\u30ff・ー\s]+[)）]/g, '')

const paneSx = {
  flex: 1,
  minHeight: { xs: 260, md: 0 },
  display: 'flex',
  flexDirection: 'column',
  borderRadius: 3,
  overflow: 'hidden',
}

const paneHeaderSx = {
  display: 'flex',
  alignItems: 'center',
  gap: 1,
  px: 2,
  py: 1,
  borderBottom: 1,
  borderColor: 'divider',
  height: 57,
  flexShrink: 0,
}

const textSx = { fontSize: '1.35rem', lineHeight: 2.1, ...rubySx }

const segmentSx = {
  px: 2.25,
  py: 0.5,
  fontWeight: 600,
  fontSize: '0.95rem',
  textTransform: 'none',
  '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'primary.main', color: 'primary.contrastText' },
}

/**
 * One side of the language bar: Japanese is a fixed label, the other side picks English or 繁體中文.
 */
function LanguageSlot({ lang, partner, onPartnerChange, align }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: align, minWidth: 0 }}>
      {lang === 'ja' ? (
        <Box
          sx={{
            px: 2.5,
            py: 0.85,
            borderRadius: 5,
            border: 1,
            borderColor: 'divider',
            fontWeight: 600,
            fontSize: '0.95rem',
            bgcolor: 'background.paper',
          }}
        >
          🇯🇵 日本語
        </Box>
      ) : (
        <ToggleButtonGroup
          value={partner}
          exclusive
          size="small"
          onChange={(_, v) => v && onPartnerChange(v)}
          aria-label="Language to translate with"
          sx={{
            p: 0.4,
            gap: 0.4,
            borderRadius: 5,
            border: 1,
            borderColor: 'divider',
            bgcolor: 'background.paper',
            '& .MuiToggleButtonGroup-grouped': { border: 0, borderRadius: '20px !important', m: 0 },
          }}
        >
          {PARTNERS.map((p) => (
            <ToggleButton key={p} value={p} sx={segmentSx}>
              {p === 'en' ? '🇺🇸 English' : '🇹🇼 繁體中文'}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
    </Box>
  )
}

export default function Translate() {
  const [partner, setPartner] = useState(() => {
    const saved = readSetting(PARTNER_KEY, 'en')
    return PARTNERS.includes(saved) ? saved : 'en'
  })
  const [jaIsSource, setJaIsSource] = useState(() => readSetting(JA_SOURCE_KEY, 'false') === 'true')
  const [input, setInput] = useState('')
  const [result, setResult] = useState('')
  const [translated, setTranslated] = useState(null) // {text, source, target, id?} the result is a translation of
  const [history, setHistory] = useState([]) // saved translations, newest first
  // Docked panel on wide screens (remembered), drawer on narrow ones (always starts closed).
  const [dockOpen, setDockOpen] = useState(() => readSetting(HISTORY_OPEN_KEY, 'true') === 'true')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const isDesktop = useMediaQuery((theme) => theme.breakpoints.up('md'))
  const historyOpen = isDesktop ? dockOpen : drawerOpen
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const [notice, setNotice] = useState('')
  const [swapTurns, setSwapTurns] = useState(0) // spins the swap icon
  const recognitionRef = useRef(null)
  const requestRef = useRef(0) // only the latest translation request may set the result

  const source = jaIsSource ? 'ja' : partner
  const target = jaIsSource ? partner : 'ja'

  useEffect(() => () => {
    recognitionRef.current?.abort()
    stopSpeaking()
  }, [])

  useEffect(() => {
    getTranslationHistory()
      .then(({ data }) => setHistory(data))
      .catch(() => setNotice("Couldn't load the translation history."))
  }, [])

  const toggleHistory = (open = !historyOpen) => {
    if (isDesktop) {
      setDockOpen(open)
      writeSetting(HISTORY_OPEN_KEY, String(open))
    } else {
      setDrawerOpen(open)
    }
  }

  /** Put a saved translation back in the panels, with its languages. */
  const openEntry = (entry) => {
    recognitionRef.current?.abort()
    clearResult()
    const jaSource = entry.source === 'ja'
    const other = jaSource ? entry.target : entry.source
    setJaIsSource(jaSource)
    writeSetting(JA_SOURCE_KEY, String(jaSource))
    setPartner(other)
    writeSetting(PARTNER_KEY, other)
    setInput(entry.text)
    setResult(entry.translation)
    setTranslated({ text: entry.text, source: entry.source, target: entry.target, id: entry.id })
    if (!isDesktop) setDrawerOpen(false) // show the panels, which the drawer covers
  }

  const toggleStar = async (entry) => {
    const starred = !entry.starred
    setHistory((list) => list.map((e) => (e.id === entry.id ? { ...e, starred } : e)))
    try {
      await starTranslation(entry.id, starred)
    } catch {
      setHistory((list) => list.map((e) => (e.id === entry.id ? { ...e, starred: !starred } : e)))
      setNotice("Couldn't update the star.")
    }
  }

  const removeEntry = async (entry) => {
    const previous = history
    setHistory((list) => list.filter((e) => e.id !== entry.id))
    try {
      await deleteTranslation(entry.id)
    } catch {
      setHistory(previous)
      setNotice("Couldn't delete the translation.")
    }
  }

  const clearHistory = async () => {
    const previous = history
    setHistory((list) => list.filter((e) => e.starred))
    try {
      await clearTranslationHistory()
    } catch {
      setHistory(previous)
      setNotice("Couldn't clear the history.")
    }
  }

  const clearResult = () => {
    requestRef.current += 1
    setResult('')
    setTranslated(null)
    setError('')
    setLoading(false)
    stopSpeaking()
    setSpeaking(false)
  }

  const translate = async (text = input, from = source, to = target) => {
    const sourceText = text.trim()
    if (!sourceText) return
    clearResult()
    const request = requestRef.current
    setLoading(true)
    try {
      const { data } = await translateText(sourceText, from, to)
      if (request !== requestRef.current) return
      setResult(data.translation)
      setTranslated({ text: sourceText, source: from, target: to, id: data.entry?.id })
      // Newest first; translating the same text again moves its entry to the top.
      if (data.entry) setHistory((list) => [data.entry, ...list.filter((e) => e.id !== data.entry.id)])
    } catch (e) {
      if (request !== requestRef.current) return
      setError(e.response?.data?.detail || 'Translation failed. Please try again.')
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }

  /** Pick English or 繁體中文. As a target, the text is translated again right away; as a source, it's new text. */
  const changePartner = (next) => {
    recognitionRef.current?.abort()
    setPartner(next)
    writeSetting(PARTNER_KEY, next)
    if (jaIsSource) {
      if (input.trim() && (result || loading)) translate(input, 'ja', next)
    } else {
      clearResult()
    }
  }

  /** Swap sides: the translation becomes the text to translate, and the text becomes its translation. */
  const swap = () => {
    recognitionRef.current?.abort()
    const nowJaSource = !jaIsSource
    setJaIsSource(nowJaSource)
    writeSetting(JA_SOURCE_KEY, String(nowJaSource))
    setSwapTurns((n) => n + 1)
    const oldInput = input.trim()
    const oldResult = result
    clearResult()
    setInput(oldResult)
    if (oldResult && oldInput) {
      setResult(oldInput)
      setTranslated({ text: oldResult, source: target, target: source })
    }
  }

  const toggleListening = () => {
    if (listening) {
      recognitionRef.current?.stop()
      return
    }
    const SpeechRecognition = getRecognition()
    if (!SpeechRecognition) {
      setNotice('Speech recognition is not supported in this browser. Use Chrome or Edge.')
      return
    }
    const from = source
    const to = target
    let heard = ''
    const recognition = new SpeechRecognition()
    recognition.lang = LANGUAGES[from].speech
    recognition.continuous = false
    recognition.interimResults = true
    recognition.onstart = () => {
      setListening(true)
      setInterim('')
      setInput('')
      clearResult()
    }
    recognition.onresult = (event) => {
      let interimText = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript
        if (event.results[i].isFinal) heard += t
        else interimText += t
      }
      setInput(heard)
      setInterim(interimText)
    }
    recognition.onend = () => {
      setListening(false)
      setInterim('')
      if (heard.trim()) translate(heard, from, to) // talk, then get the translation without touching the keyboard
    }
    recognition.onerror = (e) => {
      if (e.error !== 'no-speech' && e.error !== 'aborted') setNotice(`Microphone error: ${e.error}`)
    }
    recognitionRef.current = recognition
    recognition.start()
  }

  const toggleSpeaking = () => {
    if (speaking) {
      stopSpeaking()
      setSpeaking(false)
      return
    }
    const lang = translated?.target ?? target
    speak(lang === 'ja' ? withoutFurigana(result) : result, {
      lang: LANGUAGES[lang].speech,
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
    })
  }

  const resultLang = translated?.target ?? target

  const historyPanel = (
    <TranslationHistory
      entries={history}
      activeId={translated?.id}
      onSelect={openEntry}
      onStar={toggleStar}
      onDelete={removeEntry}
      onClear={clearHistory}
      onClose={() => toggleHistory(false)}
    />
  )

  return (
    <Box sx={{ maxWidth: 1920, mx: 'auto', height: '100%', display: 'flex', gap: 2 }}>
    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
        <Typography variant="h5" fontWeight={600} sx={{ mr: 'auto' }}>
          Translation
        </Typography>
        <Tooltip title={historyOpen ? 'Hide history' : 'Show history'}>
          <Button
            onClick={() => toggleHistory()}
            variant={historyOpen ? 'contained' : 'outlined'}
            disableElevation
            startIcon={
              <Badge badgeContent={history.length} color="primary" max={999} invisible={historyOpen || !history.length}>
                <HistoryIcon />
              </Badge>
            }
            sx={{ borderRadius: 5, textTransform: 'none', fontWeight: 600 }}
          >
            History
          </Button>
        </Tooltip>
      </Stack>

      {/* Language bar: each side sits over its panel, with the swap button between them */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          gap: { xs: 1, md: 2 },
          p: 1,
          borderRadius: 6,
          bgcolor: 'action.hover',
        }}
      >
        <LanguageSlot lang={source} partner={partner} onPartnerChange={changePartner} align="center" />
        <Tooltip title={`Swap: ${LANGUAGES[target].name} → ${LANGUAGES[source].name}`}>
          <IconButton
            onClick={swap}
            disabled={listening}
            aria-label="Swap languages"
            sx={{
              bgcolor: 'background.paper',
              border: 1,
              borderColor: 'divider',
              '&:hover': { bgcolor: 'background.paper', borderColor: 'primary.main', color: 'primary.main' },
              '& svg': { transition: 'transform 250ms', transform: `rotate(${swapTurns * 180}deg)` },
            }}
          >
            <SwapHorizIcon />
          </IconButton>
        </Tooltip>
        <LanguageSlot lang={target} partner={partner} onPartnerChange={changePartner} align="center" />
      </Box>

      {/* Side by side on wide screens, stacked on narrow ones */}
      <Stack direction={{ xs: 'column', md: 'row' }} sx={{ flex: 1, minHeight: 0, gap: 2 }}>
        {/* Source */}
        <Paper elevation={2} sx={paneSx}>
          <Box sx={paneHeaderSx}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ mr: 'auto' }}>
              {LANGUAGES[source].name}
            </Typography>
            <Tooltip title={listening ? 'Stop recording' : `Speak in ${LANGUAGES[source].name}: translates when you stop`}>
              <IconButton
                onClick={toggleListening}
                sx={{
                  bgcolor: listening ? 'error.main' : 'action.hover',
                  color: listening ? 'common.white' : 'text.secondary',
                  '&:hover': { bgcolor: listening ? 'error.dark' : 'action.selected' },
                  ...(listening && {
                    animation: 'micPulse 1.4s infinite',
                    '@keyframes micPulse': {
                      '0%': { boxShadow: '0 0 0 0 rgba(211,47,47,0.45)' },
                      '70%': { boxShadow: '0 0 0 12px rgba(211,47,47,0)' },
                      '100%': { boxShadow: '0 0 0 0 rgba(211,47,47,0)' },
                    },
                  }),
                }}
              >
                {listening ? <MicOffIcon /> : <MicIcon />}
              </IconButton>
            </Tooltip>
          </Box>
          <Box
            component="textarea"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault()
                translate()
              }
            }}
            placeholder={listening ? 'Listening…' : LANGUAGES[source].placeholder}
            sx={{
              ...textSx,
              flex: 1,
              width: '100%',
              p: 2,
              border: 0,
              outline: 0,
              resize: 'none',
              fontFamily: 'inherit',
              bgcolor: 'transparent',
              color: 'text.primary',
            }}
          />
          {interim && (
            <Typography color="text.disabled" sx={{ px: 2, pb: 1, fontStyle: 'italic' }}>
              …{interim}
            </Typography>
          )}
          <Stack direction="row" sx={{ alignItems: 'center', px: 2, py: 1.5, borderTop: 1, borderColor: 'divider', gap: 2 }}>
            <Typography variant="caption" color="text.disabled" sx={{ mr: 'auto' }}>
              ⌘/Ctrl + Enter to translate
            </Typography>
            <Button
              variant="contained"
              size="large"
              startIcon={loading ? <CircularProgress size={18} color="inherit" /> : <TranslateIcon />}
              onClick={() => translate()}
              disabled={!input.trim() || loading || listening}
            >
              {loading ? 'Translating…' : `Translate to ${LANGUAGES[target].short}`}
            </Button>
          </Stack>
        </Paper>

        {/* Translation */}
        <Paper elevation={2} sx={{ ...paneSx, bgcolor: 'grey.50' }}>
          <Box sx={paneHeaderSx}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ mr: 'auto' }}>
              {LANGUAGES[resultLang].name}
            </Typography>
            {result && canSpeak() && (
              <Tooltip title={speaking ? 'Stop' : 'Listen'}>
                <IconButton onClick={toggleSpeaking} color={speaking ? 'primary' : 'default'}>
                  {speaking ? <StopCircleIcon /> : <VolumeUpIcon />}
                </IconButton>
              </Tooltip>
            )}
            {result && (
              <Tooltip title="Copy">
                <IconButton onClick={() => navigator.clipboard?.writeText(result)}>
                  <ContentCopyIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          <Box sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
            {loading ? (
              <CircularProgress size={28} />
            ) : error ? (
              <Alert severity="error">{error}</Alert>
            ) : result && translated?.source === 'ja' ? (
              <>
                {/* The Japanese you entered, with furigana, then its translation. */}
                <Typography variant="overline" color="text.secondary">
                  読み方
                </Typography>
                <Typography sx={{ ...textSx, whiteSpace: 'pre-wrap', mb: 2 }}>
                  <FuriganaText text={translated.text} />
                </Typography>
                <Typography variant="overline" color="text.secondary">
                  {LANGUAGES[translated.target].name}
                </Typography>
                {/* Plain text: Japanese readings over Chinese characters would be wrong. */}
                <Typography sx={{ ...textSx, whiteSpace: 'pre-wrap' }}>{result}</Typography>
              </>
            ) : result ? (
              <Typography sx={{ ...textSx, whiteSpace: 'pre-wrap' }}>
                <FuriganaText text={result} />
              </Typography>
            ) : (
              <Typography color="text.disabled" sx={textSx}>
                {jaIsSource
                  ? partner === 'en'
                    ? 'Translation appears here'
                    : '翻譯會顯示在這裡'
                  : '翻訳はここに表示されます'}
              </Typography>
            )}
          </Box>
        </Paper>
      </Stack>

    </Box>

      {/* History: docked beside the panels on wide screens, a drawer on narrow ones */}
      {isDesktop ? (
        historyOpen && (
          <Paper elevation={2} sx={{ width: HISTORY_WIDTH, flexShrink: 0, borderRadius: 3, overflow: 'hidden' }}>
            {historyPanel}
          </Paper>
        )
      ) : (
        <Drawer
          anchor="right"
          open={historyOpen}
          onClose={() => toggleHistory(false)}
          sx={{ '& .MuiDrawer-paper': { width: 'min(92vw, 400px)' } }}
        >
          {historyPanel}
        </Drawer>
      )}

      <Snackbar open={!!notice} autoHideDuration={4000} onClose={() => setNotice('')}>
        <Alert severity="warning" onClose={() => setNotice('')}>{notice}</Alert>
      </Snackbar>
    </Box>
  )
}
