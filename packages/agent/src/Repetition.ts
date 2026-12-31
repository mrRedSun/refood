// A model that breaks down writes one phrase over and over until a limit stops it. This finds that
// while the text arrives: it looks for a tail that is exactly periodic, whatever the chunks were.

/** The longest phrase looked for, in UTF-16 units. */
const maxPeriod = 400
/** A phrase this long is pathological after fewer repeats than a short one. */
const longPhrase = 40
const shortRepeats = 8
const longRepeats = 4
/** The least a repeated run holds before it counts. */
const minRun = 160
/** Rules, table borders and runs of dots repeat by design, so a run without letters must be longer. */
const minRunWithoutLetters = 800

const letters = /\p{L}/u

export interface RepetitionWatch {
  /**
   * Takes the next chunk. Once a phrase has been repeated too often, the position where the first of
   * its copies begins, in everything given so far; until then, undefined.
   */
  readonly add: (chunk: string) => number | undefined
}

/**
 * Watches one stream of text. Each character costs one comparison per possible phrase length, so a
 * chunk is cheap however long the text has grown.
 */
export const watchRepetition = (): RepetitionWatch => {
  let text = ""
  /** The latest characters, so that comparing them never has to read the growing text. */
  const recent = new Uint16Array(maxPeriod + 1)
  /** For each period, how many characters in a row equal the one that many before them. */
  const run = new Int32Array(maxPeriod + 1)
  let found: number | undefined

  const start = (end: number, period: number): number | undefined => {
    const length = (run[period] ?? 0) + period
    const repeats = Math.floor(length / period)
    if (length < minRun || repeats < (period < longPhrase ? shortRepeats : longRepeats)) {
      return undefined
    }
    if (!letters.test(text.slice(end - period, end)) && length < minRunWithoutLetters) {
      return undefined
    }
    return end - length
  }

  return {
    add: (chunk) => {
      let at = text.length
      text += chunk
      for (; found === undefined && at < text.length; at++) {
        const code = chunk.charCodeAt(at - (text.length - chunk.length))
        recent[at % recent.length] = code
        const furthest = Math.min(at, maxPeriod)
        for (let period = 1; period <= furthest; period++) {
          if (recent[(at - period) % recent.length] !== code) {
            run[period] = 0
            continue
          }
          run[period] = (run[period] ?? 0) + 1
          found ??= start(at + 1, period)
        }
      }
      return found
    }
  }
}

const splitsWord = /[\p{L}\p{N}]{2}/u

/**
 * The text before a repetition that begins at `from`, without a word left in half: the run may
 * start inside the word before it.
 */
export const textBefore = (text: string, from: number): string => {
  const kept = text.slice(0, from)
  return splitsWord.test(text.slice(from - 1, from + 1)) ? kept.replace(/\S+$/u, "").trimEnd() : kept.trimEnd()
}

/** A text with a repetition cut off, as it was stored before anything looked for one. */
export const withoutRepetition = (text: string): string => {
  const from = watchRepetition().add(text)
  return from === undefined ? text : textBefore(text, from)
}
