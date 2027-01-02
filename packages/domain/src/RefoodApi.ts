import { HttpApi } from "effect/http-api"
import {
  AuthGroup,
  HouseholdsGroup,
  McpAccessGroup,
  MediaGroup,
  RecipesGroup,
  SystemGroup,
  TelegramGroup
} from "./Api.ts"
import { AvatarsGroup } from "./AvatarApi.ts"
import { ChatGroup } from "./ChatApi.ts"
import { ChefModelGroup } from "./ChefModelApi.ts"
import { FoodsGroup } from "./FoodApi.ts"
import { ImportsGroup } from "./ImportApi.ts"
import { KitchenNotesGroup } from "./KitchenNoteApi.ts"
import { MealPrepsGroup } from "./MealPrepApi.ts"
import { PantryGroup } from "./PantryApi.ts"
import { CheckpointsGroup, PlansGroup, ShoppingListsGroup } from "./PlanningApi.ts"
import { PushGroup } from "./PushApi.ts"
import { SilpoGroup } from "./SilpoApi.ts"
import { WhatsNewGroup } from "./WhatsNewApi.ts"

/**
 * The `HttpApi` contract shared by `apps/api`, which serves it, and `apps/web`, which derives its
 * client from it. Later slices add their groups here, each under `/api`, so no endpoint shares a
 * path with a page of the web app. `/health` and `/media/*` stay at their root paths, and browser
 * pages that `apps/api` renders itself (sign-in redirects and confirm pages) are routes of the app,
 * not part of this contract.
 */
export class RefoodApi extends HttpApi.make("refood")
  .add(SystemGroup)
  .add(AuthGroup)
  .add(HouseholdsGroup)
  .add(McpAccessGroup)
  .add(RecipesGroup)
  .add(PlansGroup)
  .add(ShoppingListsGroup)
  .add(MealPrepsGroup)
  .add(PantryGroup)
  .add(KitchenNotesGroup)
  .add(CheckpointsGroup)
  .add(ChatGroup)
  .add(ImportsGroup)
  .add(SilpoGroup)
  .add(MediaGroup)
  .add(AvatarsGroup)
  .add(TelegramGroup)
  .add(WhatsNewGroup)
  .add(FoodsGroup)
  .add(ChefModelGroup)
  .add(PushGroup) {}
