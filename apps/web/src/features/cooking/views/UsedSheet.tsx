import type { PantryItemId } from "@refood/domain"
import { Button, Sheet } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../../../api/remote.ts"
import { useRun } from "../../../api/Run.tsx"
import { withApi } from "../../../api/WebApi.ts"
import { useLayout } from "../../../app/layout.tsx"
import { confirmable, edited, reviewed, type ReviewEdits } from "../../../components/review.ts"
import { ReviewList } from "../../../components/ReviewList.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { useChangeNotice } from "../../undo/useChangeNotice.ts"
import { usedChanges, usedRows } from "../model/used.ts"
import type { CookingControls } from "./useCooking.ts"

type Taking =
  { readonly _tag: "Idle" } | { readonly _tag: "Working" } | { readonly _tag: "Refused"; readonly changed: boolean }

const Offer = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cooking
  const run = useRun()
  const changed = useChangeNotice()
  const { used, reload } = cooking.pantry
  const [edits, setEdits] = useState<ReviewEdits<PantryItemId>>(new Map())
  const [taking, setTaking] = useState<Taking>({ _tag: "Idle" })
  const number = new Intl.NumberFormat(locale, { useGrouping: false })
  const entries = reviewed(
    usedRows(used, {
      written: (quantity, unit) => `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`,
      typed: (quantity) => number.format(quantity),
      maybeFor: words.maybeFor,
      hasAtHome: words.hasAtHome,
      allAtHome: words.allAtHome
    }),
    edits
  )
  const chosen = confirmable(entries)
  const desktop = useLayout() === "desktop"

  const take = async (confirmed: Parameters<typeof usedChanges>[1]) => {
    setTaking({ _tag: "Working" })
    const outcome = outcomeOf(await run(withApi((api) => api.changePantry(usedChanges(used, confirmed)))))
    if (outcome._tag === "Ok") {
      // The notice outlives this screen, so its Undo is there on the one that follows.
      changed(words.takenOut, outcome.value.checkpointId, () => undefined)
      cooking.onExit()
      return
    }
    const stale =
      outcome._tag === "Err" &&
      (outcome.error._tag === "RevisionConflict" || outcome.error._tag === "PantryItemNotFound")
    setTaking({ _tag: "Refused", changed: stale })
    if (stale) reload()
  }

  const takeOut = (
    <Button
      size="lg"
      fullWidth={!desktop}
      disabled={taking._tag === "Working" || Option.isNone(chosen)}
      aria-busy={taking._tag === "Working"}
      onClick={() => {
        Option.map(chosen, take)
      }}
    >
      {words.takeOut}
    </Button>
  )
  const skip = (
    <Button variant="ghost" size="lg" fullWidth={!desktop} onClick={cooking.onExit}>
      {words.skip}
    </Button>
  )

  return (
    <div className="flex flex-col gap-3">
      <p className="text-callout text-text-muted">{words.usedHint}</p>
      <ReviewList
        entries={entries}
        onEdit={(id, edit) => {
          setEdits((current) => edited(current, id, edit))
        }}
      />
      {taking._tag === "Refused" ? (
        <p role="alert" className="text-callout text-danger">
          {taking.changed ? words.pantryChanged : words.takeFailed}
        </p>
      ) : null}
      {desktop ? (
        <div className="flex justify-end gap-2">
          {skip}
          {takeOut}
        </div>
      ) : (
        <>
          {takeOut}
          {skip}
        </>
      )}
    </div>
  )
}

/** After the last step: what was cooked with, offered to come out of the Pantry. Never by itself. */
export const UsedSheet = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  return (
    <Sheet
      open={cooking.sheet === "used"}
      onClose={() => {
        cooking.setSheet("none")
      }}
      title={t.kitchen.cooking.usedTitle}
      closeLabel={t.close}
    >
      <Offer cooking={cooking} />
    </Sheet>
  )
}
