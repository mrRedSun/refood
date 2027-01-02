import type { LeftOutReason, PrepPlace } from "@refood/domain"

/** The texts of planning, cooking and putting away a MealPrep. */
export interface MealPrepStrings {
  readonly title: string
  /** Plans a new one with the chef. */
  readonly plan: string
  readonly planDraft: (week: string) => string
  /** The days a week holds, as the draft names them. */
  readonly offerTitle: string
  readonly offerLine: (meals: number) => string
  readonly open: string
  readonly planned: (day: string) => string
  readonly dishes: (count: number) => string
  readonly underway: (step: number, total: number) => string
  readonly toStore: string
  readonly upcoming: string
  readonly archive: string
  readonly empty: string
  readonly emptyHint: string
  readonly failed: string
  readonly notFound: string
  readonly notFoundHint: string
  readonly notCooked: (dishes: string) => string
  readonly allMade: string
  readonly back: string
  readonly toPlan: string

  readonly makes: string
  readonly extra: string
  readonly hands: string
  readonly handsOn: (cooking: string, storing: string) => string
  readonly equipment: string
  readonly start: string
  readonly resume: (step: number) => string
  readonly putAway: string
  readonly cookAgain: string
  readonly startOver: string
  readonly startOverTitle: string
  readonly startOverText: string
  readonly startOverKeep: string
  readonly startedOver: string
  readonly move: string
  readonly moveDay: string
  readonly moveSave: string
  readonly moved: (day: string) => string
  readonly changeWithChef: string
  readonly changeDraft: (title: string, day: string) => string
  readonly againDraft: (title: string) => string
  readonly ended: string
  readonly writeFailed: string
  readonly changedElsewhere: string

  readonly planChanged: string
  readonly mealRemoved: (dish: string, day: string) => string
  readonly mealMoved: (dish: string, from: string, to: string) => string
  readonly recipeReplaced: (dish: string, day: string) => string
  readonly recipeChanged: (dish: string) => string
  readonly recipeDeleted: (dish: string) => string
  readonly servingsChanged: (dish: string, day: string, servings: number) => string
  readonly eatersChanged: (dish: string, day: string) => string
  readonly madeBefore: (dish: string, day: string) => string
  readonly missed: (dish: string, day: string) => string
  readonly spoils: (food: string, until: string, meal: string) => string

  readonly stepOf: (step: number, total: number) => string
  readonly left: (time: string) => string
  readonly unsaved: string
  readonly tools: { readonly leave: string; readonly steps: string; readonly chef: string }
  readonly leaveHint: string
  readonly askChef: string
  readonly allSteps: string
  readonly everything: string
  readonly cookingNow: string
  readonly nothingOn: string
  readonly comingUp: string
  readonly inMinutes: (minutes: number) => string
  readonly minutes: (minutes: number) => string
  readonly done: string
  readonly startRun: (name: string, time: string) => string
  readonly startTimer: (time: string) => string
  readonly nextIs: (title: string) => string
  readonly lastStep: string
  readonly backToStep: (step: number) => string
  readonly previous: string
  readonly note: string
  readonly doneWhen: (sign: string) => string
  readonly from: (step: number) => string
  readonly waitsFor: (name: string, time: string) => string
  readonly timeUp: string
  readonly gotIt: string
  readonly more: (minutes: number) => string
  readonly timerMenu: (name: string) => string
  readonly less: (minutes: number) => string
  readonly plus: (minutes: number) => string
  readonly pause: string
  readonly resumeTimer: string
  readonly ready: string
  readonly paused: string
  readonly refused: string

  readonly storeTitle: string
  readonly storeHint: string
  readonly places: Readonly<Record<PrepPlace, string>>
  readonly moveTo: Readonly<Record<PrepPlace, string>>
  readonly eatBy: (day: string) => string
  readonly tooLate: (days: string) => string
  readonly containers: string
  readonly together: string
  readonly apart: string
  readonly cool: string
  readonly finish: string
  readonly finishCount: (done: number, total: number) => string
  readonly finishEarly: string
  readonly finishEarlyText: (dishes: string) => string
  readonly finishKeep: string
  readonly finished: string
  readonly endedEarly: string
  readonly leftOut: Readonly<Record<LeftOutReason, (dish: string) => string>>
  readonly finishFailed: string
  readonly pantryFull: string

  readonly chefIntro: (step: number) => string
  readonly asks: readonly [string, string, string]
  readonly chefGone: string
}
