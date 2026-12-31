import { moveBetween, type Move, type Place } from "./moves.ts"
import { obeyPresses } from "./running.ts"

obeyPresses()

// Set when the browser's own back or forward gesture has already shown the move.
let drawnByBrowser = false
window.addEventListener(
  "popstate",
  (event) => {
    // Unsupported browsers leave it undefined, which reads as false.
    drawnByBrowser = event.hasUAVisualTransition
  },
  // Ahead of the router's own listener.
  true
)

/**
 * The router's View Transitions, typed by the move. A browser without typed transitions changes
 * screens at once.
 */
export const viewTransitions = () =>
  typeof CSS !== "undefined" && CSS.supports("selector(:active-view-transition-type(open))")
    ? {
        types: ({
          fromLocation,
          toLocation
        }: {
          readonly fromLocation?: Place
          readonly toLocation: Place
        }): Move[] | false => {
          const drawn = drawnByBrowser
          drawnByBrowser = false
          const move = fromLocation === undefined || drawn ? undefined : moveBetween(fromLocation, toLocation)
          return move === undefined ? false : [move]
        }
      }
    : false
