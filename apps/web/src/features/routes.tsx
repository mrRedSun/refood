import { ChatCardId, ChatThreadId, RecipeId } from "@refood/domain"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { travelOrigin } from "../app/transitions/travel.ts"
import { useI18n } from "../i18n/I18n.tsx"
import { parseLibrarySearch, read, type CookSearch } from "./search.ts"
import { SuggestionScreen } from "./chat/SuggestionScreen.tsx"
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

export const Detail = ({ recipeId }: { readonly recipeId: string }) => {
  const navigate = useNavigate()
  const id = read(RecipeId, recipeId)
  const back = () => {
    void navigate({ to: "/recipes" })
  }
  // An id that is not a UUID cannot name a Recipe.
  if (id === undefined) return <Library search={{}} />
  const saved = travelOrigin()?.saved
  const chat = saved?.recipeId === id ? saved.threadId : undefined
  return (
    <DetailScreen
      key={id}
      id={id}
      onBack={back}
      {...(chat === undefined
        ? {}
        : {
            onBackToChat: () => {
              void navigate({ to: "/chat", search: { thread: chat } })
            }
          })}
      onRestored={() => {
        void navigate({ to: "/recipes/$recipeId", params: { recipeId } })
      }}
      onCook={(servings, lang) => {
        void navigate({ to: "/recipes/$recipeId/cook", params: { recipeId }, search: { servings, lang } })
      }}
    />
  )
}

export const Cook = ({ recipeId, search }: { readonly recipeId: string; readonly search: CookSearch }) => {
  const navigate = useNavigate()
  const { locale } = useI18n()
  const id = read(RecipeId, recipeId)
  if (id === undefined) return <Library search={{}} />
  return (
    <CookingScreen
      key={id}
      id={id}
      servings={Option.fromUndefinedOr(search.servings)}
      language={search.lang ?? locale}
      onExit={() => {
        void navigate({ to: "/recipes/$recipeId", params: { recipeId } })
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
