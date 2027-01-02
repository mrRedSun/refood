import { type IsoDate, todayAt } from "@refood/domain"
import { DateTime } from "effect"
import { useState } from "react"

/** The Household's day, as it was when the screen opened. */
export const useToday = (): IsoDate => useState(() => todayAt(DateTime.nowUnsafe()))[0]
