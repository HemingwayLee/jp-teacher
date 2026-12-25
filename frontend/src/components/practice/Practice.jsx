// The Practice tab (練習): Shadowing and Pattern Drill, side by side.

import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Box, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import RecordVoiceOverIcon from '@mui/icons-material/RecordVoiceOver'
import BoltIcon from '@mui/icons-material/Bolt'
import { readJson, writeJson } from '../../pronunciation'
import ShadowingPractice from './ShadowingPractice'
import DrillPractice from './DrillPractice'

const MODE_KEY = 'practiceMode'

const MODES = [
  { path: 'shadowing', ja: '影子跟讀', en: 'Shadowing', hint: 'Copy the sound', icon: <RecordVoiceOverIcon /> },
  { path: 'drill', ja: '句型訓練', en: 'Pattern Drill', hint: 'Build sentences in 3 seconds', icon: <BoltIcon /> },
]

export default function Practice() {
  const navigate = useNavigate()
  const mode = useLocation().pathname.split('/')[2]

  const choose = (_, value) => {
    if (!value) return
    writeJson(MODE_KEY, value)
    navigate(`/practice/${value}`)
  }

  return (
    <Box sx={{ maxWidth: 1300, mx: 'auto' }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 2, mb: 2.5, flexWrap: 'wrap' }}>
        <Typography variant="h5" fontWeight={600} sx={{ mr: 'auto' }}>
          練習 <Typography component="span" variant="h5" color="text.secondary">Practice</Typography>
        </Typography>
        <ToggleButtonGroup exclusive value={mode} onChange={choose} color="primary">
          {MODES.map((m) => (
            <ToggleButton key={m.path} value={m.path} sx={{ textTransform: 'none', gap: 1, px: 2, py: 0.75, borderRadius: 2 }}>
              {m.icon}
              <Box sx={{ textAlign: 'left', lineHeight: 1.2 }}>
                <Typography fontWeight={700} fontSize="0.95rem" lineHeight={1.2}>
                  {m.ja} · {m.en}
                </Typography>
                <Typography variant="caption" color="text.secondary">{m.hint}</Typography>
              </Box>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Stack>

      <Routes>
        <Route path="shadowing" element={<ShadowingPractice />} />
        <Route path="drill" element={<DrillPractice />} />
        <Route path="*" element={<Navigate to={readJson(MODE_KEY, 'shadowing') === 'drill' ? 'drill' : 'shadowing'} replace />} />
      </Routes>
    </Box>
  )
}
