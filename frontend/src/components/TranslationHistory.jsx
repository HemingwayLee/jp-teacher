import { useMemo, useState } from 'react'
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  IconButton, InputAdornment, InputBase, Stack, Tooltip, Typography,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import CloseIcon from '@mui/icons-material/Close'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined'
import HistoryIcon from '@mui/icons-material/History'
import SearchIcon from '@mui/icons-material/Search'
import StarIcon from '@mui/icons-material/Star'
import StarBorderIcon from '@mui/icons-material/StarBorder'

const SHORT = { ja: '日本語', en: 'EN', 'zh-TW': '繁中' }

// Each direction has its own color: from Japanese (cool blue) and into Japanese (warm amber).
const DIRECTION_COLORS = {
  fromJa: { main: '#1565c0', label: '日本語 → EN / 繁中' },
  toJa: { main: '#e65100', label: 'EN / 繁中 → 日本語' },
}
const directionOf = (entry) => (entry.source === 'ja' ? 'fromJa' : 'toJa')

// Filters: everything, starred, or one direction (Japanese to/from each partner language).
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'starred', label: '★ Starred' },
  { key: 'ja>en', label: '日本語 → EN', source: 'ja', target: 'en' },
  { key: 'en>ja', label: 'EN → 日本語', source: 'en', target: 'ja' },
  { key: 'ja>zh-TW', label: '日本語 → 繁中', source: 'ja', target: 'zh-TW' },
  { key: 'zh-TW>ja', label: '繁中 → 日本語', source: 'zh-TW', target: 'ja' },
]

const clamp = (lines) => ({
  display: '-webkit-box',
  WebkitLineClamp: lines,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  wordBreak: 'break-word',
})

function dayLabel(date) {
  const today = new Date()
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(today) - startOf(date)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' })
}

const timeLabel = (date) => date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

function Entry({ entry, active, onSelect, onStar, onDelete }) {
  const date = new Date(entry.created_at)
  const color = DIRECTION_COLORS[directionOf(entry)].main
  return (
    <Box
      role="button"
      tabIndex={0}
      onClick={() => onSelect(entry)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect(entry))}
      sx={{
        position: 'relative',
        p: 1.5,
        pr: 1,
        pl: 2,
        borderRadius: 2,
        border: 1,
        borderColor: active ? color : alpha(color, 0.25),
        bgcolor: alpha(color, active ? 0.16 : 0.06),
        // A strip in the direction's color down the left edge.
        boxShadow: `inset 4px 0 0 ${color}`,
        cursor: 'pointer',
        transition: 'border-color 120ms, background-color 120ms',
        '&:hover': { borderColor: color, bgcolor: alpha(color, active ? 0.18 : 0.11) },
        '&:hover .delete, &:focus-within .delete': { opacity: 1 },
        outline: 0,
        '&:focus-visible': { boxShadow: `inset 4px 0 0 ${color}, 0 0 0 2px ${color}` },
      }}
    >
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1, mb: 0.75 }}>
        <Typography
          variant="caption"
          sx={{ fontWeight: 700, color: 'common.white', bgcolor: color, px: 0.75, py: 0.1, borderRadius: 1 }}
        >
          {SHORT[entry.source]} → {SHORT[entry.target]}
        </Typography>
        <Typography variant="caption" color="text.disabled" sx={{ mr: 'auto' }}>
          {timeLabel(date)}
        </Typography>
        <Tooltip title="Delete">
          <IconButton
            className="delete"
            size="small"
            aria-label="Delete translation"
            onClick={(e) => {
              e.stopPropagation()
              onDelete(entry)
            }}
            sx={{ opacity: 0, transition: 'opacity 120ms', p: 0.5 }}
          >
            <DeleteOutlineIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title={entry.starred ? 'Unstar' : 'Star: keep it when clearing history'}>
          <IconButton
            size="small"
            aria-label={entry.starred ? 'Unstar' : 'Star'}
            aria-pressed={entry.starred}
            onClick={(e) => {
              e.stopPropagation()
              onStar(entry)
            }}
            sx={{ p: 0.5, color: entry.starred ? 'warning.main' : 'text.disabled' }}
          >
            {entry.starred ? <StarIcon sx={{ fontSize: 18 }} /> : <StarBorderIcon sx={{ fontSize: 18 }} />}
          </IconButton>
        </Tooltip>
      </Stack>
      <Typography sx={{ fontWeight: 500, lineHeight: 1.5, ...clamp(2) }}>{entry.text}</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.25, lineHeight: 1.5, ...clamp(2) }}>
        {entry.translation}
      </Typography>
    </Box>
  )
}

/**
 * The Translate tab's history: search, filter by direction or starred, grouped by day. Clicking an entry loads
 * it back into the panels; starred entries survive "Clear history".
 */
