import {
  Button,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  IconButton,
  FloatingButton,
  Sheet,
  LiquidPanel,
  ShoppingBasket
} from "@refood/ui"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { TimerSheet } from "../../timers/TimerView.tsx"
import { TimeLine } from "../../recipes/parts/TimeLine.tsx"
import { useChosen } from "../../recipes/parts/useChosen.ts"
import {
  ChefSheet,
  CurrentStep,
  EndSheet,
  HelpSheet,
  CookingIngredients,
  OtherTimers,
  ServingsControl,
  WakeLine
} from "./cookingParts.tsx"
import { Option } from "effect"
import { UsedSheet } from "./UsedSheet.tsx"
import type { CookingControls } from "./useCooking.ts"

export const CookingPhone = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { scaled, session, current, last, others, go, setSheet, sheet } = cooking
  const chosen = useChosen()
  return (
    <div className="canvas notice-motion mx-auto flex h-dvh max-w-lg flex-col pt-[env(safe-area-inset-top)] pb-[var(--notice-room,0px)]">
      <header className="flex items-center gap-2 px-4 pt-3.5">
        <FloatingButton icon={ChevronDown} label={words.fold} onClick={cooking.fold} />
        <Button variant="ghost" aria-label={words.end} onClick={cooking.askToEnd}>
          {words.endShort}
        </Button>
        <span className="flex-1" />
        <FloatingButton
          icon={ShoppingBasket}
          label={words.ingredients}
          onClick={() => {
            setSheet("ingredients")
          }}
        />
        <FloatingButton
          icon={ChefHat}
          label={words.askChef}
          onClick={() => {
            setSheet("chef")
          }}
        />
      </header>
      <p className="sr-only" role="status" aria-live="assertive">
        {cooking.announcement}
      </p>

      <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 pt-5 pb-6">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h1 lang={scaled.locale} className="truncate text-headline text-text">
              {scaled.title}
            </h1>
            <TimeLine
              content={scaled}
              chosen={chosen.chosen}
              current={Option.some(session.step)}
              onStep={go}
              legend={false}
            />
          </div>
          {others.length === 0 ? null : <OtherTimers cooking={cooking} />}
          {current === undefined ? (
            <EmptyState icon={ChefHat} title={words.noSteps} hint="" />
          ) : (
            <CurrentStep cooking={cooking} chosen={chosen} step={current} />
          )}
          <div className="flex items-center gap-1">
            <WakeLine cooking={cooking} className="flex-1" />
            <IconButton
              icon={Info}
              label={words.help}
              onClick={() => {
                setSheet("help")
              }}
            />
          </div>
        </div>
      </main>

      <footer data-hero="dock" className="px-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
        <LiquidPanel as="div" className="shadow-floating" innerClassName="flex items-center gap-1 nest-tall-2">
          <IconButton
            icon={ChevronLeft}
            label={words.previous}
            size="lg"
            disabled={session.step === 0}
            onClick={() => {
              go(session.step - 1)
            }}
          />
          <Button
            size="lg"
            className="flex-1"
            icon={ChevronRight}
            onClick={() => {
              if (last) cooking.finish()
              else go(session.step + 1)
            }}
          >
            {last ? words.finish : words.next}
          </Button>
        </LiquidPanel>
      </footer>

      <Sheet
        open={sheet === "ingredients"}
        onClose={() => {
          setSheet("none")
        }}
        title={words.ingredients}
        closeLabel={t.close}
      >
        <div className="flex justify-end">
          <ServingsControl cooking={cooking} />
        </div>
        <CookingIngredients cooking={cooking} chosen={chosen} />
      </Sheet>
      <TimerSheet view={cooking.timers} />
      <HelpSheet cooking={cooking} text={words.helpText} />
      <ChefSheet cooking={cooking} />
      <UsedSheet cooking={cooking} />
      <EndSheet cooking={cooking} />
    </div>
  )
}
