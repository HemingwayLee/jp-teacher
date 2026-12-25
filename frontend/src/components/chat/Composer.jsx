import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Box, IconButton, InputBase, Paper, ToggleButton, Tooltip, Typography } from '@mui/material'
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward'
import MicIcon from '@mui/icons-material/Mic'
import MicOffIcon from '@mui/icons-material/MicOff'
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined'
import StopIcon from '@mui/icons-material/Stop'
import { getRecognition } from '../../speech'

const STT_LANGS = [
  { value: 'ja-JP', label: '日本語' },
  { value: 'en-US', label: 'EN' },
]

const pillSx = {
  alignSelf: 'center',
  gap: 0.5,
  px: 1.25,
  py: 0.5,
  borderRadius: 5,
  textTransform: 'none',
  fontWeight: 600,
  lineHeight: 1.5,
  '&.Mui-selected, &.Mui-selected:hover': { color: 'primary.main', borderColor: 'primary.main' },
}

/**
 * Message box. `history` is previously sent prompts, newest first: Up on the first line recalls an older
 * one, Down on the last line a newer one, and going past the newest restores what you were typing.
 * `sensei` / `onSenseiChange` drive the Sensei toggle (answer as a Japanese conversation partner).
 * The mic dictates into the box (Web Speech API) in the language picked next to it.
 */