export default function TranslationHistory({ entries, activeId, onSelect, onStar, onDelete, onClear, onClose }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [confirmClear, setConfirmClear] = useState(false)

  const groups = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter)
    const q = query.trim().toLowerCase()
    const shown = entries.filter(
      (e) =>
        (filter === 'all' || (filter === 'starred' ? e.starred : e.source === f.source && e.target === f.target)) &&
        (!q || e.text.toLowerCase().includes(q) || e.translation.toLowerCase().includes(q))
    )
    const byDay = []
    for (const e of shown) {
      const label = dayLabel(new Date(e.created_at))
      if (byDay.at(-1)?.label !== label) byDay.push({ label, entries: [] })
      byDay.at(-1).entries.push(e)
    }
    return byDay
  }, [entries, filter, query])

  const starredCount = entries.filter((e) => e.starred).length
  const filtering = filter !== 'all' || query.trim()

  return (
    <Stack sx={{ height: '100%', minHeight: 0 }}>
      {/* Header */}
      <Stack direction="row" sx={{ alignItems: 'center', gap: 1, px: 2, height: 57, flexShrink: 0, borderBottom: 1, borderColor: 'divider' }}>
        <HistoryIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        <Typography variant="subtitle1" fontWeight={600}>
          History
        </Typography>
        <Typography variant="body2" color="text.disabled" sx={{ mr: 'auto' }}>
          {entries.length}
        </Typography>
        <Tooltip title="Clear history">
          <span>
            <IconButton size="small" onClick={() => setConfirmClear(true)} disabled={entries.length === starredCount}>
              <DeleteSweepOutlinedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {onClose && (
          <Tooltip title="Hide history">
            <IconButton size="small" onClick={onClose}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      {/* Search and filters */}
      <Box sx={{ px: 2, pt: 1.5, pb: 1, flexShrink: 0 }}>
        <InputBase
          fullWidth
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search history"
          startAdornment={
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          }
          endAdornment={
            query && (
              <IconButton size="small" onClick={() => setQuery('')} aria-label="Clear search">
                <CloseIcon sx={{ fontSize: 16 }} />
              </IconButton>
            )
          }
          sx={{ px: 1.5, py: 0.5, borderRadius: 5, bgcolor: 'action.hover', mb: 1.25 }}
        />
        <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
          {FILTERS.map((f) => (
            <Chip
              key={f.key}
              label={f.label}
              size="small"
              color={filter === f.key ? 'primary' : 'default'}
              variant={filter === f.key ? 'filled' : 'outlined'}
              onClick={() => setFilter(f.key)}
            />
          ))}
        </Stack>
        <Stack direction="row" sx={{ gap: 2, mt: 1.25, flexWrap: 'wrap' }}>
          {Object.values(DIRECTION_COLORS).map(({ main, label }) => (
            <Stack key={label} direction="row" sx={{ alignItems: 'center', gap: 0.75 }}>
              <Box sx={{ width: 12, height: 12, borderRadius: 0.5, bgcolor: alpha(main, 0.15), borderLeft: `3px solid ${main}` }} />
              <Typography variant="caption" color="text.secondary">
                {label}
              </Typography>
            </Stack>
          ))}
        </Stack>
      </Box>

      {/* Entries */}
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, pb: 2 }}>
        {groups.length === 0 ? (
          <Stack sx={{ alignItems: 'center', textAlign: 'center', color: 'text.disabled', mt: 6, px: 2, gap: 1 }}>
            <HistoryIcon sx={{ fontSize: 40 }} />
            <Typography variant="body2">
              {filtering ? 'No translations match.' : 'Your translations will appear here.'}
            </Typography>
          </Stack>
        ) : (
          groups.map((group) => (
            <Box key={group.label}>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ display: 'block', mt: 1, mb: 0.5, position: 'sticky', top: 0, bgcolor: 'background.paper', zIndex: 1 }}
              >
                {group.label}
              </Typography>
              <Stack sx={{ gap: 1 }}>
                {group.entries.map((e) => (
                  <Entry
                    key={e.id}
                    entry={e}
                    active={e.id === activeId}
                    onSelect={onSelect}
                    onStar={onStar}
                    onDelete={onDelete}
                  />
                ))}
              </Stack>
            </Box>
          ))
        )}
      </Box>

      <Dialog open={confirmClear} onClose={() => setConfirmClear(false)}>
        <DialogTitle>Clear translation history?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {starredCount > 0
              ? `${entries.length - starredCount} translations will be deleted. Your ${starredCount} starred ones are kept.`
              : `All ${entries.length} translations will be deleted.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setConfirmClear(false)
              onClear()
            }}
          >
            Clear
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
