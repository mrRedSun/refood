// @vitest-environment happy-dom
import { act, render, renderHook, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { MotionGlobalConfig } from "motion/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import {
  AssistantMessage,
  ChangesAppliedCard,
  RecipeMessageCard,
  Sheet,
  Soup,
  StepTimer,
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
    await userEvent.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    expect(document.activeElement).toBe(opener)
  })

  it("closes from the scrim", async () => {
    render(<SheetHarness />)
    await userEvent.click(screen.getByRole("button", { name: "Список покупок" }))
    await userEvent.click(screen.getByTestId("sheet-scrim"))
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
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
    render(<Toast open message="Зміни застосовано" actionLabel="Скасувати" onAction={onAction} onDismiss={onDismiss} />)
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite")
    expect(screen.getByText("Зміни застосовано")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: "Скасувати" }))
    expect(onAction).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledOnce()
    // Dismissing first lets the action open the next toast.
    expect(onDismiss.mock.invocationCallOrder[0] ?? 0).toBeLessThan(onAction.mock.invocationCallOrder[0] ?? 0)
  })

  it("dismisses itself after its duration", () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    render(<Toast open message="Готово" duration={3000} onDismiss={onDismiss} />)
    act(() => {
      vi.advanceTimersByTime(2999)
    })
    expect(onDismiss).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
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

describe("StepTimer", () => {
  const labels = { start: "Запустити", pause: "Пауза", resume: "Продовжити", reset: "Скинути", done: "Час вийшов" }

  it("starts, pauses and finishes from its end time", async () => {
    let now = 0
    const clock = () => now
    const onDone = vi.fn()
    render(<StepTimer durationMs={180_000} labels={labels} now={clock} onDone={onDone} />)
    expect(screen.getByRole("timer").textContent).toBe("3:00")

    await userEvent.click(screen.getByRole("button", { name: "Запустити" }))
    now = 61_000
    await waitFor(() => {
      expect(screen.getByRole("timer").textContent).toBe("1:59")
    })

    await userEvent.click(screen.getByRole("button", { name: "Пауза" }))
    now = 500_000
    expect(screen.getByRole("timer").textContent).toBe("1:59")

    await userEvent.click(screen.getByRole("button", { name: "Продовжити" }))
    now = 500_000 + 119_000
    await waitFor(() => {
      expect(screen.getAllByText("Час вийшов").length).toBeGreaterThan(0)
    })
    expect(screen.getByRole("timer").textContent).toBe("0:00")
    expect(onDone).toHaveBeenCalledOnce()

    await userEvent.click(screen.getByRole("button", { name: "Скинути" }))
    expect(screen.getByRole("timer").textContent).toBe("3:00")
  })
})
