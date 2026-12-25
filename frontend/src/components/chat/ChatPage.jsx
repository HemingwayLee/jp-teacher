import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, MenuItem, Select, Snackbar, Stack, Typography,
} from '@mui/material'
import StopCircleIcon from '@mui/icons-material/StopCircle'
import { applyEvent, chatApi, newTurn, streamMessage, watchTurn } from '../../api/chat'
import { canSpeak, speak, stopSpeaking } from '../../speech'
import Composer from './Composer'
import Sidebar from './Sidebar'
import SplitLayout from './SplitLayout'
import TurnItem from './TurnItem'

// Width of the message column and composer.
const CHAT_MAX_WIDTH = 960
const SENSEI_KEY = 'senseiMode'

function readFlag(key) {
  try {
    return localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

function writeFlag(key, on) {
  try {
    localStorage.setItem(key, String(on))
  } catch {
    // Storage unavailable: the toggle still works, it just isn't remembered.
  }
}

/** Talk to Claude Code: a chat list and the open chat (ported from info-center's Conversation tab). */
export default function ChatPage({ active = true }) {
  const [models, setModels] = useState([])
  const [model, setModel] = useState('')
  const [conversations, setConversations] = useState([])
  const [currentId, setCurrentId] = useState(null)
  const [turns, setTurns] = useState([]) // saved questions and answers in this chat
  const [draft, setDraft] = useState(null) // turn being answered right now
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('') // short-lived warnings (microphone)
  const [promptHistory, setPromptHistory] = useState([]) // sent prompts, newest first (Up/Down recall)
  const [sensei, setSensei] = useState(() => readFlag(SENSEI_KEY))
  const [speakingId, setSpeakingId] = useState(null)

  const abortRef = useRef(null) // stops watching the answer in progress (it keeps running on the server)
  const currentRef = useRef(null) // the open chat, for callbacks that outlive a switch
  currentRef.current = currentId
  const bottomRef = useRef(null)
  const streaming = draft !== null

  const refreshConversations = useCallback(async () => {
    setConversations(await chatApi.listConversations())
  }, [])

  useEffect(() => {
    chatApi
      .models()
      .then(({ models, default: def }) => {
        setModels(models)
        setModel(def)
      })
      .catch((e) => setError(`Cannot reach the API: ${e.message}`))
    chatApi
      .health()
      .then((h) => {
        if (h.claude !== 'configured')
          setError('Claude Code has no credentials: set CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY in .env and restart the backend.')
      })
      .catch(() => {})
    refreshConversations().catch(() => {})
    chatApi.promptHistory().then(setPromptHistory).catch(() => {})
    return stopSpeaking
  }, [refreshConversations])

  useEffect(() => {
    if (!active) return undefined
    const refresh = () => refreshConversations().catch(() => {})
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [active, refreshConversations])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [turns, draft])

  const say = (turn) => {
    if (speakingId === turn.id) {
      stopSpeaking()
      setSpeakingId(null)
      return
    }
    speak(turn.content, { onStart: () => setSpeakingId(turn.id), onEnd: () => setSpeakingId(null) })
  }

  /** Stop watching the answer in progress without stopping it: it keeps running on the server. */
  const detach = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setDraft(null)
    stopSpeaking()
    setSpeakingId(null)
  }

  /**
   * Show an answer as it's written: `run(onEvent, signal)` streams its events into `initial`. When it ends, the
   * server's saved copy joins the chat; if we switched away (detach), nothing changes here.
   */
  const follow = async (conversationId, initial, run, { speakWhenDone = false } = {}) => {
    let final = initial
    setDraft(final)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      await run((event) => {
        final = applyEvent(final, event)
        if (!controller.signal.aborted) setDraft(final)
      }, controller.signal)
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message)
    }
    if (controller.signal.aborted) return
    abortRef.current = null
    setDraft(null)
    if (currentRef.current === conversationId) {
      if (final.id != null) {
        setTurns((prev) => [...prev, final])
        // Read each new answer aloud as soon as it finishes (not answers reopened from the chat list).
        if (speakWhenDone && final.status === 'complete' && final.content) say(final)
      } else {
        loadConversation(conversationId) // the stream broke before the answer was saved: ask the server
      }
    }
    refreshConversations().catch(() => {})
  }

  const loadConversation = async (id) => {
    try {
      const convo = await chatApi.getConversation(id)
      if (currentRef.current !== id) return
      setModel(convo.model)
      const last = convo.turns.at(-1)
      if (last?.status === 'running') {
        // Still being written (e.g. after a reload): watch it from the start.
        setTurns(convo.turns.slice(0, -1))
        const initial = { ...newTurn(last.question, { sensei: last.mode === 'sensei', model: last.model }), turnId: last.id }
        follow(id, initial, (onEvent, signal) => watchTurn(last.id, { onEvent, signal }))
      } else {
        setTurns(convo.turns)
      }
    } catch (e) {
      setError(e.message)
    }
  }

  const openConversation = (id) => {
    detach()
    setCurrentId(id)
    currentRef.current = id
    setTurns([])
    loadConversation(id)
  }

  const newChat = () => {
    detach()
    setCurrentId(null)
    currentRef.current = null
    setTurns([])
  }

  const renameChat = async (id, title) => {
    // Show the new title right away; roll back if the save fails.
    const previous = conversations
    setConversations((list) => list.map((c) => (c.id === id ? { ...c, title } : c)))
    try {
      await chatApi.updateConversation(id, { title })
    } catch (e) {
      setConversations(previous)
      setError(`Couldn't rename the conversation: ${e.message}`)
    }
  }

  const deleteChat = async (id) => {
    if (id === currentId) newChat()
    try {
      await chatApi.deleteConversation(id) // also stops its answer if one is being written
    } catch (e) {
      setError(`Couldn't delete the conversation: ${e.message}`)
    }
    refreshConversations().catch(() => {})
  }

  const changeModel = async (value) => {
    setModel(value)
    if (currentId) await chatApi.updateConversation(currentId, { model: value }).catch((e) => setError(e.message))
  }

  const changeSensei = (on) => {
    setSensei(on)
    writeFlag(SENSEI_KEY, on)
  }

  const send = async (text) => {
    setError(null)
    stopSpeaking()
    setSpeakingId(null)
    let id = currentId
    try {
      if (!id) {
        id = (await chatApi.createConversation(model)).id
        setCurrentId(id)
        currentRef.current = id
      }
    } catch (e) {
      setError(e.message)
      return
    }
    setPromptHistory((prev) => (prev[0] === text ? prev : [text, ...prev]))
    await follow(
      id,
      newTurn(text, { sensei, model }),
      (onEvent, signal) => streamMessage(id, text, { sensei, signal, onEvent }),
      { speakWhenDone: true }
    )
  }

  // Stop asks the server to stop; the stream then ends with the partial answer, saved as "stopped".
  const stop = async () => {
    if (!draft?.turnId) return
    try {
      await chatApi.cancelTurn(draft.turnId)
    } catch (e) {
      setError(`Couldn't stop: ${e.message}`)
    }
  }

  const empty = turns.length === 0 && !streaming

  const errorAlert = error && (
    <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError(null)}>
      {error}
    </Alert>
  )

  const composer = (
    <Composer
      onSend={send}
      onStop={stop}
      streaming={streaming}
      history={promptHistory}
      sensei={sensei}
      onSenseiChange={changeSensei}
      onSttError={setNotice}
      placeholder="Send a message to Claude Code (English / 日本語)"
      autoFocus={empty}
    />
  )

  return (
    <SplitLayout
      sidebar={
        <Sidebar
          conversations={conversations}
          currentId={currentId}
          onSelect={openConversation}
          onNew={newChat}
          onDelete={deleteChat}
          onRename={renameChat}
        />
      }
      header={
        <Stack direction="row" sx={{ alignItems: 'center', flex: 1, gap: 1 }}>
          <Select
            size="small"
            variant="standard"
            disableUnderline
            value={models.length ? model : ''}
            onChange={(e) => changeModel(e.target.value)}
            disabled={streaming}
            sx={{ fontWeight: 600 }}
          >
            {models.map((m) => (
              <MenuItem key={m.id} value={m.id}>
                {m.name}
              </MenuItem>
            ))}
          </Select>
          <Box sx={{ flex: 1 }} />
          {speakingId !== null && (
            <Button
              size="small"
              color="error"
              startIcon={<StopCircleIcon />}
              onClick={() => {
                stopSpeaking()
                setSpeakingId(null)
              }}
            >
              Stop voice
            </Button>
          )}
        </Stack>
      }
    >
      {empty ? (
        <Stack sx={{ flex: 1, justifyContent: 'center', alignItems: 'center', px: 2 }}>
          <Box sx={{ width: '100%', maxWidth: CHAT_MAX_WIDTH }}>
            <Typography variant="h4" sx={{ textAlign: 'center', mb: 1, fontWeight: 600 }}>
              What can Claude Code do for you?
            </Typography>
            <Typography color="text.secondary" sx={{ textAlign: 'center', mb: 3 }}>
              Turn on <b>Sensei</b> to practice Japanese conversation, or speak with the 🎤 button.
            </Typography>
            {errorAlert}
            {composer}
          </Box>
        </Stack>
      ) : (
        <>
          <Box sx={{ flex: 1, overflowY: 'auto', px: { xs: 2, md: 4 } }}>
            <Box sx={{ maxWidth: CHAT_MAX_WIDTH, mx: 'auto', py: 2 }}>
              {turns.map((t, i) => (
                <TurnItem
                  key={t.id ?? `local-${i}`}
                  turn={t}
                  speaking={t.id != null && speakingId === t.id}
                  onSpeak={canSpeak() ? () => say(t) : undefined}
                />
              ))}
              {draft && <TurnItem turn={draft} streaming />}
              <div ref={bottomRef} />
            </Box>
          </Box>
          <Box sx={{ px: { xs: 2, md: 4 }, pb: 2 }}>
            <Box sx={{ maxWidth: CHAT_MAX_WIDTH, mx: 'auto' }}>
              {errorAlert}
              {composer}
            </Box>
          </Box>
        </>
      )}

      <Snackbar open={!!notice} autoHideDuration={4000} onClose={() => setNotice('')}>
        <Alert severity="warning" onClose={() => setNotice('')}>
          {notice}
        </Alert>
      </Snackbar>
    </SplitLayout>
  )
}
