/** The words of a timer's view, shared by a MealPrep and a Recipe being cooked. */
export interface TimerStrings {
  readonly one: string
  readonly several: string
  readonly start: string
  /** Goes on with the cooking and leaves the timer out; the longer one where there is room. */
  readonly without: string
  readonly goOnWithout: string
  readonly readyAt: (time: Date) => string
  readonly standing: string
  readonly paused: string
  readonly timeUp: string
  readonly atEnd: string
  readonly now: string
  readonly pause: string
  readonly goOn: string
  readonly clear: string
  /** `−1 min` or `+5 min`, and the same said in words. */
  readonly change: (minutes: number) => string
  readonly changeLabel: (minutes: number) => string
  readonly reset: (length: string) => string
  readonly cancel: string
  readonly others: string
  readonly clearAll: string
  readonly clearAllTitle: (count: number) => string
  readonly clearAllText: (names: readonly string[]) => string
  readonly keep: string
  /** Which step of a Recipe a timer belongs to. */
  readonly step: (step: number) => string
  readonly left: (time: string) => string
}
