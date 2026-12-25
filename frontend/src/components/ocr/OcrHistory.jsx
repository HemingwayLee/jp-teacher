// OCR history: every image read, saved on the server with its lines and the translations opened for it.
// Shown as a grid of recent scans on the start screen, and in a drawer from the History button.

import { useMemo, useState } from 'react'
import {
  Box, Button, ButtonBase, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton,
  InputAdornment, InputBase, Stack, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import CloseIcon from '@mui/icons-material/Close'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import DeleteSweepIcon from '@mui/icons-material/DeleteSweepOutlined'
import HistoryIcon from '@mui/icons-material/History'
import SearchIcon from '@mui/icons-material/Search'
import { ocrThumbUrl } from '../../api/ocr'

const LANG_LABELS = { en: 'EN', 'zh-TW': '中' }

function dayLabel(iso) {
  const date = new Date(iso)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function when(iso) {
  const date = new Date(iso)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const day = dayLabel(iso)
  return day === 'Today' ? time : `${day} ${time}`
}

function Thumb({ entry, sx }) {
  return (
    <Box
      component="img"
      src={ocrThumbUrl(entry.id)}
      alt=""
      loading="lazy"
      sx={{ display: 'block', objectFit: 'contain', bgcolor: 'grey.100', ...sx }}
    />
  )
}

function DeleteButton({ onClick, sx }) {
  return (
    <Tooltip title="Delete from history">
      <IconButton
        className="delete"
        size="small"
        aria-label="Delete from history"
        onClick={(e) => (e.stopPropagation(), onClick())}
        sx={{ opacity: 0, transition: 'opacity 150ms', '&:focus-visible': { opacity: 1 }, ...sx }}
      >
        <DeleteOutlineIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  )
}

/** The start screen's recent scans. */
export function RecentScans({ entries, onOpen, onDelete, onShowAll }) {
  if (!entries.length) return null
  const shown = entries.slice(0, 8)
  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto', mt: 5 }}>
      <Stack direction="row" sx={{ alignItems: 'center', mb: 1.5 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>
          Recent scans
        </Typography>
        {entries.length > shown.length && (
          <Button size="small" startIcon={<HistoryIcon />} onClick={onShowAll}>
            All {entries.length}
          </Button>
        )}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 2 }}>
        {shown.map((entry) => (
          <Box
            key={entry.id}
            sx={{
              position: 'relative',
              borderRadius: 2,
              overflow: 'hidden',
              bgcolor: 'background.paper',
              border: 1,
              borderColor: 'divider',
              transition: 'box-shadow 150ms, transform 150ms',
              '&:hover': { boxShadow: 4, transform: 'translateY(-2px)' },
              '&:hover .delete': { opacity: 1 },
            }}
          >
            <ButtonBase onClick={() => onOpen(entry)} sx={{ display: 'block', width: '100%', textAlign: 'left' }}>
              <Thumb entry={entry} sx={{ width: '100%', aspectRatio: '4 / 3' }} />
              <Box sx={{ p: 1.25 }}>
                <Typography
                  sx={{
                    fontSize: '0.95rem',
                    lineHeight: 1.4,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    minHeight: '2.8em',
                  }}
                >
                  {entry.preview || <Box component="span" sx={{ color: 'text.disabled' }}>No text found</Box>}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {when(entry.created_at)} · {entry.count} {entry.count === 1 ? 'line' : 'lines'}
                </Typography>
              </Box>
            </ButtonBase>
            <DeleteButton
              onClick={() => onDelete(entry)}
              sx={{ position: 'absolute', top: 6, right: 6, bgcolor: 'rgba(255,255,255,0.9)', '&:hover': { bgcolor: '#fff' } }}
            />
          </Box>
        ))}
      </Box>
    </Box>
  )
}

/** All scans, searchable, grouped by day. */
export function HistoryDrawer({ open, onClose, entries, activeId, onOpen, onDelete, onClear }) {
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? entries.filter((e) => e.text.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)) : entries
    const byDay = []
    for (const entry of list) {
      const label = dayLabel(entry.created_at)
      if (byDay.at(-1)?.label !== label) byDay.push({ label, entries: [] })
      byDay.at(-1).entries.push(entry)
    }
    return byDay
  }, [entries, query])

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 420 } } }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1, px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
        <HistoryIcon color="action" />
        <Typography fontWeight={700} sx={{ flex: 1 }}>
          Scan history <Typography component="span" color="text.secondary">{entries.length}</Typography>
        </Typography>
        <Tooltip title="Clear history">
          <span>
            <IconButton size="small" onClick={() => setConfirming(true)} disabled={!entries.length}>
              <DeleteSweepIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <IconButton size="small" onClick={onClose} aria-label="Close history">
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>

      <Box sx={{ px: 2, pt: 1.5, pb: 1 }}>
        <InputBase
          fullWidth
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search text or file name"
          startAdornment={
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          }
          sx={{ px: 1.5, py: 0.5, borderRadius: 5, bgcolor: 'action.hover' }}
        />
      </Box>

      <Box sx={{ flex: 1, overflowY: 'auto', px: 1, pb: 2 }}>
        {groups.map((group) => (
          <Box key={group.label}>
            <Typography
              variant="overline"
              color="text.secondary"
              sx={{ display: 'block', px: 1, pt: 1, position: 'sticky', top: 0, bgcolor: 'background.paper', zIndex: 1 }}
            >
              {group.label}
            </Typography>
            {group.entries.map((entry) => {
              const active = entry.id === activeId
              return (
                <Box
                  key={entry.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(entry)}
                  onKeyDown={(e) => e.key === 'Enter' && onOpen(entry)}
                  sx={{
                    display: 'flex',
                    gap: 1.5,
                    alignItems: 'center',
                    p: 1,
                    mb: 0.5,
                    borderRadius: 2,
                    cursor: 'pointer',
                    bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.08) : 'transparent',
                    boxShadow: active ? (t) => `inset 3px 0 0 ${t.palette.primary.main}` : 'none',
                    '&:hover': { bgcolor: active ? undefined : 'action.hover' },
                    '&:hover .delete': { opacity: 1 },
                    outline: 0,
                    '&:focus-visible': { bgcolor: 'action.focus' },
                  }}
                >
                  <Thumb entry={entry} sx={{ width: 76, height: 57, borderRadius: 1, flexShrink: 0, border: 1, borderColor: 'divider' }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography noWrap sx={{ fontSize: '0.95rem' }}>
                      {entry.preview || <Box component="span" sx={{ color: 'text.disabled' }}>No text found</Box>}
                    </Typography>
                    <Stack direction="row" sx={{ alignItems: 'center', gap: 0.75, mt: 0.25 }}>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                        {new Date(entry.created_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} ·{' '}
                        {entry.count} {entry.count === 1 ? 'line' : 'lines'} · {entry.name}
                      </Typography>
                      {entry.translated.map((lang) => (
                        <Chip key={lang} label={LANG_LABELS[lang] ?? lang} size="small" variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />
                      ))}
                    </Stack>
                  </Box>
                  <DeleteButton onClick={() => onDelete(entry)} />
                </Box>
              )
            })}
          </Box>
        ))}
        {!groups.length && (
          <Typography color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>
            {entries.length ? 'Nothing matches.' : 'Images you read are kept here.'}
          </Typography>
        )}
      </Box>

      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>Clear the scan history?</DialogTitle>
        <DialogContent>
          <Typography>All {entries.length} saved images, their text and translations are deleted.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => (setConfirming(false), onClear())}>
            Clear
          </Button>
        </DialogActions>
      </Dialog>
    </Drawer>
  )
}
