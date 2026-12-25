// The OCR tab: read Japanese text from an image with the PP-OCR models (ONNX Runtime on the backend).
// Choose, drop or paste an image and it is read right away. The open image is one browser-history step:
// the header's back arrow, the browser's Back and Esc all return to the start screen.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Alert, Badge, Box, Button, ButtonBase, CircularProgress, IconButton, LinearProgress, Snackbar, Stack, Tooltip,
  Typography,
} from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import HistoryIcon from '@mui/icons-material/History'
import {
  MAX_MEGABYTES, OcrError, clearOcrHistory, deleteOcrEntry, getOcrEntry, getOcrHistory, getOcrStatus,
  ocrImageUrl, readText,
} from '../../api/ocr'
import { HistoryDrawer, RecentScans } from './OcrHistory'
import ImageUploadArea from './ImageUploadArea'
import ImageViewer from './ImageViewer'
import TextResults from './TextResults'
import { confidenceLevel } from './confidence'

export default function OcrPage() {
  const [image, setImage] = useState(null) // {file, url}
  const [status, setStatus] = useState(null)
  const [running, setRunning] = useState(false) // reading the image
  const [result, setResult] = useState(null) // {data, entryId, saved: translations kept with the entry}
  const [history, setHistory] = useState([]) // every image read, newest first
  const [historyOpen, setHistoryOpen] = useState(false)
  const [opening, setOpening] = useState(null) // id of the history entry being opened
  const [error, setError] = useState(null)
  const [active, setActive] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [toast, setToast] = useState(null)
  const inputRef = useRef(null)
  const requestRef = useRef(null)

  const refreshHistory = useCallback(() => getOcrHistory().then(setHistory, () => undefined), [])

  useEffect(() => {
    // Only for the warning below, so the page still works if this fails.
    getOcrStatus().then(setStatus, () => undefined)
    refreshHistory()
    return () => requestRef.current?.abort()
  }, [])

  useEffect(() => {
    if (image) return () => URL.revokeObjectURL(image.url)
  }, [image])

  const run = useCallback(async (picture) => {
    if (!picture) return
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    const { signal } = controller
    setRunning(true)
    setError(null)
    setResult(null)
    setActive(null)
    try {
      const data = await readText(picture.file, signal)
      if (signal.aborted) return
      setResult({ data, entryId: data.entry_id ?? null, saved: null })
      refreshHistory() // it's saved: new at the top, or the same image moved up
    } catch (e) {
      if (signal.aborted) return
      setError(e instanceof OcrError ? e.message : 'Something went wrong. Try again.')
    } finally {
      if (!signal.aborted) setRunning(false)
    }
  }, [refreshHistory])

  /** Show a saved scan as it was: the image, its lines and translations. No new OCR run. */
  const openEntry = async (entry) => {
    requestRef.current?.abort()
    requestRef.current = null
    setRunning(false)
    setHistoryOpen(false)
    setOpening(entry.id)
    setError(null)
    try {
      const [full, blob] = await Promise.all([
        getOcrEntry(entry.id),
        fetch(ocrImageUrl(entry.id)).then((res) => {
          if (!res.ok) throw new OcrError("This scan's image is missing.")
          return res.blob()
        }),
      ])
      // A File like a freshly chosen one, so "Read text" and the rest work the same.
      const file = new File([blob], full.name, { type: full.mime })
      setImage({ file, url: URL.createObjectURL(file) })
      setActive(null)
      setResult({
        data: { count: full.results.length, results: full.results, hidden_count: full.hidden_count, elapsed_ms: full.elapsed_ms },
        entryId: full.id,
        saved: full.translations,
      })
    } catch (e) {
      setError(e instanceof OcrError ? e.message : "Couldn't open this scan.")
    } finally {
      setOpening(null)
    }
  }

  const removeEntry = async (entry) => {
    setHistory((list) => list.filter((e) => e.id !== entry.id))
    // The scan stays on screen if it's the one shown, but no longer belongs to the history.
    setResult((r) => (r?.entryId === entry.id ? { ...r, entryId: null } : r))
    try {
      await deleteOcrEntry(entry.id)
    } catch {
      setToast("Couldn't delete it.")
      refreshHistory()
    }
  }

  const clearHistory = async () => {
    setHistory([])
    setResult((r) => (r ? { ...r, entryId: null } : r))
    try {
      await clearOcrHistory()
    } catch {
      setToast("Couldn't clear the history.")
      refreshHistory()
    }
  }

  const openFile = useCallback(
    (file) => {
      if (!file.type.startsWith('image/')) {
        setError(`"${file.name}" isn't an image. Choose a PNG, JPEG or WebP file.`)
        return
      }
      if (file.size > MAX_MEGABYTES * 1024 * 1024) {
        setError(`"${file.name}" is too large. The limit is ${MAX_MEGABYTES} MB.`)
        return
      }
      // Drop any request for the previous image, so its result can't show up here.
      requestRef.current?.abort()
      requestRef.current = null
      setRunning(false)
      setResult(null)
      setError(null)
      setActive(null)
      const picture = { file, url: URL.createObjectURL(file) }
      setImage(picture)
      run(picture) // reading is what you almost always want: start right away
    },
    [run],
  )

  // Dropping and pasting work anywhere on the page (while this tab is open).
  useEffect(() => {
    const hasFiles = (e) => e.dataTransfer?.types.includes('Files') ?? false
    const onDragOver = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(true)
    }
    const onDragLeave = (e) => {
      if (e.relatedTarget === null) setDragging(false)
    }
    const onDrop = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(false)
      const file = e.dataTransfer?.files[0]
      if (file) openFile(file)
    }
    const onPaste = (e) => {
      const file = e.clipboardData?.files[0]
      if (file) openFile(file)
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
    }
  }, [openFile])

  /** Back to the start screen (choose an image, recent scans). */
  const closeImage = useCallback(() => {
    requestRef.current?.abort()
    requestRef.current = null
    setRunning(false)
    setImage(null)
    setResult(null)
    setError(null)
    setActive(null)
  }, [])

  // An open image is a history entry, so Back (browser, mouse, swipe) closes it instead of leaving the tab.
  const location = useLocation()
  const navigate = useNavigate()
  const inScan = Boolean(location.state?.ocrScan)
  useEffect(() => {
    if (image && !inScan) navigate(location.pathname, { state: { ocrScan: true } })
  }, [image]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!inScan && image) closeImage() // went back
  }, [inScan]) // eslint-disable-line react-hooks/exhaustive-deps
  const goBack = useCallback(() => (inScan ? navigate(-1) : closeImage()), [inScan, navigate, closeImage])

  // Esc goes back too, unless it's closing something else (the drawer, a dialog) or the user is typing.
  useEffect(() => {
    if (!image) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape' || historyOpen || e.defaultPrevented) return
      if (e.target.closest?.('input, textarea, [contenteditable="true"], [role="dialog"]')) return
      goBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [image, historyOpen, goBack])

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text)
      setToast('Copied')
    } catch {
      setToast('Your browser blocked copying. Select the text and copy it instead.')
    }
  }

  const lines = result?.data.results ?? []
  const boxes = lines.map((line) => line.box)
  const tones = lines.map((line) => (confidenceLevel(line.confidence) === 'high' ? null : confidenceLevel(line.confidence)))

  return (
    <Box sx={{ maxWidth: 1500, mx: 'auto' }}>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) openFile(file)
          e.target.value = '' // so the same file can be chosen again
        }}
      />

      <Stack direction="row" sx={{ alignItems: 'center', mb: 2, gap: 0.5, minWidth: 0 }}>
        {image && (
          <Tooltip title="Back to scans (Esc)">
            <IconButton aria-label="Back to scans" onClick={goBack} edge="start">
              <ArrowBackIcon />
            </IconButton>
          </Tooltip>
        )}
        <ButtonBase
          disabled={!image}
          onClick={goBack}
          sx={{ borderRadius: 1, px: 0.5, flexShrink: 0, '&:hover': image ? { color: 'primary.main' } : undefined }}
        >
          <Typography variant="h5" fontWeight={600} color="inherit">
            文字認識 <Typography component="span" variant="h5" color="text.secondary">OCR</Typography>
          </Typography>
        </ButtonBase>
        {image && (
          <>
            <ChevronRightIcon sx={{ color: 'text.disabled', flexShrink: 0 }} />
            <Typography variant="h6" color="text.secondary" noWrap title={image.file.name} sx={{ minWidth: 0 }}>
              {image.file.name}
            </Typography>
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Badge badgeContent={history.length} color="primary" max={999}>
          <Button variant="outlined" startIcon={<HistoryIcon />} onClick={() => setHistoryOpen(true)} sx={{ borderRadius: 5 }}>
            History
          </Button>
        </Badge>
      </Stack>
      {opening && <LinearProgress sx={{ mb: 2, borderRadius: 1 }} />}

      {status && !status.available && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The OCR models couldn't be loaded on the server{status.error ? `: ${status.error}` : '.'}
        </Alert>
      )}
      {error && (
        <Alert
          severity="error"
          onClose={() => setError(null)}
          sx={{ mb: 2 }}
          // Reading starts by itself when an image opens; if it failed, this runs it again.
          action={
            image && !result && !running ? (
              <Button color="inherit" size="small" onClick={() => run(image)}>
                Try again
              </Button>
            ) : undefined
          }
        >
          {error}
        </Alert>
      )}

      {!image ? (
        <>
          <ImageUploadArea dragging={dragging} onBrowse={() => inputRef.current?.click()} />
          <RecentScans entries={history} onOpen={openEntry} onDelete={removeEntry} onShowAll={() => setHistoryOpen(true)} />
        </>
      ) : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '7fr 5fr' }, gap: 2, alignItems: 'start' }}>
            <Box sx={dragging ? { outline: '3px dashed', outlineColor: 'primary.main', borderRadius: 2 } : undefined}>
              <ImageViewer
                key={image.url}
                url={image.url}
                name={image.file.name}
                boxes={boxes}
                tones={tones}
                active={active}
                onActiveChange={setActive}
                onLoadError={() => {
                  setImage(null)
                  setError(`Your browser can't open "${image.file.name}". Try saving it as a PNG or JPEG.`)
                }}
              />
            </Box>
            <Box aria-live="polite" aria-busy={running}>
              {running && (
                <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, p: 2 }}>
                  <CircularProgress size={20} />
                  <Typography color="text.secondary">Reading the text…</Typography>
                </Stack>
              )}
              {!result && !running && !error && (
                <Typography color="text.secondary" sx={{ p: 2 }}>
                  The text will appear here.
                </Typography>
              )}
              {result && (
                <TextResults
                  data={result.data}
                  entryId={result.entryId}
                  savedTranslations={result.saved}
                  onTranslated={refreshHistory}
                  fileName={image.file.name}
                  active={active}
                  onActiveChange={setActive}
                  onCopy={copy}
                />
              )}
            </Box>
          </Box>
        </>
      )}

      <HistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        entries={history}
        activeId={result?.entryId}
        onOpen={openEntry}
        onDelete={removeEntry}
        onClear={clearHistory}
      />

      <Snackbar open={toast !== null} autoHideDuration={2500} onClose={() => setToast(null)} message={toast} />
    </Box>
  )
}
