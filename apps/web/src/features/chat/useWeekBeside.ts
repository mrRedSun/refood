import { useEffect, useRef, useState } from "react"
import { useWeek } from "../plan/useWeek.ts"
import { weekOf } from "../plan/model/week.ts"

/** This week's meals for the panel beside a chat, read again after each reply in case it changed them. */
export const useWeekBeside = (streaming: boolean) => {
  const week = weekOf(new Date())
  const meals = useWeek(week)
  const { retry } = meals
  const wasStreaming = useRef(streaming)
  useEffect(() => {
    if (wasStreaming.current && !streaming) retry()
    wasStreaming.current = streaming
  }, [streaming, retry])
  // What the last answer said, kept while the week is read again.
  const [planned, setPlanned] = useState(false)
  const { state } = meals.view
  if (state._tag === "Ready" && planned !== state.value.slots.length > 0) setPlanned(!planned)
  return { week, meals, planned }
}
