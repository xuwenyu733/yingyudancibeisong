import type { Word } from '../types/api'

let activeAudio: HTMLAudioElement | null = null
let speaking = false
let speechStartTimer = 0
let playSequence = 0

export function stopWordAudio() {
  ++playSequence
  window.clearTimeout(speechStartTimer)
  const audio = activeAudio
  activeAudio = null
  if (audio) {
    audio.onerror = null
    audio.pause()
  }
  const wasSpeaking = speaking
  speaking = false
  if (wasSpeaking) window.speechSynthesis?.cancel()
}

export function playWordAudio(word: Word, unavailable?: () => void, ready?: () => void) {
  stopWordAudio()
  const url =
    word.audioUrl ||
    `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word.spelling)}&type=2`
  const request = playSequence
  let usingSpeech = false
  function fail() {
    if (request !== playSequence) return
    stopWordAudio()
    unavailable?.()
  }
  function trySpeech() {
    if (request !== playSequence || usingSpeech) return
    usingSpeech = true
    const source = activeAudio
    activeAudio = null
    if (source) {
      source.onerror = null
      source.pause()
    }
    const synthesis = window.speechSynthesis
    if (!synthesis || typeof window.SpeechSynthesisUtterance !== 'function') { fail(); return }
    try {
      const utterance = new SpeechSynthesisUtterance(word.spelling)
      utterance.lang = 'en-US'
      let started = false
      utterance.onstart = () => {
        if (request !== playSequence) return
        started = true
        window.clearTimeout(speechStartTimer)
        ready?.()
      }
      utterance.onend = () => {
        if (request !== playSequence) return
        speaking = false
        window.clearTimeout(speechStartTimer)
        if (!started) fail()
      }
      utterance.onerror = fail
      speechStartTimer = window.setTimeout(fail, 2500)
      speaking = true
      synthesis.speak(utterance)
    } catch { fail() }
  }
  try {
    const audio = new Audio(url)
    activeAudio = audio
    audio.onerror = trySpeech
    void audio.play().then(() => {
      if (request === playSequence && !usingSpeech) ready?.()
    }, trySpeech)
  } catch { trySpeech() }
  return () => { if (request === playSequence) stopWordAudio() }
}
