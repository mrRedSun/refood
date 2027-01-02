import { ChatCardId, ChatThreadId, RecipeId } from "@refood/domain"
import { useNavigate, useRouter } from "@tanstack/react-router"
import { Option } from "effect"
import type { Week } from "../api/planApi.ts"
import { tabPaths } from "../app/tabs.ts"
import { travelOrigin } from "../app/transitions/travel.ts"
import { useI18n } from "../i18n/I18n.tsx"
import { weekOf } from "./plan/model/week.ts"
import { parseLibrarySearch, read, type CookSearch, type RecipeSearch } from "./search.ts"
import { SuggestionScreen } from "./chat/SuggestionScreen.tsx"
import { cookPage } from "./cooking/cookPage.ts"
import { CookingScreen } from "./cooking/views/CookingScreen.tsx"
import { DetailScreen } from "./recipes/views/DetailScreen.tsx"
import { LibraryScreen, type LibrarySearch } from "./recipes/views/LibraryScreen.tsx"

export const Library = ({ search }: { readonly search: LibrarySearch }) => {
  const navigate = useNavigate()
  return (
    <LibraryScreen
      search={search}
      onSearch={(next) => {
        void navigate({ to: "/recipes", search: parseLibrarySearch({ ...next }), replace: next.view === search.view })
      }}
      onOpen={(recipeId) => {
        void navigate({ to: "/recipes/$recipeId", params: { recipeId } })
      }}
    />
  )
}

export const Detail = ({ recipeId, search }: { readonly recipeId: string; readonly search: RecipeSearch }) => {
  const navigate = useNavigate()
  const router = useRouter()
  const { t } = useI18n()
  const id = read(RecipeId, recipeId)
  const back = () => {
    void navigate({ to: "/recipes" })
  }
  // An id that is not a UUID cannot name a Recipe.
  if (id === undefined) return <Library search={{}} />
  const origin = travelOrigin()
  const chat = origin?.saved?.recipeId === id ? origin.saved.threadId : undefined
  const week = search.plan
  const backToPlan = (planned: Week) => () => {
    // The very address the dish was pressed at, so that it is found again and scrolled back into place.
    if (origin?.href.startsWith(tabPaths.plan) === true) router.history.push(origin.href)
    else void navigate({ to: tabPaths.plan, search: planned === weekOf(new Date()) ? {} : { week: planned } })
  }
  const elsewhere =
    week !== undefined
      ? { label: t.tabs.plan, run: backToPlan(week) }
      : chat === undefined
        ? undefined
        : {
            label: t.chat.title,
            run: () => {
              void navigate({ to: "/chat", search: { thread: chat } })
            }
          }
  return (
    <DetailScreen
      key={id}
      id={id}
      servings={Option.fromUndefinedOr(search.servings)}
      onBack={back}
      {...(elsewhere === undefined ? {} : { openedFrom: elsewhere })}
      onRestored={() => {
        void navigate({ to: "/recipes/$recipeId", params: { recipeId } })
      }}
      onCook={(servings, lang) => {
        void navigate({
          to: "/recipes/$recipeId/cook",
          params: { recipeId },
          search: { servings, lang, ...(week === undefined ? {} : { plan: week }) }
        })
      }}
    />
  )
}

export const Cook = ({ recipeId, search }: { readonly recipeId: string; readonly search: CookSearch }) => {
  const navigate = useNavigate()
  const { locale } = useI18n()
  const id = read(RecipeId, recipeId)
  if (id === undefined) return <Library search={{}} />
  const { plan, servings } = search
  return (
    <CookingScreen
      key={id}
      id={id}
      servings={Option.fromUndefinedOr(servings)}
      language={search.lang ?? locale}
      plan={Option.fromUndefinedOr(plan)}
      onResume={(dish) => {
        void navigate(cookPage(dish))
      }}
      onExit={() => {
        void navigate({
          to: "/recipes/$recipeId",
          params: { recipeId },
          // Cooking a planned dish leaves for the same page it started from, way back included.
          search: plan === undefined ? {} : { plan, ...(servings === undefined ? {} : { servings }) }
        })
      }}
    />
  )
}

export const Suggestion = ({ threadId, cardId }: { readonly threadId: string; readonly cardId: string }) => {
  const thread = read(ChatThreadId, threadId)
  const card = read(ChatCardId, cardId)
  // Ids that are not ids cannot name a suggestion.
  if (thread === undefined || card === undefined) return <Library search={{}} />
  return <SuggestionScreen key={`${thread}/${card}`} threadId={thread} cardId={card} />
}
