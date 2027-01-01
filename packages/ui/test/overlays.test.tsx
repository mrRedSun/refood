// @vitest-environment happy-dom
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { MotionGlobalConfig } from "motion/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import {
  AssistantMessage,
  ChangesAppliedCard,
  OverlayLayout,
  RecipeMessageCard,
  Sheet,
  Soup,
  TimerRing,
  idle,
  type TimerState,
  Toast,
  dismissDistance,
  reducedTransition,
  shouldDismiss,
  springs,
  useSpring
} from "../src/index.ts"
import { prefersReducedMotion, setupComponentTests } from "./setup.ts"

setupComponentTests()

const SheetHarness = () => {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
      >
        Список покупок
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false)
        }}
        title="Список покупок"
        closeLabel="Закрити"
        footer={<button type="button">Додати в кошик Сільпо</button>}
      >
        <p>Буряк</p>
      </Sheet>
    </>
  )
}

describe("Sheet", () => {
  it("takes focus, keeps Tab inside, closes on Escape and gives focus back", async () => {
    render(<SheetHarness />)
    const opener = screen.getByRole("button", { name: "Список покупок" })
    await userEvent.click(opener)
    const dialog = screen.getByRole("dialog", { name: "Список покупок" })
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    const close = screen.getByRole("button", { name: "Закрити" })
    expect(document.activeElement).toBe(close)
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Додати в кошик Сільпо" }))
    await userEvent.tab()
    expect(document.activeElement).toBe(close)
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Додати в кошик Сільпо" }))
    const returned = vi.spyOn(opener, "focus")
    await userEvent.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    expect(document.activeElement).toBe(opener)
    // Giving focus back moves nothing: an opener in a sticky bar would otherwise scroll the page.
    expect(returned).toHaveBeenCalledWith({ preventScroll: true })
  })

  it.each([
    [false, "max-w-lg", "max-w-2xl"],
    [true, "max-w-2xl", "max-w-lg"]
  ])("gives a desktop dialog one width, the wider one when wide is %s", (wide, has, lacks) => {
    render(
      <OverlayLayout value="desktop">
        <Sheet open onClose={vi.fn()} title="Photos" closeLabel="Close" wide={wide}>
          photos
        </Sheet>
      </OverlayLayout>
    )
    // Both at once would leave the narrower one in charge, by the stylesheet's order.
    const classes = screen.getByRole("dialog").classList
    expect([classes.contains(has), classes.contains(lacks)]).toEqual([true, false])
  })

  it("closes from the scrim", async () => {
    render(<SheetHarness />)
    await userEvent.click(screen.getByRole("button", { name: "Список покупок" }))
    await userEvent.click(screen.getByTestId("sheet-scrim"))
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
  })

  it("makes the page behind it inert while open, and only while open", async () => {
    const elsewhere = document.createElement("div")
    elsewhere.setAttribute("inert", "")
    document.body.append(elsewhere)
    const { container } = render(<SheetHarness />)
    expect(container.hasAttribute("inert")).toBe(false)

    await userEvent.click(screen.getByRole("button", { name: "Список покупок" }))
    const dialog = screen.getByRole("dialog", { name: "Список покупок" })
    expect(container.hasAttribute("inert")).toBe(true)
    expect(dialog.closest("[inert]")).toBeNull()

    await userEvent.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    expect(container.hasAttribute("inert")).toBe(false)
    // Something that was inert before the sheet opened stays inert.
    expect(elsewhere.hasAttribute("inert")).toBe(true)
    elsewhere.remove()
  })

  it("dismisses on a long or fast downward drag only", () => {
    expect(shouldDismiss({ offset: { x: 0, y: dismissDistance + 1 }, velocity: { x: 0, y: 0 } })).toBe(true)
    expect(shouldDismiss({ offset: { x: 0, y: 20 }, velocity: { x: 0, y: 900 } })).toBe(true)
    expect(shouldDismiss({ offset: { x: 0, y: 40 }, velocity: { x: 0, y: 100 } })).toBe(false)
    expect(shouldDismiss({ offset: { x: 0, y: -300 }, velocity: { x: 0, y: -900 } })).toBe(false)
  })

  it("rises from below, or only fades in under reduced motion", () => {
    MotionGlobalConfig.skipAnimations = false
    const { unmount } = render(
      <Sheet open onClose={vi.fn()} title="Рецепт" closeLabel="Закрити">
        <p>Борщ</p>
      </Sheet>
    )
    expect(screen.getByRole("dialog").style.transform).toContain("translateY(100%)")
    unmount()

    prefersReducedMotion(true)
    render(
      <Sheet open onClose={vi.fn()} title="Рецепт" closeLabel="Закрити">
        <p>Борщ</p>
      </Sheet>
    )
    const dialog = screen.getByRole("dialog")
    expect(dialog.style.transform).not.toContain("translateY")
    expect(Number(dialog.style.opacity)).toBeLessThan(0.1)
  })
})

