import { countOf, formatHour, listOf } from "./plural.ts"
import type { TimerStrings } from "./timer.ts"

const timers = { one: "таймер", few: "таймери", many: "таймерів", other: "таймера" }
const minutesWord = { one: "хвилину", few: "хвилини", many: "хвилин", other: "хвилини" }

export const timerUk: TimerStrings = {
  one: "Таймер",
  several: "Таймери",
  start: "Запустити",
  without: "Без таймера",
  goOnWithout: "Далі без таймера",
  readyAt: (time) => `Готово о ${formatHour("uk", time)}`,
  standing: "Не запущено",
  paused: "На паузі",
  timeUp: "Час вийшов",
  atEnd: "Наприкінці",
  now: "Зараз",
  pause: "Призупинити",
  goOn: "Продовжити",
  clear: "Готово, прибрати",
  change: (minutes) => `${minutes < 0 ? "−" : "+"}${String(Math.abs(minutes))} хв`,
  changeLabel: (minutes) =>
    minutes < 0
      ? `Зменшити на ${countOf("uk", -minutes, minutesWord)}`
      : `Додати ${countOf("uk", minutes, minutesWord)}`,
  reset: (length) => `Скинути до ${length}`,
  cancel: "Скасувати таймер",
  others: "Інші таймери",
  clearAll: "Прибрати всі",
  clearAllTitle: (count) =>
    count === 2 ? "Прибрати обидва таймери?" : `Прибрати всі ${countOf("uk", count, timers)}?`,
  clearAllText: (names) => `${listOf("uk", names)}: час більше не відлічується. Зроблені кроки лишаються зробленими.`,
  keep: "Залишити",
  step: (step) => `Крок ${String(step)}`,
  left: (time) => `залишилося ${time}`
}
