# refood

The language of planning, shopping for and cooking a household's meals.

## Language

### Household

**Household**:
A group of people who plan, shop for and eat meals together.
_Avoid_: Family, team, account

**Member**:
A person who belongs to a Household.
_Avoid_: User, account

**FirstHousehold**:
The instance's oldest Household, taken to be the people who run the server. Only its Members see and change what is set for the whole instance. In words, the first Household.
_Avoid_: Admin household, owner

**ChefModel**:
The Claude model and effort the chef answers with, one choice for the whole instance. Until the FirstHousehold chooses, the server's environment says.
_Avoid_: Chef settings, AI settings

**ProfilePicture**:
The one picture a Member sets for themselves, which their Household sees beside their name. In code, an avatar.
_Avoid_: Photo (a Recipe's)

**HouseholdTarget**:
A goal the Household wants its meals to meet, such as a nutrition or budget limit.
_Avoid_: Goal, preference

**KitchenNote**:
A lasting fact about a Household's kitchen or tastes that should shape future suggestions.
_Avoid_: Memory, preference

**ReleaseNote**:
One change to refood that a Member can notice, as the list of what changed words it. In code, a note.
_Avoid_: Changelog entry, news item

**Pantry**:
The food a Household has at home, wherever it is kept.
_Avoid_: Inventory, stock, storage

**PantryItem**:
One food in the Pantry, with its place and how much there is.
_Avoid_: Product, entry

**Food made at home**:
A PantryItem the Household cooked or prepared itself, with what is needed to use it weeks later: what it is, when it was made, its best-before date, how to use it and the Recipe it came from. In code, home-made.
_Avoid_: Leftovers, preserve

### Recipes

**Recipe**:
A dish the Household can cook, identified across all of its changes.
_Avoid_: Dish, meal

**RecipeRevision**:
The unchangeable content of a Recipe as it stood after one change.
_Avoid_: Version, draft

**Origin**:
Where a RecipeRevision's words came from: a Member, the chef in a turn that read nothing from outside, or outside (an import, the catalogue, an outside MCP client, a turn that read outside text). An outside Recipe stays outside after later edits.
_Avoid_: Source (a Recipe's link), provenance, trust

**Food**:
One thing an ingredient line can name, with its Food facts: what 100 g holds, what one piece or 1 ml weighs, its names in both languages, and where the figures come from.
_Avoid_: Product (something Silpo sells), PantryItem

**TechniqueRule**:
One thing the chef knows about cooking a food well or safely: what to do, why, and when it does not apply. The list is the same for every Household, and its KitchenNotes win over it except where safety is at stake.
_Avoid_: Tip (a Recipe's), hint

**Suggestion**:
A Recipe the chef proposes in chat, saved nowhere until a Member saves it. A later Suggestion can replace it, and then it steps back.
_Avoid_: Proposal (a change waiting for a Member's tap), draft

**ChatCard**:
One structured thing a chat reply shows, such as a Suggestion or a ShoppingList.
_Avoid_: Widget, attachment

**ChatPhoto**:
A picture a Member sends with a chat message, kept as long as the chat.
_Avoid_: Attachment, Photo (a Recipe's)

**AgentCheckpoint**:
All the changes the agent made in one turn of conversation, undoable as a whole.
_Avoid_: Snapshot, transaction

**ImportJob**:
One request to turn outside material, such as a link or a photo, into a Recipe.
_Avoid_: Upload, scrape

### Planning, shopping and cooking

**WeeklyPlan**:
The meals a Household intends to eat in one week.
_Avoid_: Menu, schedule

**MealSlot**:
One place in a WeeklyPlan, a given meal on a given day. A meal can hold several, each for its own Eaters.
_Avoid_: Meal, entry

**Eaters**:
Who a MealSlot is for: everyone in the Household, including whoever joins later, or some of its Members.
_Avoid_: Guests, diners

**Meal state**:
How far a MealSlot's food has come. **Uncooked**: nothing is done. **Prepped**: done in part, with finishing steps left. **Cooked**: only reheating is left.
_Avoid_: Status, progress, ready

**Finishing steps**:
The short guide that completes a Prepped meal, written like a Recipe's steps.
_Avoid_: Instructions, remaining recipe

**Eaten**:
Said of a MealSlot whose meal has been had. Separate from its Meal state.
_Avoid_: Done, completed, finished

**Reservation**:
An amount of a PantryItem set aside for one MealSlot, which no other meal is offered. Eating the meal takes it out of the Pantry.
_Avoid_: Allocation, hold, booking

**MealPrep**:
Several dishes cooked on one day for planned meals of the days after it, for the Pantry, or both, as one sequence of steps for one cook. It covers its MealSlots. It is archived once every dish is finished, or when a Member ends it earlier.
_Avoid_: Batch, prep session, cooking plan

**Finishing a dish**:
Saying that a dish of a MealPrep is cooked and put away. Its meals become Prepped or Cooked, and its food goes into the Pantry, reserved for them.
_Avoid_: Completing, checking off

**Extra**:
Food a MealPrep makes for no planned meal. It goes into the Pantry unreserved.
_Avoid_: Surplus, leftovers

**ShoppingList**:
The ingredients a Household needs to buy.
_Avoid_: Cart, basket, order

**SilpoConnection**:
A Member's authorization for refood to act on their own Silpo shopping account, which they may share with their Household's cart.
_Avoid_: Integration, login

**CookingSession**:
One occasion of cooking a Recipe step by step. It goes on while its screen is minimised, until it is ended or finished.
_Avoid_: Cooking mode, timer
