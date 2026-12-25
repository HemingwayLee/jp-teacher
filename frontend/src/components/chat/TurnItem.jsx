import { useState } from 'react'
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import GraphicEqIcon from '@mui/icons-material/GraphicEq'
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined'
import TranslateIcon from '@mui/icons-material/Translate'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import { chatApi } from '../../api/chat'
import { FuriganaText, rubySx } from '../Furigana'
import Markdown from './Markdown'
import ToolCall from './ToolCall'

function Question({ text, sensei }) {
  return (
    <Stack sx={{ alignItems: 'flex-end', my: 2 }}>
      <Box
        sx={{
          maxWidth: '80%',
          bgcolor: 'action.selected',
          px: 2,
          py: 1.25,
          borderRadius: 3,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          lineHeight: 1.9,
          ...rubySx,
        }}
      >
        <FuriganaText text={text} />
      </Box>
      {sensei && (
        <Typography
          variant="caption"
          color="text.secondary"
          title="Sent with Sensei on: answered as a Japanese conversation partner"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 0.5, mr: 1 }}
        >
          <SchoolOutlinedIcon sx={{ fontSize: 14 }} />
          Sensei
        </Typography>
      )}
    </Stack>
  )
}

// Translations each answer can show under itself.
const TRANSLATIONS = [
  { lang: 'en', label: 'EN', tooltip: 'Translate to English', show: 'Show English', hide: 'Hide English' },
  { lang: 'zh-TW', label: '中文', tooltip: '翻譯成繁體中文', show: '顯示中文翻譯', hide: '隱藏中文翻譯' },
]

/**
 * Translations of an answer, toggled open and closed. Each is fetched the first time it's opened; the server
 * saves it with the answer, so it's already there (turn.translations) when the chat is opened again.
 */
function useTranslations(turn) {
  const [texts, setTexts] = useState(() => turn.translations ?? {})
  const [open, setOpen] = useState({})
  const [loading, setLoading] = useState({})
  const [errors, setErrors] = useState({})

  const toggle = async (lang) => {
    if (open[lang]) {
      setOpen((o) => ({ ...o, [lang]: false }))
      return
    }
    setOpen((o) => ({ ...o, [lang]: true }))
    if (texts[lang] || loading[lang]) return
    setLoading((l) => ({ ...l, [lang]: true }))
    setErrors((e) => ({ ...e, [lang]: null }))
    try {
      const { text } = await chatApi.translateTurn(turn.id, lang)
      setTexts((t) => ({ ...t, [lang]: text }))
    } catch (e) {
      setErrors((errs) => ({ ...errs, [lang]: e.message }))
    } finally {
      setLoading((l) => ({ ...l, [lang]: false }))
    }
  }

  return { texts, open, loading, errors, toggle }
}

function Translation({ text, loading, error }) {
  return (
    <Box
      sx={{
        mt: 1.5,
        pl: 2,
        py: 0.5,
        borderLeft: 3,
        borderColor: 'primary.light',
        color: 'text.secondary',
      }}
    >
      {loading ? (
        <CircularProgress size={18} />
      ) : error ? (
        <Alert severity="error" sx={{ my: 0.5 }}>{error}</Alert>
      ) : (
        // No furigana: Chinese uses kanji too, and Japanese readings over it would be wrong.
        <Markdown>{text}</Markdown>
      )}
    </Box>
  )
}

/** One question and Claude Code's answer: tool calls, the text, errors, and a button to hear it. */
export default function TurnItem({ turn, streaming = false, speaking = false, onSpeak }) {
  const results = Object.fromEntries(
    turn.activity.filter((b) => b.type === 'tool_result').map((b) => [b.tool_use_id, b])
  )
  const tools = turn.activity.filter((b) => b.type === 'tool_use')
  const body = turn.content
  const translations = useTranslations(turn)

  return (
    <>
      <Question text={turn.question} sensei={turn.mode === 'sensei'} />
      <Box
        sx={{
          my: 2,
          borderRadius: 1,
          outline: speaking ? '2px solid' : 'none',
          outlineColor: 'primary.main',
          outlineOffset: 6,
        }}
      >
        {tools.map((tool) => (
          <ToolCall key={tool.id} tool={tool} result={results[tool.id]} running={streaming} />
        ))}
        {body && <Markdown furigana={!streaming}>{body}</Markdown>}
        {streaming && !body && tools.length === 0 && <Typography color="text.secondary">Thinking…</Typography>}
        {TRANSLATIONS.filter(({ lang }) => translations.open[lang]).map(({ lang }) => (
          <Translation
            key={lang}
            text={translations.texts[lang]}
            loading={translations.loading[lang]}
            error={translations.errors[lang]}
          />
        ))}
        {turn.error && (
          <Alert severity="error" sx={{ my: 1, whiteSpace: 'pre-wrap' }}>
            {turn.error}
          </Alert>
        )}
        {turn.status === 'stopped' && !streaming && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Stopped
          </Typography>
        )}
        {!streaming && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mt: 0.5, ml: -1 }}>
            {body && onSpeak && (
              <Tooltip title={speaking ? 'Stop voice' : 'Play voice (Japanese)'}>
                <IconButton size="small" onClick={onSpeak} sx={{ color: speaking ? 'primary.main' : 'text.disabled' }}>
                  {speaking ? <GraphicEqIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
                </IconButton>
              </Tooltip>
            )}
            {body && turn.id != null &&
              TRANSLATIONS.map(({ lang, label, tooltip, show, hide }) => {
                const isOpen = !!translations.open[lang]
                return (
                  <Tooltip key={lang} title={translations.texts[lang] ? (isOpen ? hide : show) : tooltip}>
                    <Button
                      size="small"
                      onClick={() => translations.toggle(lang)}
                      aria-pressed={isOpen}
                      startIcon={
                        translations.loading[lang] ? <CircularProgress size={14} color="inherit" /> : <TranslateIcon />
                      }
                      sx={{
                        minWidth: 0,
                        px: 1,
                        textTransform: 'none',
                        color: isOpen ? 'primary.main' : 'text.disabled',
                        bgcolor: isOpen ? 'action.selected' : 'transparent',
                      }}
                    >
                      {label}
                    </Button>
                  </Tooltip>
                )
              })}
            {turn.cost_usd != null && (
              <Typography variant="caption" color="text.disabled">
                ${turn.cost_usd.toFixed(4)}
              </Typography>
            )}
          </Stack>
        )}
      </Box>
    </>
  )
}
