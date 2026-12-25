// How sure the OCR model is of a line. Most lines are read near 100%, so the display stays quiet unless a
// line is worth checking: then its number, meter and box turn amber (or red).

export function confidenceLevel(confidence) {
  if (confidence >= 0.9) return 'high'
  if (confidence >= 0.8) return 'mid'
  return 'low'
}
