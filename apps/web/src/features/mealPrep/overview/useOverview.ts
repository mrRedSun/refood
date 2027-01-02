import type { MealPrepId, MealPrepView } from "@refood/domain"
import { CookingPot, Refrigerator, type IconGlyph } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useEffect, useMemo, useState } from "react"
import type { MealPrepWritten } from "../../../api/mealPrepApi.ts"
import { useCall } from "../../../api/useCall.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { withApi } from "../../../api/WebApi.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useChefDraft } from "../../chat/useChefDraft.ts"
import { useChangeNotice } from "../../undo/useChangeNotice.ts"
import { dayInSentence } from "../format.ts"
import { shown } from "../model/following.ts"
import { standingOfView } from "../model/overview.ts"
import type { Standing } from "../model/weekBand.ts"
import { cookPrepPath, mealPrepsPath, storePrepPath } from "../paths.ts"
import { usePrepState, usePrepStore } from "../PrepProvider.tsx"

export type OverviewSheet = "none" | "move" | "startOver"

/** The one thing to do next with a MealPrep. */
interface Next {
  readonly label: string
  readonly icon: IconGlyph
  readonly run: () => void
}

/** A MealPrep's page for every size of the screen. */
export const useOverview = (id: MealPrepId) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const navigate = useNavigate()
  const call = useCall()
  const draft = useChefDraft()
  const changed = useChangeNotice()
  const { notify } = useNotices()
  const store = usePrepStore()
  const { following } = usePrepState()
  const { state, reload, replace } = useRemote(useMemo(() => withApi((api) => api.mealPrep(id)), [id]))
  const [sheet, setSheet] = useState<OverviewSheet>("none")
  const [busy, setBusy] = useState(false)

  // What is cooked on this device may be ahead of what the page has read.
  const cooked = following._tag === "Cooking" && following.id === id ? Option.some(shown(following)) : Option.none()
  useEffect(() => {
    store.refresh()
  }, [store])

  const again = () => {
    store.refresh()
    reload()
  }
  const write = (
    effect: Parameters<typeof call<MealPrepWritten, { readonly _tag: string }>>[0],
    then: (written: MealPrepWritten) => void
  ) => {
    setBusy(true)
    void call(effect).then((outcome) => {
      if (outcome._tag === "Interrupted") return
      setBusy(false)
      if (outcome._tag === "Ok") {
        setSheet("none")
        then(outcome.value)
        return
      }
      const overtaken = ["RevisionConflict", "MealPrepArchived", "MealPrepNotFound", "MealPrepInvalid"]
      if (overtaken.includes(outcome.error._tag)) {
        setSheet("none")
        again()
        notify(words.changedElsewhere)
      } else notify(words.writeFailed)
    })
  }

  const params = { mealPrepId: id }
  const toStore = () => {
    void navigate({ to: storePrepPath, params })
  }
  const toCook = () => {
    void navigate({ to: cookPrepPath, params })
  }
  const resume = () => {
    write(
      withApi((api) => api.resumeMealPrep(id)),
      ({ view }) => {
        replace(view)
        if (Option.isNone(view.nextStep)) toStore()
        else toCook()
      }
    )
  }
  const startOver = () => {
    write(
      withApi((api) => api.startMealPrepOver(id)),
      ({ checkpointId, view }) => {
        // The clocks of the earlier cooking stop on this device too.
        store.leave()
        replace(view)
        changed(words.startedOver, checkpointId, again)
      }
    )
  }

  const nextOf = (view: MealPrepView, standing: Standing): Next => {
    switch (standing._tag) {
      case "Planned":
        return { label: words.start, icon: CookingPot, run: toCook }
      case "Underway":
        return { label: words.resume(standing.step), icon: CookingPot, run: toCook }
      case "Cooked":
        return { label: words.putAway, icon: Refrigerator, run: toStore }
      case "Ended":
        if (standing.left.length === 0) {
          return {
            label: words.cookAgain,
            icon: CookingPot,
            run: () => {
              draft(words.againDraft(view.mealPrep.content.title))
            }
          }
        }
        return Option.match(view.nextStep, {
          onNone: () => ({ label: words.putAway, icon: Refrigerator, run: resume }),
          onSome: (step) => ({ label: words.resume(step + 1), icon: CookingPot, run: resume })
        })
    }
  }

  return {
    state: Option.match(cooked, { onNone: () => state, onSome: (value) => ({ _tag: "Ready", value }) as const }),
    reload,
    sheet,
    setSheet,
    busy,
    toList: () => {
      void navigate({ to: mealPrepsPath })
    },
    toPlan: () => {
      void navigate({ to: "/plan" })
    },
    toStore,
    standingOf: standingOfView,
    nextOf,
    startOver,
    /** One being cooked asks first, because its place would be lost. */
    askStartOver: (standing: Standing) => {
      if (standing._tag === "Ended") startOver()
      else setSheet("startOver")
    },
    move: (view: MealPrepView, cookOn: MealPrepView["mealPrep"]["cookOn"]) => {
      write(
        withApi((api) => api.moveMealPrep(id, view.mealPrep.version, cookOn)),
        (written) => {
          replace(written.view)
          store.refresh()
          changed(words.moved(dayInSentence(locale, cookOn)), written.checkpointId, again)
        }
      )
    },
    change: ({ mealPrep }: MealPrepView) => {
      draft(words.changeDraft(mealPrep.content.title, dayInSentence(locale, mealPrep.cookOn)))
    }
  }
}

export type Overview = ReturnType<typeof useOverview>
