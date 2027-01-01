// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import {
  Avatar,
  Button,
  CheckRow,
  Chip,
  Composer,
  IconButton,
  Plus,
  SegmentedControl,
  Skeleton,
  TabBar,
  TextField,
  Toggle,
  User,
  BookOpen,
  initialOf
} from "../src/index.ts"
import { onTouchDevice, setupComponentTests } from "./setup.ts"

setupComponentTests()

describe("Button and IconButton", () => {
  it("names an icon-only control by its label", async () => {
    const onClick = vi.fn()
    render(<IconButton icon={Plus} label="Додати рецепт" onClick={onClick} />)
    const button = screen.getByRole("button", { name: "Додати рецепт" })
    expect(button.className).toContain("size-11")
    button.focus()
    await userEvent.keyboard("{Enter}")
    expect(onClick).toHaveBeenCalledOnce()
  })

  it("is a plain button that does not submit forms by default", () => {
    render(<Button>Почати готувати</Button>)
    expect(screen.getByRole("button", { name: "Почати готувати" }).getAttribute("type")).toBe("button")
  })
})

const ControlledComposer = ({ onSend, streaming = false }: { onSend: (text: string) => void; streaming?: boolean }) => {
  const [value, setValue] = useState("")
  return (
    <Composer
      value={value}
      onValueChange={setValue}
      onSend={(text) => {
        onSend(text)
        setValue("")
      }}
      label="Повідомлення"
      placeholder="Запитайте"
      sendLabel="Надіслати"
      stopLabel="Зупинити"
      onStop={() => undefined}
      streaming={streaming}
    />
  )
}

describe("Composer", () => {
  it("sends trimmed text on Enter and keeps Shift+Enter for a new line", async () => {
    const onSend = vi.fn()
    render(<ControlledComposer onSend={onSend} />)
    const field = screen.getByRole("textbox", { name: "Повідомлення" })
    expect(screen.getByRole("button", { name: "Надіслати" })).toHaveProperty("disabled", true)
    await userEvent.type(field, "  Сирники на двох")
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}")
    expect(onSend).not.toHaveBeenCalled()
    await userEvent.type(field, "без цукру{Enter}")
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Сирники на двох\nбез цукру")
    expect(field).toHaveProperty("value", "")
  })

  it("starts a new line on Enter on a touch device, and sends with the button", async () => {
    onTouchDevice()
    const onSend = vi.fn()
    render(<ControlledComposer onSend={onSend} />)
    await userEvent.type(screen.getByRole("textbox", { name: "Повідомлення" }), "Борщ{Enter}на двох")
    expect(onSend).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Надіслати" }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Борщ\nна двох")
  })

  it("leaves the Enter that confirms an input method's composition alone", async () => {
    const onSend = vi.fn()
    render(<ControlledComposer onSend={onSend} />)
    const field = screen.getByRole("textbox", { name: "Повідомлення" })
    await userEvent.type(field, "すし")
    fireEvent.keyDown(field, { key: "Enter", isComposing: true })
    expect(onSend).not.toHaveBeenCalled()
  })

  it("swaps send for stop while the agent streams", () => {
    render(<ControlledComposer onSend={vi.fn()} streaming />)
    expect(screen.getByRole("button", { name: "Зупинити" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Надіслати" })).toBeNull()
  })
})

describe("TextField", () => {
  it("ties its label, hint and error to the input", () => {
    render(<TextField label="Назва" value="" onValueChange={vi.fn()} hint="Як у бабусі" error="Потрібна назва" />)
    const input = screen.getByRole("textbox", { name: "Назва" })
    expect(input.getAttribute("aria-invalid")).toBe("true")
    const described = (input.getAttribute("aria-describedby") ?? "").split(" ")
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual(["Як у бабусі", "Потрібна назва"])
  })
})

describe("Chip, Toggle and SegmentedControl", () => {
  it("reports a chip's state", async () => {
    const onToggle = vi.fn()
    render(<Chip label="До 30 хв" selected={false} onToggle={onToggle} />)
    const chip = screen.getByRole("button", { name: "До 30 хв" })
    expect(chip.getAttribute("aria-pressed")).toBe("false")
    await userEvent.click(chip)
    expect(onToggle).toHaveBeenCalledWith(true)
  })

  it("flips a switch from the keyboard", async () => {
    const Harness = () => {
      const [on, setOn] = useState(false)
      return <Toggle label="Сповіщення" checked={on} onChange={setOn} />
    }
    render(<Harness />)
    const toggle = screen.getByRole("switch", { name: "Сповіщення" })
    toggle.focus()
    await userEvent.keyboard(" ")
    expect(toggle.getAttribute("aria-checked")).toBe("true")
  })

  it("moves the choice with arrow keys, with one tab stop", async () => {
    const Harness = () => {
      const [value, setValue] = useState<"light" | "dark" | "pink">("light")
      return (
        <SegmentedControl
          label="Тема"
          value={value}
          onChange={setValue}
          options={[
            { value: "light", label: "Світла" },
            { value: "dark", label: "Темна" },
            { value: "pink", label: "Рожева" }
          ]}
        />
      )
    }
    render(<Harness />)
    const light = screen.getByRole("radio", { name: "Світла" })
    expect(screen.getAllByRole("radio").map((radio) => radio.tabIndex)).toEqual([0, -1, -1])
    light.focus()
    await userEvent.keyboard("{ArrowLeft}")
    const pink = screen.getByRole("radio", { name: "Рожева" })
    expect(pink.getAttribute("aria-checked")).toBe("true")
    expect(document.activeElement).toBe(pink)
    await userEvent.keyboard("{ArrowRight}")
    expect(screen.getByRole("radio", { name: "Світла" }).getAttribute("aria-checked")).toBe("true")
  })
})

describe("TabBar", () => {
  it("marks the current destination and reports a choice", async () => {
    const onSelect = vi.fn()
    render(
      <TabBar
        label="Основні розділи"
        active="recipes"
        onSelect={onSelect}
        items={[
          { id: "recipes", label: "Рецепти", icon: BookOpen },
          { id: "profile", label: "Профіль", icon: User }
        ]}
      />
    )
    expect(screen.getByRole("navigation", { name: "Основні розділи" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Рецепти" }).getAttribute("aria-current")).toBe("page")
    expect(screen.getByRole("button", { name: "Профіль" }).getAttribute("aria-current")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Профіль" }))
    expect(onSelect).toHaveBeenCalledWith("profile")
  })
})

describe("CheckRow", () => {
  it("is a real checkbox, ticked with Space", async () => {
    const onChange = vi.fn()
    render(<CheckRow title="Буряк" description="4 шт." checked={false} onChange={onChange} />)
    const box = screen.getByRole("checkbox", { name: /Буряк/ })
    box.focus()
    await userEvent.keyboard(" ")
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe("Avatar and Skeleton", () => {
  it("shows a whole first grapheme and names the Member", () => {
    expect(initialOf("  їжак")).toBe("Ї")
    expect(initialOf("")).toBe("")
    render(<Avatar name="Оксана Коваленко" />)
    expect(screen.getByText("О")).toBeDefined()
    expect(screen.getByText("Оксана Коваленко").className).toContain("sr-only")
  })

  it("hides a skeleton from assistive technology and stops it under reduced motion", () => {
    const { container } = render(<Skeleton className="h-4 w-20" />)
    const element = container.querySelector("[data-skeleton]")
    expect(element?.getAttribute("aria-hidden")).toBe("true")
    expect(element?.className).toContain("motion-reduce:animate-none")
  })
})