export default function Composer({
  onSend,
  onStop,
  streaming,
  autoFocus,
  history = [],
  sensei = false,
  onSenseiChange,
  onSttError,
  placeholder = 'Send a message to Claude Code',
}) {
  const [value, setValue] = useState('')
  const [historyIndex, setHistoryIndex] = useState(-1) // -1: editing the draft, not browsing history
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [sttLang, setSttLang] = useState('ja-JP')
  const draftRef = useRef('')
  const inputRef = useRef(null)
  const caretToEnd = useRef(false)
  const recognitionRef = useRef(null)

  useEffect(() => () => recognitionRef.current?.abort(), [])

  // After recalling a prompt, put the caret at its end (like a shell).
  useLayoutEffect(() => {
    if (!caretToEnd.current || !inputRef.current) return
    caretToEnd.current = false
    const end = inputRef.current.value.length
    inputRef.current.setSelectionRange(end, end)
  }, [value])

  const recall = (index) => {
    if (historyIndex === -1) draftRef.current = value
    caretToEnd.current = true
    setHistoryIndex(index)
    setValue(index === -1 ? draftRef.current : history[index])
  }

  const submit = () => {
    const text = value.trim()
    if (!text || streaming) return
    recognitionRef.current?.stop()
    onSend(text)
    setValue('')
    setHistoryIndex(-1)
    draftRef.current = ''
  }

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return // IME (e.g. Japanese input) is still converting
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
      return
    }
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) {
      return
    }
    const { selectionStart, selectionEnd, value: text } = e.target
    if (selectionStart !== selectionEnd) return
    if (e.key === 'ArrowUp') {
      // Only from the first line, so Up still moves between lines of a multi-line prompt.
      if (text.lastIndexOf('\n', selectionStart - 1) !== -1 || historyIndex >= history.length - 1) return
      e.preventDefault()
      recall(historyIndex + 1)
    } else {
      if (historyIndex === -1 || text.indexOf('\n', selectionStart) !== -1) return
      e.preventDefault()
      recall(historyIndex - 1)
    }
  }

  const toggleListening = () => {
    if (listening) {
      recognitionRef.current?.stop()
      return
    }
    const SpeechRecognition = getRecognition()
    if (!SpeechRecognition) {
      onSttError?.('Speech recognition is not supported in this browser. Use Chrome or Edge.')
      return
    }
    const recognition = new SpeechRecognition()
    recognition.lang = sttLang
    recognition.continuous = false
    recognition.interimResults = true
    recognition.onstart = () => {
      setListening(true)
      setInterim('')
    }
    recognition.onresult = (event) => {
      let interimText = ''
      let finalText = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript
        if (event.results[i].isFinal) finalText += t
        else interimText += t
      }
      setInterim(interimText)
      if (finalText) {
        setValue((prev) => (prev ? `${prev} ${finalText}` : finalText))
        setInterim('')
      }
    }
    recognition.onend = () => {
      setListening(false)
      setInterim('')
    }
    recognition.onerror = (e) => {
      setListening(false)
      setInterim('')
      if (e.error !== 'no-speech' && e.error !== 'aborted') onSttError?.(`Microphone error: ${e.error}`)
    }
    recognitionRef.current = recognition
    recognition.start()
  }

  return (
    <Box>
      <Paper variant="outlined" sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, p: 1, pl: 2, borderRadius: 4 }}>
        <InputBase
          multiline
          maxRows={10}
          autoFocus={autoFocus}
          inputRef={inputRef}
          placeholder={listening ? 'Listening…' : placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          sx={{ flex: 1, py: 0.75 }}
        />

        <Tooltip title="Language the mic listens for">
          <ToggleButton
            value="lang"
            size="small"
            onChange={() => setSttLang((l) => (l === 'ja-JP' ? 'en-US' : 'ja-JP'))}
            disabled={listening}
            sx={{ ...pillSx, minWidth: 56 }}
          >
            {STT_LANGS.find((l) => l.value === sttLang).label}
          </ToggleButton>
        </Tooltip>

        <Tooltip title={listening ? 'Stop recording' : 'Speak'}>
          <IconButton
            onClick={toggleListening}
            sx={{
              alignSelf: 'center',
              bgcolor: listening ? 'error.main' : 'action.hover',
              color: listening ? 'common.white' : 'text.secondary',
              '&:hover': { bgcolor: listening ? 'error.dark' : 'action.selected' },
              ...(listening && {
                animation: 'micPulse 1.4s infinite',
                '@keyframes micPulse': {
                  '0%': { boxShadow: '0 0 0 0 rgba(211,47,47,0.45)' },
                  '70%': { boxShadow: '0 0 0 10px rgba(211,47,47,0)' },
                  '100%': { boxShadow: '0 0 0 0 rgba(211,47,47,0)' },
                },
              }),
            }}
          >
            {listening ? <MicOffIcon /> : <MicIcon />}
          </IconButton>
        </Tooltip>

        {onSenseiChange && (
          <Tooltip
            title={
              sensei
                ? 'Sensei on: Claude replies as your Japanese conversation partner'
                : 'Sensei off: normal Claude Code. Turn on to practice Japanese conversation'
            }
          >
            <ToggleButton
              value="sensei"
              size="small"
              selected={sensei}
              onChange={() => onSenseiChange(!sensei)}
              aria-label="Answer as a Japanese conversation partner"
              sx={pillSx}
            >
              <SchoolOutlinedIcon sx={{ fontSize: 18 }} />
              Sensei
            </ToggleButton>
          </Tooltip>
        )}

        {streaming ? (
          <Tooltip title="Stop">
            <IconButton onClick={onStop} sx={{ bgcolor: 'action.selected' }}>
              <StopIcon />
            </IconButton>
          </Tooltip>
        ) : (
          <Tooltip title="Send (Enter)">
            <span>
              <IconButton
                onClick={submit}
                disabled={!value.trim()}
                sx={{
                  bgcolor: 'primary.main',
                  color: 'primary.contrastText',
                  '&:hover': { bgcolor: 'primary.dark' },
                }}
              >
                <ArrowUpwardIcon />
              </IconButton>
            </span>
          </Tooltip>
        )}
      </Paper>
      {interim && (
        <Typography variant="caption" color="text.disabled" sx={{ fontStyle: 'italic', ml: 2 }}>
          …{interim}
        </Typography>
      )}
    </Box>
  )
}
