import type {
  ChefFailure,
  Estimate,
  FoodSource,
  Heat,
  ImportAsk,
  ImportFailure,
  ImportStage,
  PositiveQuantity,
  ServiceCause,
  RecipeDetail
} from "@refood/domain"

/** Strings of the Recipes tab and Guided Cooking Mode. `Dictionary` holds them under `kitchen`. */
export interface KitchenStrings {
  readonly units: {
    readonly g: string
    readonly kg: string
    readonly ml: string
    readonly l: string
    readonly tsp: string
    readonly tbsp: string
    readonly cup: (count: number) => string
    readonly glass: (count: number) => string
    readonly piece: (count: number) => string
  }
  readonly failures: {
    readonly unreachable: string
    readonly importGone: string
    readonly importsBusy: string
    readonly importMovedOn: string
    readonly gone: string
    readonly signedOut: string
    readonly householdRequired: string
    readonly conflict: string
    readonly reload: string
    readonly photoUnsupported: string
    readonly photoTooLarge: string
    readonly photoUnavailable: string
    readonly photoBlocked: string
    /** Why the photo service could not be used. */
    readonly photoOutage: (outage: ServiceCause) => string
  }
  readonly library: {
    readonly searchLabel: string
    readonly filtersLabel: string
    readonly filterProtein: string
    readonly filterLight: string
    readonly filterQuick: string
    readonly filterPhoto: string
    readonly add: string
    readonly trash: string
    readonly trashTitle: string
    readonly trashEmptyTitle: string
    readonly trashEmptyHint: string
    readonly restore: string
    readonly restoreNamed: (title: string) => string
    readonly restored: string
    readonly noMatchTitle: string
    readonly noMatchHint: string
    readonly clearFilters: string
    readonly failedTitle: string
    readonly emptyAction: string
    readonly resumeImport: string
  }
  readonly facts: {
    readonly perPerson: string
    readonly kcal: string
    readonly protein: string
    readonly fat: string
    readonly carbs: string
    readonly grams: (value: PositiveQuantity | number) => string
    readonly timed: (minutes: number) => string
    readonly counted: (counted: number, total: number) => string
    readonly uncounted: (names: string) => string
    /** Beside a total that is a lower bound. */
    readonly notCounted: (count: number) => string
    readonly kcalPerPerson: string
    /** What the figures count, under a Recipe's serving. */
    readonly asListed: string
    readonly approximateHint: string
    readonly servings: (count: number) => string
  }
  readonly recipe: {
    readonly back: string
    readonly edit: string
    readonly delete: string
    readonly deleted: string
    readonly undo: string
    readonly history: string
    readonly photo: string
    readonly cook: string
    readonly ingredients: string
    readonly method: string
    readonly servings: string
    readonly fewer: string
    readonly more: string
    readonly toTaste: string
    readonly translated: string
    readonly translating: string
    readonly translationFailed: string
    /** `minutes` is how long to wait, at least one. */
    readonly translationLimited: (minutes: number) => string
    readonly showOriginal: string
    readonly language: string
    readonly photoBy: (author: string) => string
    readonly photoSource: string
  }
  /** Recipe cards, and the ingredient and method parts every screen shares. */
  readonly cards: {
    readonly total: (duration: string) => string
    readonly amount: string
    readonly weight: string
    readonly preparation: string
    readonly substitutes: string
    readonly source: string
    readonly nutritionPerPerson: string
    readonly nutritionPer100g: string
    /** `kcal` may carry its mark of approximation. */
    readonly nutritionLine: (kcal: string, protein: string, fat: string, carbs: string) => string
    /** Why an ingredient's figures are approximate; `food` is the food they are counted as. */
    readonly estimate: Readonly<Record<Estimate, (food: string) => string>>
    readonly uncountedLine: Readonly<Record<"noFood" | "noWeight" | "noAmount", string>>
    readonly figuresFrom: Readonly<Record<FoodSource["_tag"], string>>
    /** A Member gives the Household's own figures for a food, from an ingredient's detail. */
    readonly correct: {
      readonly open: string
      readonly title: (food: string) => string
      readonly kcal: string
      readonly protein: string
      readonly fat: string
      readonly carbs: string
      readonly perPiece: string
      readonly perMl: string
      readonly hint: string
      readonly save: string
      readonly reset: string
      readonly saved: string
      readonly wasReset: string
      readonly failed: string
      readonly refused: Readonly<Record<"impossible" | "energyMismatch", string>>
    }
    readonly optional: string
    readonly stepNumber: (position: number) => string
    /** After a duration, as in "25 min hands-on". */
    readonly handsOnLabel: string
    readonly timeByStep: string
    readonly working: string
    readonly waiting: string
    /** A step on the line of time: its number, its title and how long it takes. */
    readonly timePart: (position: number, title: string, duration: string) => string
    /** A step named inside a sentence: "step 2". */
    readonly stepRef: (position: number) => string
    readonly amountAtStep: (position: number, amount: string) => string
    readonly save: string
    readonly savedShort: string
    readonly open: (title: string) => string
    readonly more: string
    readonly gone: string
    readonly doneWhen: string
    readonly why: string
    readonly amountsInText: (servings: string) => string
    readonly addToPlan: string
    readonly planTitle: (title: string) => string
    readonly week: string
    readonly thisWeek: string
    readonly nextWeek: string
    readonly day: string
    readonly add: string
    readonly added: (title: string, day: string) => string
    readonly addFailed: string
  }
  readonly confidence: {
    readonly fromText: string
    readonly fromCaption: string
    readonly fromTranscript: string
    readonly fromComment: string
    readonly fromFrame: string
    readonly fromPhoto: string
    readonly estimated: string
    readonly quoted: (quote: string) => string
    readonly basis: (basis: string) => string
  }
  readonly editor: {
    readonly createTitle: string
    readonly editTitle: string
    readonly title: string
    readonly language: string
    readonly servings: string
    readonly ingredients: string
    readonly ingredientName: (position: number) => string
    readonly amount: (position: number) => string
    readonly unit: (position: number) => string
    readonly noUnit: string
    readonly addIngredient: string
    readonly removeIngredient: (position: number) => string
    readonly steps: string
    readonly step: (position: number) => string
    readonly timer: (position: number) => string
    readonly why: (position: number) => string
    readonly addStep: string
    readonly removeStep: (position: number) => string
    readonly save: string
    readonly errorTitle: string
    readonly errorServings: string
    readonly errorName: (position: number) => string
    readonly errorAmount: (position: number) => string
    readonly errorStep: (position: number) => string
    readonly errorTimer: (position: number) => string
    readonly errorWhy: (position: number) => string
    readonly errorTooManyWhys: (most: number) => string
    readonly discardAndReload: string
  }
  readonly importing: {
    readonly title: string
    readonly modeLabel: string
    readonly modes: Readonly<Record<"manual" | "link" | "video" | "text" | "photo", string>>
    readonly linkLabel: string
    readonly videoLabel: string
    readonly textLabel: string
    readonly photoLabel: string
    /** The drop target on a desktop. */
    readonly drop: string
    readonly start: string
    readonly invalidLink: string
    readonly invalidVideo: string
    readonly emptyText: string
    readonly noPhoto: string
    readonly progress: string
    readonly stages: Readonly<Record<ImportStage["_tag"], string>>
    readonly failures: Readonly<Record<ImportFailure, string>>
    /** Follows the `tooLong` failure: how long a video may be. */
    readonly videoLimit: (length: string) => string
    readonly asks: Readonly<Record<ImportAsk, string>>
    readonly cancel: string
    readonly connectionLost: string
    readonly reconnect: string
    readonly saveServings: string
    /** A finished job whose Recipe the chef saved itself, so there is none to open from here. */
    /** The headline of a finished import that saved no Recipe. */
    readonly finished: string
    readonly notSaved: string
    readonly open: string
    readonly another: string
  }
  readonly photos: {
    readonly title: string
    readonly searching: string
    readonly searchLabel: string
    readonly search: string
    readonly none: string
    readonly previewsFailed: string
    readonly englishOnly: (source: string) => string
    /** The link to Pixabay shown with its photos. */
    readonly fromPixabay: string
    readonly choose: (title: string) => string
    readonly linkLabel: string
    readonly useLink: string
    readonly upload: string
    readonly invalidLink: string
    readonly saved: string
  }
  readonly history: {
    readonly title: string
    readonly revision: (number: number) => string
    readonly current: string
    readonly compare: (number: number) => string
    readonly compareShort: string
    readonly comparing: (from: number, to: number) => string
    readonly restore: (number: number) => string
    readonly restored: (number: number) => string
    readonly noChanges: string
    readonly purged: string
    readonly photo: string
    readonly photoChanged: string
    readonly noPhoto: string
    readonly added: string
    readonly removed: string
    readonly titleLine: (title: string) => string
    readonly servingsLine: (servings: number) => string
    readonly stepLine: (position: number, text: string) => string
    readonly timerLine: (clock: string) => string
    readonly optional: string
    readonly substitutes: (list: string) => string
    readonly asWritten: (words: string) => string
    readonly uses: (list: string) => string
    readonly doneWhen: (sign: string) => string
    readonly why: (reason: string) => string
    readonly hob: Readonly<Record<Extract<Heat, { readonly _tag: "Hob" }>["level"], string>>
    readonly oven: (celsius: number) => string
    readonly airFryer: (celsius: number) => string
    readonly details: Readonly<Record<RecipeDetail, string>>
    readonly undo: string
    readonly undone: string
    readonly changed: string
    readonly date: (date: Date) => string
  }
  readonly cooking: {
    /** Leaves the screen while the cooking goes on. */
    readonly fold: string
    readonly end: string
    /** What the button says where room is short; `end` is still its name. */
    readonly endShort: string
    readonly endTitle: string
    readonly endText: string
    readonly endKeep: string
    readonly back: string
    /** Another Recipe is still being cooked. */
    readonly busyTitle: (title: string) => string
    readonly busyHint: (step: number, total: number) => string
    readonly busyBack: string
    readonly busyEnd: string
    readonly resume: string
    readonly startOver: string
    /** What a press on the pill does. */
    readonly liveOpen: string
    readonly liveEnded: (step: number) => string
    readonly livePaused: string
    /** How many other timers there are. */
    readonly liveMore: (count: number) => string
    readonly stepOf: (step: number, total: number) => string
    readonly previous: string
    readonly next: string
    readonly finish: string
    /** The offer to take what was cooked with out of the Pantry. */
    readonly usedTitle: string
    readonly usedHint: string
    readonly takeOut: string
    readonly skip: string
    readonly takenOut: string
    readonly takeFailed: string
    readonly pantryChanged: string
    readonly maybeFor: (ingredient: string) => string
    readonly hasAtHome: (amount: string) => string
    readonly allAtHome: string
    readonly ingredients: string
    readonly askChef: string
    /** The list of steps beside the current one, on a desktop. */
    readonly steps: string
    readonly keyHint: string
    readonly help: string
    readonly helpTitle: string
    readonly helpText: string
    readonly wakeOn: string
    readonly wakeUnsupported: string
    readonly wakeDenied: string
    readonly timerStart: string
    readonly timerPause: string
    readonly timerResume: string
    readonly timerReset: string
    readonly timerDone: string
    readonly startTimer: (duration: string) => string
    readonly duration: (hours: number, minutes: number, seconds: number) => string
    readonly finished: (step: number, time: Date) => string
    readonly running: (step: number, clock: string) => string
    readonly dismiss: string
    readonly noSteps: string
  }
  readonly chef: {
    readonly title: string
    readonly label: string
    readonly placeholder: string
    readonly send: string
    readonly stop: string
    readonly intro: (step: number) => string
    readonly failures: Readonly<Record<ChefFailure | "lost" | "tooLong", string>>
  }
}
