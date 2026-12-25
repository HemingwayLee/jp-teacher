import axios from 'axios'

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
})

export const getVocabulary = () => api.get('/vocabulary')

export const addVocabulary = (word) => api.post('/vocabulary', word)

export const deleteVocabulary = (id) => api.delete(`/vocabulary/${id}`)

// Claude writes the word's 3 example sentences (again); returns the word with them.
export const generateExamples = (id) => api.post(`/vocabulary/${id}/examples`)

// source / target: "ja", "en" or "zh-TW"
export const translateText = (text, source, target) =>
  api.post('/translate', { text, source, target })

export default api

// Translation history (Translate tab)
export const getTranslationHistory = () => api.get('/translations')
export const starTranslation = (id, starred) => api.patch(`/translations/${id}`, { starred })
export const deleteTranslation = (id) => api.delete(`/translations/${id}`)
export const clearTranslationHistory = () => api.delete('/translations', { params: { keep_starred: true } })

// Each text as words with their hiragana reading: [[surface, reading], ...] (for shadowing)
export const getReadings = (texts) => api.post('/readings', { texts })

// Pattern drills (Practice tab). kind: "substitution" | "transformation" | "expansion"
export const getDrills = () => api.get('/drills')
export const addDrill = (pattern) => api.post('/drills', pattern)
export const deleteDrill = (id) => api.delete(`/drills/${id}`)
export const getDrillSet = (id, kind, regenerate = false) =>
  api.post(`/drills/${id}/sets/${kind}`, null, { params: { regenerate } })
export const recordDrill = (id, result) => api.post(`/drills/${id}/results`, result)
export const judgeAnswer = (question, answer, pattern) => api.post('/drills/judge', { question, answer, pattern })
