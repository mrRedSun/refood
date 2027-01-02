import type { Locale } from "@refood/domain"
import { Option } from "effect"
import type { Chime } from "../src/features/cooking/chime.ts"
import { KitchenProvider } from "../src/features/cooking/Kitchen.tsx"
import type { Dish } from "../src/features/cooking/model/kitchen.ts"
import { CookingScreen } from "../src/features/cooking/views/CookingScreen.tsx"
import { marta } from "./fixtures.ts"
import { recipeIds } from "./kitchen.ts"

const silent: Chime = { prime: () => undefined, ring: () => undefined, close: () => undefined }

/** The cooking screen of a Recipe under the one thing it needs from the app: the cooking in progress. */
export const Cooking = ({
  id = recipeIds.syrnyky,
  language = "en",
  now,
  chime = () => silent,
  onExit = () => undefined,
  onResume = () => undefined
}: {
  readonly id?: typeof recipeIds.syrnyky
  readonly language?: Locale
  readonly now?: () => number
  readonly chime?: () => Chime
  readonly onExit?: () => void
  readonly onResume?: (dish: Dish) => void
}) => (
  <KitchenProvider member={marta.id} chime={chime} {...(now === undefined ? {} : { now })}>
    <CookingScreen
      id={id}
      servings={Option.none()}
      language={language}
      plan={Option.none()}
      onExit={onExit}
      onResume={onResume}
    />
  </KitchenProvider>
)
