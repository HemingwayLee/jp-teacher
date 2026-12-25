import { useNavigate, useLocation } from 'react-router-dom'
import {
  AppBar, Toolbar, Typography, Tabs, Tab, Box,
} from '@mui/material'
import SmartToyIcon from '@mui/icons-material/SmartToy'
import MenuBookIcon from '@mui/icons-material/MenuBook'
import TranslateIcon from '@mui/icons-material/Translate'
import FitnessCenterIcon from '@mui/icons-material/FitnessCenter'
import DocumentScannerIcon from '@mui/icons-material/DocumentScanner'
import { FuriganaSwitch } from './Furigana'

const tabs = [
  { label: 'Claude Code', path: '/chat', icon: <SmartToyIcon /> },
  { label: 'Vocabulary', path: '/vocabulary', icon: <MenuBookIcon /> },
  { label: 'Translate', path: '/translate', icon: <TranslateIcon /> },
  { label: '練習 Practice', path: '/practice', icon: <FitnessCenterIcon /> },
  { label: 'OCR', path: '/ocr', icon: <DocumentScannerIcon /> },
]

export default function Navigation() {
  const navigate = useNavigate()
  const location = useLocation()
  const current = tabs.findIndex((t) => location.pathname.startsWith(t.path))

  return (
    <AppBar position="static">
      <Toolbar>
        <Typography variant="h6" sx={{ mr: 4, fontWeight: 700, letterSpacing: 1 }}>
          🇯🇵 JP Teacher
        </Typography>
        <Tabs
          value={current === -1 ? 0 : current}
          onChange={(_, v) => navigate(tabs[v].path)}
          textColor="inherit"
          indicatorColor="secondary"
        >
          {tabs.map((t) => (
            <Tab key={t.path} label={t.label} icon={t.icon} iconPosition="start" />
          ))}
        </Tabs>
        <FuriganaSwitch />
      </Toolbar>
    </AppBar>
  )
}