describe("reduced motion", () => {
  it("swaps every spring for a short fade, following the system setting", () => {
    const { result: normal } = renderHook(() => useSpring("sheet"))
    expect(normal.current).toEqual({ reduced: false, transition: springs.sheet })
    prefersReducedMotion(true)
    const { result: reduced } = renderHook(() => useSpring("sheet"))
    expect(reduced.current).toEqual({ reduced: true, transition: reducedTransition })
  })
})

describe("Toast", () => {
  it("announces politely, runs its action once and then leaves", async () => {
    const onAction = vi.fn()
    const onDismiss = vi.fn()
    render(
      <Toast
        open
        id={1}
        message="Зміни застосовано"
        actionLabel="Скасувати"
        onAction={onAction}
        onDismiss={onDismiss}
      />
    )
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite")
    expect(screen.getByText("Зміни застосовано")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: "Скасувати" }))
    expect(onAction).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledOnce()
    // Dismissing first lets the action open the next toast.
    expect(onDismiss.mock.invocationCallOrder[0] ?? 0).toBeLessThan(onAction.mock.invocationCallOrder[0] ?? 0)
  })

  const room = () => document.documentElement.style.getPropertyValue("--notice-room")
  const cardHeight = (height: number) => vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(height)

  it("takes room for its height, moving as it does, and gives it back as it starts to leave", () => {
    cardHeight(52)
    const { rerender } = render(<Toast open id={1} message="Готово" onDismiss={() => undefined} />)
    expect(room()).toBe("60px")
    expect(document.documentElement.style.getPropertyValue("--notice-motion")).toMatch(/^\d+ms linear\(0, .+\)$/u)

    rerender(<Toast open={false} id={1} message="Готово" onDismiss={() => undefined} />)
    // The card is still on its way out, and what made room for it moves with it.
    expect(screen.getByText("Готово")).toBeDefined()
    expect(room()).toBe("")
  })

  it("keeps the room for the notice that replaces another", () => {
    const height = cardHeight(52)
    const { rerender, unmount } = render(<Toast open id={1} message="Готово" onDismiss={() => undefined} />)
    height.mockReturnValue(72)
    rerender(<Toast open id={2} message="Скасовано" onDismiss={() => undefined} />)
    expect(room()).toBe("80px")
    unmount()
    expect(room()).toBe("")
  })

  it("keeps a scroll that was at its end there, and leaves any other alone", () => {
    cardHeight(52)
    // A box that grows by the room taken, as a page with that much more padding does.
    const scrolled = (top: number) => {
      const box = document.createElement("div")
      box.style.overflowY = "auto"
      box.innerHTML = "<div data-holds-end></div>"
      Object.defineProperty(box, "clientHeight", { get: () => 400 })
      Object.defineProperty(box, "scrollHeight", { get: () => 1000 + Number.parseFloat(room() || "0") })
      box.scrollTop = top
      document.body.append(box)
      return box
    }
    const atEnd = scrolled(600)
    const reading = scrolled(100)

    render(<Toast open id={1} message="Готово" onDismiss={() => undefined} />)

    expect(atEnd.scrollTop).toBe(1060)
    expect(reading.scrollTop).toBe(100)
    atEnd.remove()
    reading.remove()
  })

  it("lets go of a box once its conversation has left it, as for another screen", async () => {
    cardHeight(52)
    // The document stays the scroller from screen to screen. This conversation is too short to scroll.
    const box = document.createElement("div")
    box.style.overflowY = "auto"
    box.innerHTML = "<div data-holds-end></div>"
    let height = 400
    Object.defineProperty(box, "clientHeight", { get: () => 400 })
    Object.defineProperty(box, "scrollHeight", { get: () => height })
    // As a browser does, which happy-dom does not: no scrolling past the end.
    let top = 0
    Object.defineProperty(box, "scrollTop", {
      get: () => top,
      set: (to: number) => {
        top = Math.min(to, height - 400)
      }
    })
    document.body.append(box)

    render(<Toast open id={1} message="Готово" onDismiss={() => undefined} />)
    // The next screen is longer, and opens at its top.
    box.replaceChildren()
    height = 1400
    box.scrollTop = 0
    await act(
      () =>
        new Promise((done) => {
          window.setTimeout(done, 80)
        })
    )

    expect(box.scrollTop).toBe(0)
    box.remove()
  })

  it("dismisses itself after its duration", () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    render(<Toast open id={1} message="Готово" duration={3000} onDismiss={onDismiss} />)
    act(() => {
      vi.advanceTimersByTime(2999)
    })
    expect(onDismiss).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  const advance = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  }

  it("keeps its timer when the parent passes a new onDismiss on each render, and calls the latest", () => {
    vi.useFakeTimers()
    const first = vi.fn()
    const latest = vi.fn()
    const { rerender } = render(<Toast open id={1} message="Готово" duration={3000} onDismiss={first} />)
    for (let i = 0; i < 4; i++) {
      advance(500)
      rerender(<Toast open id={1} message="Готово" duration={3000} onDismiss={() => undefined} />)
    }
    rerender(<Toast open id={1} message="Готово" duration={3000} onDismiss={latest} />)
    advance(999)
    expect(latest).not.toHaveBeenCalled()
    advance(1)
    expect(latest).toHaveBeenCalledOnce()
    expect(first).not.toHaveBeenCalled()
  })

  it("restarts for a new notice with the same message", () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    const { rerender } = render(<Toast open id={1} message="Додано в кошик" duration={3000} onDismiss={onDismiss} />)
    advance(2000)
    rerender(<Toast open id={2} message="Додано в кошик" duration={3000} onDismiss={onDismiss} />)
    advance(2999)
    expect(onDismiss).not.toHaveBeenCalled()
    advance(1)
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it("pauses while hovered or holding focus, then finishes the time that was left", () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    render(
      <Toast
        open
        id={1}
        message="Додано в кошик"
        actionLabel="Скасувати"
        onAction={vi.fn()}
        duration={3000}
        onDismiss={onDismiss}
      />
    )
    const undo = screen.getByRole("button", { name: "Скасувати" })
    const card = undo.parentElement
    if (card === null) throw new Error("the toast has no card")

    advance(1000)
    fireEvent.pointerEnter(card)
    advance(60_000)
    expect(onDismiss).not.toHaveBeenCalled()
    fireEvent.pointerLeave(card)

    advance(1000)
    act(() => {
      undo.focus()
    })
    advance(60_000)
    expect(onDismiss).not.toHaveBeenCalled()
    act(() => {
      undo.blur()
    })

    advance(999)
    expect(onDismiss).not.toHaveBeenCalled()
    advance(1)
    expect(onDismiss).toHaveBeenCalledOnce()
  })
})

