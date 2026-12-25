import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Box } from '@mui/material'
import Navigation from './components/Navigation'
import ChatPage from './components/chat/ChatPage'
import Vocabulary from './components/Vocabulary'
import Translate from './components/Translate'
import Practice from './components/practice/Practice'
import OcrPage from './components/ocr/OcrPage'

export default function App() {
  const onChat = useLocation().pathname.startsWith('/chat')

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      <Navigation />

      {/* Stays mounted while hidden so an answer being streamed isn't interrupted by switching tabs. */}
      <Box sx={{ display: onChat ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
        <ChatPage active={onChat} />
      </Box>

      {!onChat && (
        <Box component="main" sx={{ flex: 1, overflowY: 'auto', p: 3 }}>
          <Routes>
            <Route path="/vocabulary" element={<Vocabulary />} />
            <Route path="/translate" element={<Translate />} />
            <Route path="/practice/*" element={<Practice />} />
            <Route path="/ocr" element={<OcrPage />} />
            <Route path="*" element={<Navigate to="/chat" replace />} />
          </Routes>
        </Box>
      )}
    </Box>
  )
}
