import { useLayoutEffect, useRef, type RefObject } from "react"

/**
 * A ref that always holds the latest `value`, so an effect can call a callback prop without listing
 * it as a dependency. A parent that passes an inline arrow then neither restarts the effect nor
 * fires it again.
 */
export const useLatest = <A>(value: A): RefObject<A> => {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}
