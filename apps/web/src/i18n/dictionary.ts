import type {
  AgentFailure,
  Meal,
  MealState,
  SilpoReturn,
  Unit,
  McpScope,
  PantryChangeKind,
  PantryPlace,
  StapleLevel,
  PhotoMeaning,
  ClaudeEffort
} from "@refood/domain"
import type { BackgroundName, ChangeKind, ThemeName } from "@refood/ui"
import type { ToolKind } from "../features/chat/tools.ts"
import type { NoteKind } from "../features/whatsNew/notes.ts"
import type { SendProblem, ToolOutcome } from "../features/chat/model/turn.ts"
import type { CartOutcome, UndoFailure } from "../features/undo/undo.ts"
import type { KitchenStrings } from "./kitchen.ts"
import type { MealPrepStrings } from "./mealPrep.ts"
import type { TimerStrings } from "./timer.ts"

/**
 * Every string the web app shows, accessible names and errors included. `en` and `uk` are both typed
 * as a `Dictionary`, so a key missing from either fails the typecheck; `test/dictionary.test.ts`
 * also checks that they hold the same keys and that no string is empty. Sentences are whole keys,
 * with placeholders as function parameters, because word order and endings differ.
 */
export interface Dictionary {
  readonly appName: string
  readonly tabs: {
    readonly chat: string
    readonly recipes: string
    readonly plan: string
    readonly pantry: string
    readonly profile: string
  }
  readonly tabBarLabel: string
  readonly close: string
  readonly tryAgain: string
  readonly offline: string
  /** The pages apps/api renders: the privacy policy and the terms of use. */
  readonly legal: {
    readonly label: string
    readonly privacy: string
    readonly terms: string
  }
  readonly loading: string
  /** A tab that failed to load or to render. */
  readonly routeError: {
    readonly title: string
    readonly hint: string
    readonly reload: string
  }
  readonly signIn: {
    readonly tagline: string
    readonly button: string
    readonly checking: string
    readonly failedTitle: string
    readonly failedHint: string
    /** What the app does, shown beside the sign-in button on a desktop. */
    readonly features: Readonly<Record<"chat" | "recipes" | "plan", { readonly title: string; readonly hint: string }>>
  }
  /** Words only the desktop layouts use. */
  readonly desktop: {
    readonly recentChats: string
    readonly searchChats: string
    readonly showPanel: string
    readonly hidePanel: string
    /** Names the panel about what the chat is discussing. */
    readonly about: string
    readonly panelFailed: string
    readonly openPlan: string
    readonly openRecipe: string
    readonly sendHint: string
    /** Beside the switch that shares the open chat with the Household. */
    readonly shared: string
    readonly planPanel: string
    readonly dragHint: string
    readonly placing: (title: string) => string
    readonly putHere: (title: string, meal: string, day: string) => string
    readonly cancel: string
  }
  readonly chat: {
    readonly title: string
    readonly emptyTitle: string
    readonly emptyHint: string
    readonly starters: readonly string[]
    readonly composerLabel: string
    readonly composerPlaceholder: string
    readonly send: string
    readonly stop: string
    /** Names the menu of things to add to a message. */
    readonly attach: string
    readonly camera: string
    readonly photos: string
    readonly photoAlt: (position: number, of: number) => string
    readonly removePhoto: (position: number) => string
    readonly preparingPhoto: string
    readonly dropPhotos: string
    readonly photoLimit: string
    readonly photoUnopened: Readonly<Record<"unreadable" | "heic" | "tooLarge", string>>
    /** The large view of a message's photos. */
    readonly viewer: Readonly<Record<"title" | "previous" | "next", string>>
    readonly deleteChat: string
    readonly deleteChatNamed: (title: string) => string
    readonly deleteChatTitle: string
    readonly deleteChatHint: string
    readonly deleteChatConfirm: string
    readonly threads: string
    readonly newChat: string
    readonly untitled: (date: Date) => string
    readonly share: (title: string) => string
    readonly sharedWith: string
    readonly readOnly: string
    readonly threadsEmpty: string
    readonly threadsFailed: string
    readonly historyFailed: string
    readonly actionFailed: string
    readonly tooLong: string
    readonly notSent: Readonly<Record<SendProblem, string>>
    readonly retry: string
    readonly conversation: string
    readonly toNewest: string
    readonly toReply: string
    readonly tools: Readonly<Record<ToolKind, string>>
    /** A change of a Recipe's photo, in the list of what an answer changed. */
    readonly photoOf: (title: string) => string
    readonly toolStates: Readonly<Record<"running" | ToolOutcome, string>>
    /** What the chat shows while the chef works. Lines are short enough for one line on a phone. */
    readonly thinking: {
      /** Read once by a screen reader. */
      readonly announce: string
      /** Kitchen mutterings, written for each language rather than translated. */
      readonly lines: readonly string[]
      /** Said instead while a known tool runs. */
      readonly tools: Readonly<Record<ToolKind, string>>
      readonly seconds: (seconds: number) => string
      /** How far a cart is filled. */
      readonly progress: (done: number, total: number) => string
    }
    readonly failures: Readonly<Record<AgentFailure | "connectionLost", string>>
    /** Loads the open chat again after a dropped connection. */
    readonly reload: string
    readonly stopped: string
    readonly changesTitle: string
    readonly changesSaved: string
    readonly importStarted: string
    readonly kinds: Readonly<Record<ChangeKind, string>>
    readonly cartTitle: (added: number) => string
    readonly saveRecipe: string
    readonly savedRecipe: string
    readonly openRecipe: string
    readonly saveFailed: string
    readonly importArrives: string
    readonly imported: string
    readonly proposalTitle: string
    readonly proposalHint: string
    /** The products of a proposed cart change, on its card and in its sheet. */
    readonly cart: {
      readonly title: string
      readonly details: string
      readonly products: (count: number) => string
      /** A heading over the products the change treats the same way. */
      readonly groups: Readonly<Record<"Removed" | "Added" | "Changed" | "Set" | "AtLeast" | "Unchanged", string>>
      readonly pieces: (amount: string) => string
      readonly kilos: (amount: string) => string
      /** What the cart held of a product that goes. */
      readonly was: (amount: string) => string
      readonly atLeast: (amount: string) => string
      readonly perPiece: (price: string) => string
      readonly perKg: (price: string) => string
      readonly oldPrice: (price: string) => string
      readonly bundleFrom: (amount: string, price: string) => string
      readonly bundleEvery: (count: string, price: string) => string
      readonly onlyLeft: (amount: string) => string
      readonly noPrice: string
      readonly noPhoto: string
      readonly total: string
      readonly unpriced: (count: number) => string
      readonly asOf: string
      readonly priceNote: string
      readonly weighedNote: string
    }
    readonly proposal: {
      readonly saveSuggestion: (title: string) => string
      readonly deleteRecipe: (title: string) => string
      readonly clearSlot: (slot: string, recipes: string) => string
      readonly addToSlot: (recipe: string, slot: string) => string
      readonly replaceInSlot: (old: string, recipe: string, slot: string) => string
      readonly markEaten: (recipe: string, slot: string) => string
      readonly markNotEaten: (recipe: string, slot: string) => string
      readonly markState: (recipe: string, slot: string) => string
      readonly setAside: (recipe: string, slot: string) => string
      readonly aside: (food: string) => string
      readonly nothingAside: string
      readonly eatenTakes: string
      readonly uneatenReturns: string
      readonly rebuildList: (week: string) => string
      readonly rebuildHint: string
      readonly listRemove: (names: string) => string
      readonly listChange: (names: string) => string
      readonly removed: (name: string) => string
      readonly added: (name: string) => string
      /** The button of a cart change whose products the lines above it name. */
      readonly cartChange: string
      /** The same when the change only removes products. */
      readonly cartClear: string
      readonly addNote: (text: string) => string
      readonly editNote: (text: string) => string
      readonly newNote: (text: string) => string
      readonly removeNote: (text: string) => string
      readonly pantry: (names: string) => string
      readonly pantryClear: (names: string) => string
      readonly importPhoto: string
      readonly importUrl: (url: string) => string
      readonly unknown: string
      readonly checkFailed: string
    }
    readonly applied: string
    readonly applyFailed: string
    readonly importTitle: string
    readonly importLink: string
    readonly importLinkHint: string
    readonly importSubmit: string
    readonly importMessage: (url: string) => string
    readonly linkInvalid: string
  }
  readonly undo: {
    readonly action: string
    readonly done: string
    readonly failed: Readonly<Record<UndoFailure, string>>
    readonly cart: Readonly<Record<CartOutcome, string>>
  }
  readonly recipes: {
    readonly title: string
    readonly emptyTitle: string
    readonly emptyHint: string
  }
  readonly kitchen: KitchenStrings
  readonly mealPrep: MealPrepStrings
  readonly timer: TimerStrings
  readonly plan: {
    readonly title: string
    readonly otherWeek: string
    readonly emptyTitle: string
    readonly emptyHint: string
    readonly householdNeeded: string
    readonly loadFailed: string
    readonly previousWeek: string
    readonly nextWeek: string
    readonly today: string
    readonly views: string
    readonly planView: string
    readonly shoppingView: string
    readonly meals: Readonly<Record<Meal, string>>
    readonly macros: (protein: number, fat: number, carbs: number) => string
    readonly weekAverage: string
    readonly addSlot: (meal: string, day: string) => string
    readonly editSlot: (meal: string, day: string, recipe: string) => string
    readonly openSlot: (meal: string, day: string, recipe: string) => string
    readonly slotTitle: (meal: string, day: string) => string
    readonly recipe: string
    readonly searchRecipes: string
    readonly noRecipes: string
    readonly unknownRecipe: string
    readonly noRecipe: string
    readonly servings: string
    readonly fewer: string
    readonly more: string
    readonly servingsCount: (count: number) => string
    readonly day: string
    readonly meal: string
    readonly save: string
    readonly saved: string
    readonly cleared: string
    readonly conflict: string
    readonly saveFailed: string
    readonly copyWeek: string
    readonly copyHint: string
    readonly copied: string
    readonly copiedSkipping: (count: number) => string
    readonly weekNotEmpty: string
    readonly nothingToCopy: string
    readonly batchTitle: string
    readonly batchAdd: string
    readonly batchDays: string
    readonly batchSummary: (meals: number, servings: number) => string
    readonly weekActions: string
    readonly dayStrip: string
    readonly stripDay: (day: string, dishes: number) => string
    readonly chooseDish: (meal: string, day: string) => string
    readonly swap: string
    readonly move: string
    /** Who a dish is for: everyone, or some Members only. */
    readonly forWhom: string
    readonly everyone: string
    /** Read out for the pictures on a dish that is not for everyone. */
    readonly forPeople: (names: string) => string
    /** Asked when a dish goes to some Members in a meal that has a dish for everyone. */
    readonly sharedQuestion: (names: string, shared: string) => string
    readonly instead: (shared: string) => string
    readonly alongside: (shared: string) => string
    /** The filter that shows one Member's week. */
    readonly whoseWeek: string
    readonly wholeHousehold: string
    readonly moveTo: (meal: string, day: string) => string
    readonly remove: string
    readonly cook: string
    /** How far a meal has come, and what each step of that means. */
    readonly states: Readonly<Record<MealState["_tag"], string>>
    readonly stateMeans: Readonly<Record<MealState["_tag"], string>>
    readonly whatsDone: string
    readonly stateSaved: string
    /** What is left to do before a meal is on the table, with the minutes when they are known. */
    readonly toCook: (minutes?: number) => string
    readonly toFinish: (minutes?: number) => string
    readonly toReheat: (note?: string) => string
    readonly thawNow: string
    readonly thawToday: string
    /** The day to move food out of the freezer; 0 is Monday. */
    readonly thawOn: (day: number) => string
    readonly eaten: string
    readonly markEaten: (name: string) => string
    readonly markAsEaten: string
    readonly notEaten: string
    readonly markedEaten: string
    readonly unmarkedEaten: string
    readonly finish: string
    readonly finishDish: (name: string) => string
    readonly notFree: string
    /** The short guide that finishes a prepped meal. */
    readonly finishing: {
      readonly back: string
      readonly readyIn: (minutes: number) => string
      readonly fromPantry: string
      readonly alsoNeed: string
      readonly steps: string
    }
    readonly addDish: string
    readonly emptyStart: string
    readonly askChef: string
    readonly askDraft: (week: string) => string
    readonly copyLast: string
    readonly nothingLastWeek: string
  }
  /** The cards of the chat that list, tabulate or follow something. */
  readonly chatCards: {
    readonly photoPantry: {
      readonly title: string
      readonly count: (count: number) => string
      readonly meaning: string
      readonly meanings: Readonly<Record<PhotoMeaning, string>>
      readonly meaningHints: Readonly<Record<PhotoMeaning, string>>
      readonly changed: (count: number) => string
      readonly fresh: (count: number) => string
      readonly same: (count: number) => string
      readonly notSeen: (count: number) => string
      readonly notSeenHint: string
      readonly unsure: string
      readonly alsoAs: (amount: string) => string
      readonly was: (amount: string) => string
      readonly remove: (name: string) => string
      readonly edit: (name: string) => string
      readonly done: string
      readonly apply: (count: number) => string
      readonly applying: string
      readonly nothing: string
      readonly appliedAt: (time: string, count: number) => string
      readonly undone: string
      readonly replaced: string
      readonly stale: string
      readonly missing: string
      readonly failed: string
      readonly reading: string
      readonly unread: string
    }
    readonly showAll: (count: number) => string
    readonly showFewer: string
    /** A suggestion the chef replaced by a newer one. */
    readonly replaced: {
      readonly label: string
      readonly show: (title: string) => string
      /** Under a saved one, which stays as it is. */
      readonly newer: string
    }
    readonly recipes: { readonly title: (count: number) => string; readonly empty: string }
    readonly week: {
      readonly title: string
      readonly open: string
      readonly empty: string
      readonly noDish: string
    }
    /** A week the chef put together, before anything of it is saved. */
    readonly weekDraft: {
      readonly title: string
      /** The accessible name of the switch that keeps a dish in the week. */
      readonly include: (dish: string) => string
      readonly apply: string
      readonly applying: string
      /** The meals of the draft that already hold a dish in the plan, named. */
      readonly taken: (meals: string) => string
      readonly keep: string
      readonly replace: string
      readonly applied: (saved: number, planned: number) => string
      readonly openPlan: string
      readonly nothingLeft: string
      readonly stale: string
      readonly superseded: string
      readonly missing: string
      readonly failed: string
      /** A day and a meal, as `taken` lists them. */
      readonly mealOf: (day: string, meal: string) => string
    }
    readonly mealPrep: {
      readonly title: string
      readonly archived: string
      /** The whole time and the cook's own work, both written out. */
      readonly time: (total: string, handsOn: string) => string
      readonly forDays: (days: string) => string
      /** Under a dish that is for no planned meal. */
      readonly noMeal: string
      readonly cooked: string
    }
    readonly list: {
      readonly title: string
      readonly open: string
      readonly toBuy: (count: number) => string
      readonly allTicked: string
      readonly empty: string
      readonly removed: string
      readonly replaced: string
      readonly unread: string
    }
    readonly products: {
      readonly title: string
      readonly empty: string
      readonly unnamed: string
      readonly perKg: string
      readonly perPiece: string
    }
    readonly cart: {
      readonly title: string
      readonly product: string
      readonly was: string
      /** What a cart quantity counts. */
      readonly units: Readonly<Record<"kg" | "pcs", string>>
      readonly now: string
      readonly unnamed: string
      readonly empty: string
      readonly changed: string
    }
    readonly pantry: {
      readonly changed: string
      readonly contents: string
      readonly empty: string
      readonly count: (count: number) => string
      readonly kinds: Readonly<Record<PantryChangeKind, string>>
      /** How much more was used than there was. */
      readonly short: (amount: string) => string
    }
    readonly note: {
      readonly title: string
      readonly whole: string
      readonly empty: string
      readonly added: string
      /** Opens the list of notes in Profile. */
      readonly all: string
    }
    readonly imports: {
      readonly title: string
      readonly gone: string
      readonly recipeGone: string
      readonly recipeUnread: string
    }
  }
  readonly pantry: {
    readonly title: string
    readonly add: string
    readonly searchLabel: string
    readonly filterLabel: string
    readonly allPlaces: string
    readonly places: Readonly<Record<PantryPlace, string>>
    readonly levels: Readonly<Record<StapleLevel, string>>
    /** Read beside a place's number of items. */
    readonly count: (count: number) => string
    readonly emptyPlace: string
    readonly emptyTitle: string
    readonly emptyHint: string
    readonly addByHand: string
    readonly noneTitle: string
    readonly noneHint: string
    readonly showAll: string
    readonly householdHint: string
    readonly edit: (name: string) => string
    readonly changeAmount: (name: string, amount: string) => string
    readonly less: (name: string) => string
    readonly more: (name: string) => string
    readonly closeSteps: (name: string, amount: string) => string
    readonly willRemove: string
    readonly changeLevel: (name: string, level: string, next: string) => string
    readonly newTitle: string
    readonly editTitle: string
    /** Food made at home. */
    readonly home: {
      readonly open: (name: string) => string
      readonly made: string
      readonly keeps: string
      readonly planned: string
      readonly free: string
      readonly forMeals: (meals: string) => string
      readonly goodUntil: (date: string) => string
      readonly wasGoodUntil: (date: string) => string
      readonly howToUse: string
      readonly useInMeal: string
      readonly openRecipe: string
      readonly editFood: string
      readonly whichMeal: string
      readonly noMeals: string
      readonly amountIn: (unit: string) => string
      readonly reheatOnly: string
      readonly setAside: string
      readonly back: string
      readonly description: string
      readonly notEmptied: string
    }
    readonly name: string
    readonly place: string
    readonly kind: string
    readonly measured: string
    readonly staple: string
    readonly amount: string
    readonly level: string
    readonly save: string
    readonly saveAndAdd: string
    readonly saving: string
    readonly remove: string
    readonly nameNeeded: string
    readonly amountInvalid: string
    readonly conflict: (name: string, now: string) => string
    readonly saveAgain: string
    readonly repeat: string
    readonly keep: string
    readonly gone: (name: string) => string
    readonly full: string
    readonly refused: Readonly<Record<"unit" | "tooLarge" | "unreachable", string>>
    readonly offline: string
    /** What a write did, for its notice. */
    readonly added: (name: string, amount: string) => string
    readonly amountChanged: (name: string, before: string, after: string) => string
    readonly renamed: (before: string, after: string) => string
    readonly moved: (name: string, place: string) => string
    readonly removed: (name: string) => string
    readonly andMore: (count: number) => string
    /** The plain-words bar. */
    readonly tellLabel: string
    readonly tellPlaceholder: string
    readonly tellSend: string
    readonly tellWorking: string
    readonly tellFailed: string
    readonly textKept: string
  }
  readonly shopping: {
    readonly emptyTitle: string
    readonly emptyHint: string
    readonly generate: string
    readonly regenerate: string
    readonly generated: string
    readonly missingRecipes: (count: number) => string
    readonly nothingPlanned: string
    readonly list: string
    readonly listHint: string
    readonly itemName: string
    readonly quantity: string
    readonly unit: string
    readonly units: Readonly<Record<Unit, string>>
    readonly noUnit: string
    readonly add: string
    readonly edit: (name: string) => string
    readonly editTitle: string
    readonly save: string
    readonly remove: string
    readonly removed: string
    readonly added: string
    readonly saved: string
    readonly saveFailed: string
    /** Ticks made without a connection could not be saved once it was back. */
    readonly offlineTicksLost: string
    readonly listFull: string
    /** The hints on a line: what the Pantry holds of it. */
    readonly atHome: string
    readonly partAtHome: (amount: string) => string
    readonly sameAtHome: string
    readonly maybeAtHome: (what: string) => string
    readonly useIt: string
    readonly inPantry: string
    readonly addBought: string
    readonly boughtTitle: string
    readonly boughtHint: string
    readonly confirmBought: string
    readonly addedToPantry: string
    readonly pantryFull: string
    readonly pantryUnread: string
    readonly amountOf: (name: string) => string
    readonly placeOf: (name: string) => string
    readonly silpo: string
    readonly find: string
    readonly sync: string
    readonly working: string
    readonly swap: (name: string) => string
    readonly swapTitle: (name: string) => string
    readonly substituted: string
    readonly notFound: string
    /** A line with products that nothing judged, so the Member picks. */
    readonly choose: string
    readonly nothingChosen: string
    /** A line such as tap water, for which nothing is bought. */
    readonly notShopped: string
    readonly countedWith: (name: string) => string
    readonly outOfStock: string
    readonly total: (uah: number) => string
    /** Chosen products Silpo gave no price for, which the total leaves out. */
    readonly unpriced: (count: number) => string
    readonly price: (uah: number, unit: string) => string
    readonly synced: (added: number) => string
    readonly quantityChange: (from: string, to: string) => string
    readonly unnamedProduct: string
    readonly nothingToAdd: string
    readonly slotPassed: string
    readonly notApplied: (count: number) => string
    readonly unverified: string
    readonly connectTitle: string
    readonly connectHint: string
    readonly reconnectHint: string
    readonly noActiveCart: string
    readonly openSilpo: string
    readonly orderHint: string
  }
  readonly silpo: {
    readonly heading: string
    readonly notConfigured: string
    readonly notConnected: string
    readonly householdCart: string
    readonly connected: string
    readonly reauthorize: string
    readonly connect: string
    readonly reconnect: string
    readonly disconnect: string
    readonly disconnected: string
    readonly share: string
    readonly shareHint: string
    readonly sharedConflict: string
    readonly householdNeeded: string
    readonly statusFailed: string
    readonly refoodUnreachable: string
    /** How connecting ended, once the browser is back from Silpo. */
    readonly returned: Readonly<Record<SilpoReturn, string>>
  }
  readonly install: {
    readonly title: string
    readonly offer: string
    readonly row: string
    readonly accept: string
    readonly later: string
  }
  readonly notifications: {
    readonly title: string
    readonly row: string
    readonly offer: string
    readonly accept: string
    readonly later: string
    readonly blocked: string
    readonly needsHomeScreen: string
    readonly failed: string
  }
  readonly whatsNew: {
    readonly title: string
    readonly tell: string
    readonly kinds: Readonly<Record<NoteKind, string>>
    readonly all: string
    readonly done: string
    readonly back: string
    readonly notSaved: string
    /** A newer build is live than the one this page runs. */
    readonly updated: string
    readonly reload: string
  }
  readonly profile: {
    readonly title: string
    readonly householdLine: (name: string, members: number) => string
    readonly noHouseholdLine: string
    readonly appearance: string
    readonly theme: string
    readonly themes: Readonly<Record<ThemeName | "auto", string>>
    readonly background: string
    readonly backgrounds: Readonly<Record<BackgroundName, string>>
    readonly language: string
    readonly household: string
    readonly householdFailed: string
    readonly householdEmptyTitle: string
    readonly householdEmptyHint: string
    readonly householdName: string
    readonly createHousehold: string
    readonly createFailed: string
    readonly alreadyInHousehold: string
    readonly you: string
    /** The accessible name of another Member's row, which opens the question whether to remove them. */
    readonly removeMemberNamed: (name: string) => string
    readonly removeMemberTitle: (name: string, household: string) => string
    readonly removeMemberHint: (name: string) => string
    readonly removeMemberConfirm: (name: string) => string
    readonly memberRemoved: (name: string) => string
    readonly memberGone: (name: string) => string
    readonly removeMemberFailed: string
    readonly leave: string
    readonly leaveTitle: (household: string) => string
    readonly leaveHint: string
    /** Added when nobody else is in the Household. */
    readonly leaveLastHint: string
    readonly leaveConfirm: (household: string) => string
    readonly leaveFailed: string
    readonly invite: string
    readonly inviteTitle: (household: string) => string
    readonly inviteHint: (household: string, expires: Date) => string
    readonly inviteFailed: string
    readonly inviteLink: string
    readonly copyLink: string
    readonly linkCopied: string
    readonly copyFailed: string
    readonly kitchenNotes: string
    /** Under the row in Profile that opens their page. */
    readonly kitchenNotesRow: string
    readonly kitchenNotesNeedHousehold: string
    readonly kitchenNotesEmpty: string
    readonly kitchenNotesHint: string
    readonly kitchenNotesFailed: string
    readonly deleteNoteNamed: (text: string) => string
    readonly editNoteNamed: (text: string) => string
    readonly deleteNoteTitle: string
    readonly deleteNoteHint: string
    readonly deleteNoteConfirm: string
    readonly noteDeleted: string
    readonly noteChanged: string
    readonly noteDeleteFailed: string
    readonly addNote: string
    readonly addNoteTitle: string
    readonly editNoteTitle: string
    readonly noteLabel: string
    readonly notePlaceholder: string
    readonly noteEditHint: string
    readonly saveNote: string
    readonly noteAdded: string
    readonly noteEdited: string
    readonly noteSaveFailed: string
    readonly noteAddedByYou: (date: string) => string
    readonly noteAddedBy: (name: string, date: string) => string
    readonly noteAddedOn: (date: string) => string
    readonly chef: string
    readonly chefModel: string
    readonly chefEffort: string
    readonly chefEfforts: Readonly<Record<ClaudeEffort, string>>
    readonly chefCost: string
    readonly chefFollowsServer: string
    readonly chefServerDefault: (model: string, effort: string) => string
    readonly chefUseServerDefault: string
    readonly chefSaveFailed: string
    readonly connections: string
    readonly silpo: string
    readonly mcpClients: string
    readonly mcpClientsNone: string
    readonly telegram: string
    readonly telegramNotLinked: string
    readonly signOut: string
    readonly signOutFailed: string
    readonly picture: {
      readonly title: string
      readonly add: string
      readonly change: string
      readonly intro: string
      readonly takePhoto: string
      readonly library: string
      readonly chooseFile: string
      readonly dropHint: string
      readonly another: string
      readonly remove: string
      readonly removing: string
      readonly save: string
      readonly saving: string
      readonly opening: string
      /** Names the area the photo is moved in, with its keys. */
      readonly cropLabel: string
      readonly hintTouch: string
      readonly hintPointer: string
      readonly zoom: string
      readonly preview: string
      readonly saved: string
      readonly removed: string
      readonly offline: string
      readonly unreadable: string
      readonly heic: string
      readonly tooLarge: string
      readonly refused: string
      readonly saveFailed: string
      readonly removeFailed: string
    }
  }
  readonly connections: {
    readonly loadFailed: string
    readonly actionFailed: string
    readonly copy: string
    readonly copied: string
    readonly copyFailed: string
    readonly done: string
    readonly cancel: string
    readonly connected: (count: number) => string
    readonly linked: (name: string) => string
    readonly linkHint: string
    readonly linkTelegram: string
    readonly accounts: string
    readonly accountsEmpty: string
    readonly unlink: string
    readonly unlinkNamed: (name: string) => string
    readonly connectHint: string
    readonly address: string
    readonly apps: string
    readonly appsEmpty: string
    readonly appDetail: (host: string, connected: Date) => string
    readonly disconnect: string
    readonly disconnectNamed: (name: string) => string
    readonly tokens: string
    readonly tokensHint: string
    readonly tokensEmpty: string
    readonly newToken: string
    readonly tokenName: string
    readonly access: string
    readonly scopes: Readonly<Record<McpScope, string>>
    readonly lifetime: string
    readonly days: (count: number) => string
    readonly create: string
    readonly secretHint: string
    readonly expires: (date: Date) => string
    readonly revoke: string
    readonly revokeNamed: (name: string) => string
  }
}
