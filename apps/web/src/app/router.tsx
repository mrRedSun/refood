import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  type RouterHistory
} from "@tanstack/react-router"
import { chatSearch } from "../features/chat/search.ts"
import { cookPrepPath, mealPrepPath, mealPrepsPath, storePrepPath } from "../features/mealPrep/paths.ts"
import { pantrySearch } from "../features/pantry/search.ts"
import { planSearch } from "../features/plan/search.ts"
import { parseCookSearch, parseLibrarySearch, parseRecipeSearch } from "../features/search.ts"
import { Gate } from "./Gate.tsx"
import { RouteError } from "./RouteError.tsx"
import { Shell } from "./Shell.tsx"
import { hasOwnDock, isImmersive, kitchenNotesPath, tabPaths, whatsNewPath } from "./tabs.ts"
import { forgetOrigin, returnTo, travelOrigin } from "./transitions/travel.ts"
import { viewTransitions } from "./transitions/viewTransitions.ts"

const rootRoute = createRootRoute({
  component: () => (
    <Gate>
      <Shell />
    </Gate>
  ),
  // An unknown path inside the app lands on Chat rather than on a dead end.
  notFoundComponent: () => <Navigate to={tabPaths.chat} replace />
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => <Navigate to={tabPaths.chat} replace />
})

// Each tab is its own chunk, loaded the first time it opens.
const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.chat,
  validateSearch: chatSearch,
  component: lazyRouteComponent(() => import("../tabs/ChatTab.tsx"), "ChatTab")
})

const suggestionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `${tabPaths.chat}/suggestions/$threadId/$cardId`,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "SuggestionTab")
})

const recipesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.recipes,
  validateSearch: parseLibrarySearch,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "RecipesTab")
})

const recipeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `${tabPaths.recipes}/$recipeId`,
  validateSearch: parseRecipeSearch,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "RecipeTab")
})

const cookRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `${tabPaths.recipes}/$recipeId/cook`,
  validateSearch: parseCookSearch,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "CookTab")
})

const planRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.plan,
  validateSearch: planSearch,
  component: lazyRouteComponent(() => import("../tabs/PlanTab.tsx"), "PlanTab")
})

const mealPrepsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: mealPrepsPath,
  component: lazyRouteComponent(() => import("../tabs/MealPrepTab.tsx"), "MealPrepsTab")
})

const mealPrepRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: mealPrepPath,
  component: lazyRouteComponent(() => import("../tabs/MealPrepTab.tsx"), "MealPrepTab")
})

const cookPrepRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: cookPrepPath,
  component: lazyRouteComponent(() => import("../tabs/MealPrepTab.tsx"), "CookPrepTab")
})

const storePrepRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: storePrepPath,
  component: lazyRouteComponent(() => import("../tabs/MealPrepTab.tsx"), "StorePrepTab")
})

const pantryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.pantry,
  validateSearch: pantrySearch,
  component: lazyRouteComponent(() => import("../tabs/PantryTab.tsx"), "PantryTab")
})

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.profile,
  component: lazyRouteComponent(() => import("../tabs/ProfileTab.tsx"), "ProfileTab")
})

// Not read ahead with the tabs: the list of changes loads when it is asked for.
const whatsNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: whatsNewPath,
  component: lazyRouteComponent(() => import("../tabs/WhatsNewTab.tsx"), "WhatsNewTab")
})

const kitchenNotesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: kitchenNotesPath,
  component: lazyRouteComponent(() => import("../tabs/KitchenNotesTab.tsx"), "KitchenNotesTab")
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  chatRoute,
  suggestionRoute,
  recipesRoute,
  recipeRoute,
  cookRoute,
  planRoute,
  mealPrepsRoute,
  mealPrepRoute,
  cookPrepRoute,
  storePrepRoute,
  pantryRoute,
  profileRoute,
  whatsNewRoute,
  kitchenNotesRoute
])

/** Reads every screen's code ahead, so a move to it starts at once. */
export const preloadScreens = () => {
  for (const route of [
    chatRoute,
    recipesRoute,
    recipeRoute,
    cookRoute,
    planRoute,
    mealPrepRoute,
    pantryRoute,
    profileRoute,
    kitchenNotesRoute,
    suggestionRoute
  ]) {
    // A chunk that fails to load now is asked for again when its screen opens, which reports it.
    route.options.component?.preload?.()?.catch(() => undefined)
  }
}

/** The app's router over `history`: the browser's in the app, memory in tests. */
export const createAppRouter = (history: RouterHistory) => {
  const router = createRouter({
    routeTree,
    history,
    defaultPreload: "intent",
    defaultErrorComponent: RouteError,
    defaultViewTransition: viewTransitions()
  })
  // After the router's own scroll to the top, and before the new screen is captured.
  router.subscribe("onRendered", ({ fromLocation, toLocation }) => {
    if (toLocation.href === travelOrigin()?.href) {
      if (fromLocation !== undefined && hasOwnDock(fromLocation.pathname)) returnTo(toLocation.href)
    } else if (!hasOwnDock(toLocation.pathname) && !isImmersive(toLocation.pathname)) {
      forgetOrigin()
    }
  })
  return router
}

export type AppRouter = ReturnType<typeof createAppRouter>

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter
  }
}
