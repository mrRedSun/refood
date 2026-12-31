/** The animations of the View Transition on screen; none where nothing is moving. */
export const transitionAnimations = (): readonly Animation[] =>
  (typeof document.getAnimations === "function" ? document.getAnimations() : []).filter(
    ({ effect }) => effect instanceof KeyframeEffect && effect.pseudoElement?.startsWith("::view-transition") === true
  )

export const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve()
    })
  })

/*
 * A browser gives a press made during a transition to the document, not to what is under it. Such a
 * press ends the transition and then reaches the button it was aimed at, so it is never lost.
 */
export const obeyPresses = () => {
  document.addEventListener("click", ({ target, clientX, clientY }) => {
    if (target !== document.documentElement) return
    const running = transitionAnimations()
    if (running.length === 0) return
    for (const animation of running) animation.finish()
    // Two frames on, the page is drawn again and can be asked what lies at that point.
    void nextFrame()
      .then(nextFrame)
      .then(() => {
        document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("button, a[href]")?.click()
      })
  })
}
