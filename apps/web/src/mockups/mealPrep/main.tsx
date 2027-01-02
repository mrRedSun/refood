import { type Locale } from "@refood/domain"
import { themeNames, type ThemeName } from "@refood/ui"
import { StrictMode, useState } from "react"
import { createRoot } from "react-dom/client"
import { LayoutProvider } from "../../app/layout.tsx"
import { I18nProvider } from "../../i18n/I18n.tsx"
import { applyTheme } from "../../preferences/Preferences.tsx"
import { CookFocus } from "./CookFocus.tsx"
import { CookTrack } from "./CookTrack.tsx"
import { Finish } from "./Finish.tsx"
import { Overview } from "./Overview.tsx"
import { Pantry } from "./Pantry.tsx"
import { Plan, planStates, type PlanState } from "./Plan.tsx"
import { runs, steps, type RunId } from "./sample.ts"
import { Store } from "./Store.tsx"
import { useCook, type Cook, type CookStart } from "./useCook.ts"
import { screens, type Go, type Screen } from "./view.ts"
import "./mockups.css"

// A page for looking at drawings of meal prep. Only Vite's development server serves it
// (`/meal-prep.html`): the build starts from `index.html`, and nothing in the app links here.

type LayoutName = "a" | "b"

interface View {
  readonly screen: Screen | undefined
  readonly layout: LayoutName
  readonly cook: CookStart
  readonly theme: ThemeName
  readonly locale: Locale
  readonly plan: PlanState
  readonly paused: boolean
  readonly detail: boolean
}

const parse = (search: string): View => {
  const query = new URLSearchParams(search)
  const number = (name: string, fallback: number, most: number): number => {
    const value = Number(query.get(name) ?? fallback)
    return Number.isInteger(value) && value >= 0 && value <= most ? value : fallback
  }
  const rung: RunId | undefined = runs.find(({ id }) => id === query.get("rung"))?.id
  return {
    screen: screens.find((screen) => screen === query.get("screen")),
    layout: query.get("layout") === "b" ? "b" : "a",
    cook: { step: number("step", 5, steps.length - 1), into: number("into", 4, 60), rung },
    theme: themeNames.find((name) => name === query.get("theme")) ?? "light",
    locale: query.get("lang") === "uk" ? "uk" : "en",
    plan: planStates.find((state) => state === query.get("state")) ?? "cooked",
    paused: query.get("state") === "paused",
    detail: query.has("detail")
  }
}

const Cooking = ({ view, cook, pause }: { readonly view: View; readonly cook: Cook; readonly pause: () => void }) =>
  view.layout === "a" ? <CookFocus cook={cook} onPause={pause} /> : <CookTrack cook={cook} onPause={pause} />

const index: readonly (readonly [name: string, query: string])[] = [
  ["Overview", "screen=overview"],
  ["Overview, stopped halfway", "screen=overview&state=paused"],
  ["Cooking, layout A", "screen=cook&layout=a"],
  ["Cooking, layout A, a timer is up", "screen=cook&layout=a&step=7&into=2&rung=chicken"],
  ["Cooking, layout A, first step", "screen=cook&layout=a&step=0&into=0"],
  ["Cooking, layout B", "screen=cook&layout=b"],
  ["Cooking, layout B, a timer is up", "screen=cook&layout=b&step=7&into=2&rung=chicken"],
  ["Storing", "screen=store"],
  ["Plan, before", "screen=plan&state=offer"],
  ["Plan, a MealPrep planned", "screen=plan&state=planned"],
  ["Plan, the day after", "screen=plan&state=cooked"],
  ["Finishing a Prepped meal", "screen=finish"],
  ["Pantry", "screen=pantry"]
]

const Index = () => (
  <main className="flex flex-col gap-4 p-8 text-text">
    <h1 className="text-display">Meal prep mock-ups</h1>
    <p className="max-w-[68ch] text-body text-text-muted">
      Add theme=dark, pink or pink-dark, and lang=uk to any address. Cooking also takes step, into (minutes) and rung.
    </p>
    <ul>
      {index.map(([name, query]) => (
        <li key={query}>
          <a href={`?${query}`} className="flex min-h-11 items-center text-body text-accent underline">
            {name}
          </a>
        </li>
      ))}
    </ul>
  </main>
)

const Mockups = ({ view }: { readonly view: View }) => {
  const [screen, setScreen] = useState(view.screen)
  const go: Go = {
    to: (next) => {
      window.scrollTo(0, 0)
      setScreen(next)
    }
  }
  // Held above the screens, so the timers go on while the cook looks at something else.
  const [paused, setPaused] = useState(view.paused)
  const cook = useCook(view.cook, () => {
    go.to("store")
  })
  switch (screen) {
    case undefined:
      return <Index />
    case "overview":
      return <Overview go={go} paused={paused ? cook.step : undefined} />
    case "cook":
      return (
        <Cooking
          view={view}
          cook={cook}
          pause={() => {
            setPaused(true)
            go.to("overview")
          }}
        />
      )
    case "store":
      return <Store go={go} />
    case "plan":
      return <Plan go={go} state={view.plan} />
    case "finish":
      return <Finish go={go} />
    case "pantry":
      return <Pantry go={go} detail={view.detail} />
  }
}

const root = document.getElementById("root")
const view = parse(window.location.search)
applyTheme(view.theme)
document.documentElement.lang = view.locale
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <I18nProvider locale={view.locale}>
        <LayoutProvider>
          <Mockups view={view} />
        </LayoutProvider>
      </I18nProvider>
    </StrictMode>
  )
}
