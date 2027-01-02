import { MealPrepId } from "@refood/domain"
import { useParams } from "@tanstack/react-router"
import { Option, Schema } from "effect"
import type { ReactNode } from "react"
import { CookScreen } from "../features/mealPrep/cook/CookScreen.tsx"
import { MealPrepsScreen } from "../features/mealPrep/list/MealPrepsScreen.tsx"
import { OverviewScreen } from "../features/mealPrep/overview/OverviewScreen.tsx"
import { StoreScreen } from "../features/mealPrep/store/StoreScreen.tsx"

const decodeId = Schema.decodeUnknownOption(MealPrepId)

/** An id that is not a UUID cannot name a MealPrep, so the list is shown. */
const useMealPrep = (draw: (id: MealPrepId) => ReactNode): ReactNode =>
  Option.match(decodeId(useParams({ strict: false }).mealPrepId), { onNone: () => <MealPrepsScreen />, onSome: draw })

export const MealPrepsTab = () => <MealPrepsScreen />
export const MealPrepTab = () => useMealPrep((id) => <OverviewScreen key={id} id={id} />)
export const CookPrepTab = () => useMealPrep((id) => <CookScreen key={id} id={id} />)
export const StorePrepTab = () => useMealPrep((id) => <StoreScreen key={id} id={id} />)
