import type { Word } from '../types/api'

let activeAudio: HTMLAudioElement | null = null
let speaking = false

export function stopWordAudio() {
  activeAudio?.pause()
  activeAudio = null
  if (speaking && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  speaking = false
}

export function playWordAudio(word: Word, unavailable?: () => void) {
  stopWordAudio()
  const url =
    word.audioUrl ||
    `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word.spelling)}&type=2`
  const audio = new Audio(url)
  activeAudio = audio
  void audio.play().catch(() => {
    if (activeAudio !== audio) return
    if ('speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(word.spelling)
      utter.lang = 'en-US'
      speaking = true
      utter.onend = () => { if (activeAudio === audio) speaking = false }
      utter.onerror = () => { if (activeAudio === audio) unavailable?.() }
      window.speechSynthesis.speak(utter)
    } else unavailable?.()
  })
}