describe("chat messages", () => {
  it("marks a streaming reply busy and shows a caret", () => {
    const { container, rerender } = render(<AssistantMessage text="Можу запропонувати" streaming />)
    const region = container.querySelector("[aria-live]")
    expect(region?.getAttribute("aria-busy")).toBe("true")
    expect(container.querySelector("[data-caret]")).not.toBeNull()
    rerender(<AssistantMessage text="Можу запропонувати гречку." />)
    expect(region?.getAttribute("aria-busy")).toBe("false")
    expect(container.querySelector("[data-caret]")).toBeNull()
  })

  it("opens a recipe from its card", async () => {
    const onOpen = vi.fn()
    render(<RecipeMessageCard title="Борщ" details={["120 хв", "6 порцій"]} icon={Soup} onOpen={onOpen} />)
    await userEvent.click(screen.getByRole("button", { name: /Борщ/ }))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it("lists what changed with translated kinds, and undoes the turn", async () => {
    const Harness = () => {
      const [undone, setUndone] = useState(false)
      return (
        <ChangesAppliedCard
          title="Змінено «Сирники»"
          changes={[
            { kind: "changed", text: "Порції: 4 → 2" },
            { kind: "removed", text: "Цукор" },
            { kind: "added", text: "Ваніль" }
          ]}
          kindLabels={{ added: "Додано", removed: "Вилучено", changed: "Змінено" }}
          undoLabel="Скасувати"
          undoneLabel="Скасовано"
          undone={undone}
          onUndo={() => {
            setUndone(true)
          }}
        />
      )
    }
    render(<Harness />)
    const items = screen.getAllByRole("listitem").map((item) => item.textContent)
    expect(items).toEqual(["Змінено: Порції: 4 → 2", "Вилучено: Цукор", "Додано: Ваніль"])
    await userEvent.click(screen.getByRole("button", { name: "Скасувати" }))
    expect(screen.queryByRole("button", { name: "Скасувати" })).toBeNull()
    expect(screen.getByText("Скасовано")).toBeDefined()
  })
})

describe("ChangesAppliedCard undo", () => {
  const card = (props: { readonly onUndo: () => void; readonly pending?: boolean }) => (
    <ChangesAppliedCard
      title="Змінено «Сирники»"
      changes={[{ kind: "removed", text: "Цукор" }]}
      kindLabels={{ added: "Додано", removed: "Вилучено", changed: "Змінено" }}
      undoLabel="Скасувати"
      undoneLabel="Скасовано"
      {...props}
    />
  )

  it("sends one undo for a double tap, and marks the button busy while it runs", async () => {
    const onUndo = vi.fn()
    const Harness = () => {
      const [pending, setPending] = useState(false)
      return card({
        pending,
        onUndo: () => {
          onUndo()
          setPending(true)
        }
      })
    }
    render(<Harness />)
    const button = screen.getByRole("button", { name: "Скасувати" })
    await userEvent.dblClick(button)
    expect(onUndo).toHaveBeenCalledOnce()
    expect(button.getAttribute("aria-busy")).toBe("true")
    expect(button.getAttribute("aria-disabled")).toBe("true")
  })

  it("ignores a second tap before the parent re-renders, and allows a retry once pending ends", () => {
    const onUndo = vi.fn()
    const { rerender } = render(card({ onUndo }))
    const button = screen.getByRole("button", { name: "Скасувати" })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onUndo).toHaveBeenCalledOnce()

    // The undo ran and failed: pending went true, then false, so the Member may try again.
    rerender(card({ onUndo, pending: true }))
    fireEvent.click(button)
    expect(onUndo).toHaveBeenCalledOnce()
    rerender(card({ onUndo, pending: false }))
    fireEvent.click(button)
    expect(onUndo).toHaveBeenCalledTimes(2)
  })
})

describe("TimerRing", () => {
  const labels = { start: "Запустити", pause: "Пауза", resume: "Продовжити", reset: "Скинути", done: "Час вийшов" }

  // Inside `act`, a tick's render and its effects (where `onDone` rings) are both flushed.
  const passTime = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  }
  const Timer = ({ ms, clock, onDone }: { ms: number; clock: () => number; onDone: () => void }) => {
    const [value, setValue] = useState<TimerState>(() => idle(ms))
    return (
      <TimerRing length="3 хв" value={value} onValueChange={setValue} labels={labels} now={clock} onDone={onDone} />
    )
  }
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

  it("starts, pauses and finishes from its end time", () => {
    vi.useFakeTimers()
    let now = 0
    const clock = () => now
    const onDone = vi.fn()
    render(<Timer ms={180_000} clock={clock} onDone={onDone} />)
    expect(screen.getByRole("button", { name: "Запустити" }).textContent).toBe("3 хв")

    press("Запустити")
    now = 61_000
    passTime(250)
    expect(screen.getByRole("timer").textContent).toBe("1:59")

    press("Пауза")
    now = 500_000
    expect(screen.getByRole("timer").textContent).toBe("1:59")

    press("Продовжити")
    now = 500_000 + 119_000
    passTime(250)
    expect(screen.getAllByText("Час вийшов").length).toBeGreaterThan(0)
    expect(onDone).toHaveBeenCalledOnce()

    press("Скинути")
    expect(screen.getByRole("button", { name: "Запустити" }).textContent).toBe("3 хв")
  })

  it("stops ticking at zero and calls an inline onDone exactly once", () => {
    vi.useFakeTimers()
    let now = 0
    const clock = () => now
    const onDone = vi.fn()
    const setInterval = vi.spyOn(window, "setInterval")
    const clearInterval = vi.spyOn(window, "clearInterval")
    const timer = () => (
      <Timer
        ms={60_000}
        clock={clock}
        onDone={() => {
          onDone()
        }}
      />
    )
    const { rerender } = render(timer())
    press("Запустити")
    now = 60_000
    passTime(250)
    expect(screen.getByRole("button", { name: "Скинути" }).textContent).toBe("Час вийшов")
    expect(onDone).toHaveBeenCalledOnce()

    const started = setInterval.mock.results.map((result): unknown => result.value)
    const cleared = new Set<unknown>(clearInterval.mock.calls.map(([id]) => id))
    expect(started.length).toBeGreaterThan(0)
    expect(started.every((id) => cleared.has(id))).toBe(true)

    // A parent that re-renders with a new arrow neither restarts the clock nor rings again.
    for (let i = 0; i < 3; i++) rerender(timer())
    passTime(600)
    expect(onDone).toHaveBeenCalledOnce()
    expect(setInterval.mock.calls.length).toBe(started.length)
  })
})
