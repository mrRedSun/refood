export interface Chime {
  /** Call from a tap, so the browser lets the sound play later. */
  readonly prime: () => void
  /** A timer has ended, a Recipe's (`Kitchen`) or a MealPrep's (`PrepProvider`): called once for each end. */
  readonly ring: () => void
  readonly close: () => void
}

/** Two soft notes through Web Audio; silent where the browser has none. */
export const createChime = (): Chime => {
  let context: AudioContext | undefined

  const open = (): AudioContext | undefined => {
    if (!("AudioContext" in window)) return undefined
    context ??= new AudioContext()
    return context
  }

  const note = (audio: AudioContext, frequency: number, after: number) => {
    const at = audio.currentTime + after
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.type = "sine"
    tone.frequency.setValueAtTime(frequency, at)
    volume.gain.setValueAtTime(0.0001, at)
    volume.gain.exponentialRampToValueAtTime(0.2, at + 0.03)
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.7)
    tone.connect(volume)
    volume.connect(audio.destination)
    tone.start(at)
    tone.stop(at + 0.75)
  }

  return {
    prime: () => {
      void open()?.resume()
    },
    ring: () => {
      const audio = open()
      if (audio === undefined) return
      void audio.resume()
      note(audio, 880, 0)
      note(audio, 1174.66, 0.22)
    },
    close: () => {
      void context?.close()
      context = undefined
    }
  }
}
