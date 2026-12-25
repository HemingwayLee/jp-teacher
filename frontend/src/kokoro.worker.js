// Runs the Kokoro-82M voice model (ONNX, WebAssembly) off the main thread, one request at a time.
import { KokoroTTS } from 'kokoro-js'

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX'
const VOICES = { ja: 'jf_alpha', en: 'af_heart' }

let tts = null

self.onmessage = async ({ data }) => {
  const { id, type, lang, text, phonemes, speed } = data
  try {
    if (type === 'load') {
      // About 92 MB, downloaded once: the browser keeps it in its cache.
      tts = await KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'wasm' })
      self.postMessage({ id })
      return
    }
    const voice = VOICES[lang]
    let audio
    if (lang === 'ja') {
      // kokoro-js can only read English text, so Japanese arrives as phonemes.
      const { input_ids } = tts.tokenizer(phonemes, { truncation: true })
      audio = await tts.generate_from_ids(input_ids, { voice, speed })
    } else {
      audio = await tts.generate(text, { voice, speed })
    }
    const samples = audio.audio
    self.postMessage({ id, samples, sampleRate: audio.sampling_rate }, [samples.buffer])
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) })
  }
}
