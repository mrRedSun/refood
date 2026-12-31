import { Button, ChefHat, ChevronLeft, ChevronRight, IconButton, Info, Sheet, ShoppingBasket, X } from "@refood/ui"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import {
  ChefSheet,
  CurrentStep,
  HelpSheet,
  CookingIngredients,
  OtherTimers,
  ServingsControl,
  WakeLine
} from "./cookingParts.tsx"
import { Option } from "effect"
import { stepTarget } from "../../recipes/model/linking.ts"
import { useLinking } from "../../recipes/parts/useLinking.ts"
import type { CookingControls } from "./useCooking.ts"

export const CookingPhone = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { scaled, session, current, last, others, go, setSheet, sheet } = cooking
  // The ingredients of the step on screen are lit until another one is chosen.
  const linking = useLinking(Option.some(stepTarget(session.step)))
  return (
    <div className="mx-auto flex h-dvh max-w-lg flex-col bg-bg pt-[env(safe-area-inset-top)]">
      <header className="flex items-center gap-1 px-2 py-1">
        <IconButton icon={X} label={words.exit} onClick={cooking.onExit} />
        <h1 className="flex-1 truncate text-center text-headline text-text">{scaled.title}</h1>
        <IconButton
          icon={Info}
          label={words.help}
          onClick={() => {
            setSheet("help")
          }}
        />
      </header>
      <WakeLine cooking={cooking} className="px-4 pb-2 text-center" />
      <p className="sr-only" role="status" aria-live="assertive">
        {cooking.announcement}
      </p>

      <div className="flex justify-center pb-2">
        <ServingsControl cooking={cooking} />
      </div>

      {others.length === 0 ? null : (
        <div className="px-4 pb-2">
          <OtherTimers cooking={cooking} />
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-4">
        {current === undefined ? (
          <EmptyState icon={ChefHat} title={words.noSteps} hint="" />
        ) : (
          <CurrentStep cooking={cooking} linking={linking} step={current} />
        )}
      </main>

      <footer className="flex flex-col gap-2 border-t border-border px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="ghost"
            icon={ShoppingBasket}
            onClick={() => {
              setSheet("ingredients")
            }}
          >
            {words.ingredients}
          </Button>
          <Button
            variant="ghost"
            icon={ChefHat}
            onClick={() => {
              setSheet("chef")
            }}
          >
            {words.askChef}
          </Button>
        </div>
        <div className="flex gap-2">
          <IconButton
            icon={ChevronLeft}
            label={words.previous}
            variant="filled"
            className="size-13"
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
              if (last) cooking.onExit()
              else go(session.step + 1)
            }}
          >
            {last ? words.finish : words.next}
          </Button>
        </div>
      </footer>

      <Sheet
        open={sheet === "ingredients"}
        onClose={() => {
          setSheet("none")
        }}
        title={words.ingredients}
        closeLabel={t.close}
      >
        <CookingIngredients cooking={cooking} linking={linking} />
      </Sheet>
      <HelpSheet cooking={cooking} text={words.helpText} />
      <ChefSheet cooking={cooking} />
    </div>
  )
}
