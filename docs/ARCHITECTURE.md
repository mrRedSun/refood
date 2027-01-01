# Architecture

refood helps a Household plan meals, keep Recipes, cook, and fill a Silpo cart, through a web app, a Telegram bot, and any MCP client. This document says what each package owns, what it may import, and how the main flows work. Terms come from the [glossary](../GLOSSARY.md), and reasons from the [decision records](adr/). "v1" is the earlier Go bot, [`telegram-recipe-bot`](https://github.com/mrRedSun/telegram-recipe-bot), whose import pipeline and recipe catalogue are carried over.

> Status: target design. A package exists once its directory does; until then, its section is the specification for the ticket that creates it.

## Shape of the system

```mermaid
flowchart TD
  web["apps/web"] -->|HttpApi, SSE| api["apps/api"]
  tg["Telegram"] --> bot["apps/bot"]
  ext["Claude, ChatGPT, other MCP clients"] -->|"/mcp, OAuth 2.1"| api
  api --> agent["packages/agent"]
  bot --> agent
  api --> mcp["packages/mcp-server"]
  agent -->|in process| mcp
  mcp --> db["packages/db"] --> pg[("Postgres")]
  mcp --> importer["packages/importer"]
  mcp --> silpo["packages/silpo"] --> silpoMcp["mcp.silpo.ua/mcp"]
  agent --> llm["OpenCode Go"]
  importer --> llm
```

Three ideas hold it together:

- **One tool surface.** The built-in agent and outside MCP clients call the same server, so permissions, checkpoints and guardrails are written once ([ADR 0003](adr/0003-authelia-backed-mcp-oauth-broker.md)).
- **Everything is reversible.** The agent acts without asking, and each turn can be undone ([ADR 0002](adr/0002-recipe-revisions-and-agent-checkpoints.md)).
- **Pure center.** Decisions live in `packages/domain` as functions over values. The other packages do I/O behind Effect services, and the apps assemble them.

## Import matrix

A row may import the packages marked in its columns, and nothing else from this repository. Lint enforces the matrix; changing it means changing both in one pull request.

| Importer | domain | db | silpo | importer | mcp-server | agent | ui |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `packages/domain` | | | | | | | |
| `packages/db` | ✓ | | | | | | |
| `packages/silpo` | ✓ | | | | | | |
| `packages/importer` | ✓ | | | | | | |
| `packages/mcp-server` | ✓ | ✓ | ✓ | ✓ | | | |
| `packages/agent` | ✓ | | | | ✓ | | |
| `packages/ui` | ✓ | | | | | | |
| `apps/api` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `apps/bot` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `apps/web` | ✓ | | | | | | ✓ |

Packages that need a capability without importing its owner use a **port**: a service interface declared in `domain`, with its implementation supplied by the app.

| Port | Used by | Implemented by |
| --- | --- | --- |
| `RecipeCatalogue` | importer | db (Food.com) |
| `SilpoConnectionStore` | silpo | db |
| `ChatThreadStore` | agent | db |
| `HouseholdContextSource` | agent | the apps, over db repositories |
| `RecipeTranslator` | mcp-server | agent (a tool-less model call) |
| `ProductMatcher` | mcp-server | agent (tool-less model calls) |
| `DishPhotos` | agent | mcp-server (over the importer's photo sources and the media store) |
| `ChatPhotoFiles` | agent, mcp-server | mcp-server (the media store, for whoever the photo's record shows it to) |
| `PhotoSourcePauses` | importer | db |
| `PhotoSourceAnswers` | importer | db |
| `KnownFoods` | mcp-server, apps/bot | db (the list and stored estimates) |
| `FoodEstimator` | apps/api | agent (a tool-less model call) |
| `LanguageModel` (from `effect/ai`) | importer, agent | agent's provider layer |

## Packages

### `packages/domain`

Pure types and rules, with no I/O.

- `effect/Schema` definitions and branded ids for every glossary term, the ports above, and the `HttpApi` contract shared by `apps/api` and `apps/web`.
- Energy needs per Member: Mifflin-St Jeor resting energy times an activity factor gives TDEE, which HouseholdTargets refine. The formula was derived for adults, so it is computed only for adult Members who opt in. The opt-in text says the estimate is for adults who are not pregnant or breastfeeding, and no pregnancy field is stored. Anyone else has no computed target unless they enter one themselves. Weight, height, age and sex are private to the Member: the Household sees only the resulting targets, and the values reach a prompt only in that Member's own turns.
- **Food facts.** `foods.json` lists household foods, each with energy, protein, fat and carbohydrate in 100 g, the grams in one piece and in 1 ml where they apply, its names in English and Ukrainian, and the source of the figures ([food data](food-data.md)). `foodLookup` finds the Food an ingredient line names. It ignores case, word order, word endings and words that change nothing ("fresh", "chopped"), and no match is better than a wrong one: a fat content, "with skin" or "dry" is part of the name. The note may name the food ("молоко", "кокосове"), so name and note are looked up together first, then the name alone. A note saying a food was cooked or preserved then rules out a dry food and makes any other approximate, one saying it was dried rules out everything but a food that is dry already or a pinch of a herb, and a percentage no name has rules out a food listed by percentage. A name that leaves the variety open ("milk") matches the usual one, approximately.
- Macro rollup starts from ingredients: ingredient, then Recipe, serving, MealSlot, day and WeeklyPlan. Every figure a Member reads, on screen, from the bot or from the chef, is per person, never a total: a Recipe shows one serving whatever number it is scaled to, a day is one serving of each planned dish, and a week is the average of the days that have one. Totals are computed on read from the ingredients and the Food facts, so stored Recipes and chat cards hold no figures and a better list changes them at once. Figures written on a line come before the list's. A total is **approximate** ("≈") when any part rests on a variety, a typical piece or spoon weight, an amount the importer estimated, figures written into the list by hand, the usual edible part of a weight with bones, or a pinch taken as nothing. A total that leaves ingredients out (no such Food, no weight, no amount) is a lower bound ("520+") and says how many are missing. Oil for frying and marinades count as listed. The web app, the bot, the chef's tools (`get_recipe`, `get_week`) and `apps/api`'s plan totals all call the same functions, and the list ships in the web bundle.
- **Estimates.** A food the list does not know, or lacks a weight for, is estimated by the model once and kept in `food_estimates`, per food and for every Household, never per Recipe. `foodSubject` gives its key and the only text that leaves refood: the line's name and any state or percentage in its note, or the list's own names for a food it knows. `apps/api` runs `estimateRound` every 5 minutes: at most one tool-less call of 20 foods, and 300 foods a day. Nobody waits for it. Code believes an answer only when 100 g holds at most 900 kcal and 100 g of nutrients and the energy agrees with protein, fat and carbohydrate (`judgeEstimate`). A refused food is asked again after 1 hour, 12 hours, 3 days and then every 30 days. A model that is not heard from is left longer after each call in a row, up to 6 hours, and an answer nobody can read counts as a refusal of its foods, so one name cannot hold up the rest. `withEstimates` puts estimates beside the list, which always comes first; a total that uses one is approximate and the ingredient's detail says so. The web app reads those of the Member's Household (`GET /api/foods/estimates`), and the bot and the server's totals go through the `KnownFoods` port. An estimate no Recipe or recent card has used for 90 days is forgotten.
- **Gaps.** `node src/main.ts food-gaps` in the api container (`pnpm foods:gaps` in a checkout) prints the estimated and unknown foods with the number of saved Recipes that use each, most used first.
- `FromSource | FromFrame | Estimated`, the confidence of an ingredient amount that a model read from imported material (see [Confidence](#confidence-of-imported-amounts)).
- Serving scaling, unit conversion, ShoppingList aggregation, Silpo cart diffs, the comparison of a cart with what a plan needs less the Pantry (`compareCartWithPlan`), undo planning, and grapheme-safe clipping.
- **Pantry.** An item is kept in the fridge, freezer, pantry or spices, and holds an amount (pieces, grams or millilitres) or, for a staple, a level: on hand, low or out. Every writer states a list of `PantryChange`s (`Add`, `Use`, `Set`, `Remove`), which the pure `planPantry` turns into one write per item, or a typed refusal of the whole list; at most 500 items. Only a clear match changes an amount by itself: the same words in the name, in any order and in any form of a word (`matchNames` over `sameFoodWord`: a closed list of Ukrainian and English endings and a short table of words that change inside, so that "яйце" and "Яйця" are one food; a wrong "same" would change an amount, so it misses rather than guesses) (`matchStock` for what is put in, `matchNeed` for what a Recipe or ShoppingList asks for) and the same kind of amount. A new item's name starts with a capital letter, whoever adds it. One name holding all the words of another, or a different unit, is a `maybe`, which is only ever a hint. `usualPlace` (`domain`) says where a food is usually kept by its name, and the review of bought food and the add form propose it (`proposedPlace`) until a Member picks a place; food the Pantry holds stays where it is, and the chef chooses by itself. Item names are data written by people and models, never instructions.
- **Pantry, shopping and cooking.** Generating a ShoppingList, in the app or by the chef, is the pure `listFromPlan`: an amount at home comes off each need and is counted once; what is fully covered, or a staple on hand, is ticked; a `maybe` is a hint a Member can accept. A line keeps these facts in the optional `home` and `addedToPantry`, so older lists still open. A writer of lines states no such facts (`ShoppingLineInput`), and `editedLine` keeps them while the name and amount stay. A Member's tick survives regeneration until the need or what is at home changes. After cooking, `usedInCooking` offers what may have been used, at the servings cooked; only the Member's confirmation takes it out, and offline nothing is offered.
- **Recipe content.** Beyond title, language, servings, ingredients and steps, a Recipe can carry a short description; preparation, cooking and total minutes; equipment with sizes; tips; and how to store and reheat it. An ingredient can carry a preparation note, a group, an optional flag, substitutes and the source's own wording of a converted amount. A step can carry a short title, the ingredients and amounts going in (`uses`, by position in the list), its minutes (`timerSeconds`), its heat or oven temperature, how to tell it is done and whether the cook works through it (`handsOn`, which refuses nothing). All of these are optional, so revisions saved without them still open, diff and restore. A step's sentence may name a use as `{{n|words}}`, with `n` its position in the step's `uses` and `words` the ingredient exactly as the sentence needs it, its amount being shown after them; `stepParts` splits the sentence there, and a malformed or dangling reference reads as its words. Writers may name a reference by ingredient (`{{name|words}}`); `linkStepReferences` puts it in the stored form and replaces a written amount of a used ingredient only where it cannot mean anything else, and nothing about a reference ever refuses a Recipe. An amount written inside a reference's words is treated like one beside it. For the chef, an ingredient that no step's `uses` holds but a sentence names gets a use there with its whole amount (`addNamedUses`), unless several steps name it in parts. `stepSentence` writes each amount in brackets after its words, the first time a sentence names the use, for every reader without a web screen (bot, Ask Chef, chat history, revision diffs, translated text over MCP), MCP tool results keep the stored form and their descriptions document it, the translator keeps its source's references and can add none, and the web editor shows words only and puts the references back on save.
- **One unit rule.** What is counted is in pieces (eggs, buns, tortillas, bay leaves, whole lemons, garlic cloves). Everything else is in grams for solids and millilitres for liquids. Cups, spoons and ounces are converted, the source's wording is kept beside the number, and a converted amount from imported material is `Estimated`. An amount with no sensible conversion stays as the source wrote it. Times are in minutes and temperatures in °C.

### `packages/db`

Postgres through `effect/sql` and `@effect/sql-pg`, exposed as Effect `Layer`s. Drizzle has no Effect 4 driver, and its queries could not join an Effect transaction (ADR 0006, added with the first `packages/db` pull request).

- One repository per aggregate, taking and returning domain types. Rows are parsed on the way out. Constraints in the schema state the invariants again.
- RecipeRevisions are append-only. AgentCheckpoints and their entries commit in the same transaction as the changes they describe.
- Migrations are forward-only and safe to run while the previous release is still serving. Only `apps/api` runs them (`DatabaseLive`). `apps/bot` attaches to the same database (`AttachedDatabaseLive`): it changes no schema and waits up to two minutes for the migrations its own build knows.
- Holds ciphertext for Silpo tokens; only `packages/silpo` decrypts it.
- **Chat photos** are rows (`chat_photos`) beside the files: whose upload, and once sent, which thread and message. `ChatThreadStore.append` claims a message's photos in the transaction that stores it, only the sender's own unsent ones of the same Household, or stores nothing.
- **Pantry.** `PantryRepository.apply` plans and writes a list of changes in one transaction, under an advisory lock on the Household's Pantry, so two Adds of one new food make one item. Each item is a versioned row with a tombstone, and undo takes the same lock. A transaction that also writes another aggregate, such as a ShoppingList, writes that one first, which is the order undo locks them in. No name is unique, since an undo may leave two items of one name. `applyTo` decides the changes from the items it read under that lock.
- **Chat cards** are stored as parsed JSON beside their messages (`chat_cards`). A card is written as soon as it is shown, under no message yet, and joins the reply when the reply is kept. When a suggestion's photo arrives after it was saved, the Recipe gets it as a new revision recorded in the save's own AgentCheckpoint, so one Undo still takes the save back. `SuggestionStore.save` saves a suggestion's stored content as a new Recipe, for the card's button under an AgentCheckpoint of its own and for the chef's `save_suggestion` in the turn's, which the card's button then answers with. A photo that reaches the card while that checkpoint is open joins the Recipe when it closes (`SuggestionStore.attachPhotos`). A row lock makes repeated taps save one Recipe; once that save is undone or the Recipe deleted, saving makes a new one. The purge job removes a deleted thread's cards with its messages.

It also implements `RecipeCatalogue` over a read-only SQLite file of Food.com recipes, opened in process. The file is built by v1's `tools/catalog/build.py` and its schema is reused as is: `recipes`, `metadata`, and the external-content FTS5 table `recipe_fts` over `title` and `ingredients`. Two properties shape its use:

- The index is English with Porter stemming, so queries are translated into English first.
- Quantities are missing, because the source data has them unpaired and without units. The catalogue supports ingredient names and method, never amounts.

### Failures of outside services

`packages/domain` holds one union of causes (`ServiceCause`) and one text for each cause, service and language (`outageText`), which the web app, the bot and the chef's tools all use. Each service maps its own errors to a cause once, at its edge: Silpo in `packages/silpo`, the model by `modelOutcomeOf` in `packages/domain`, which `packages/agent` and `packages/importer` share, Telegram in `apps/bot`, the sign-in provider in `apps/api`, and recipe websites, video sites and photo sources in `packages/importer`. Their requests name refood in `User-Agent`.

A website that turns refood away is `Blocked`, its own choice, and the text says what the Member can do instead. An ImportJob saves its failure as an `ImportFailure`, a list that only grows, so that old rows decode; `importOutages` gives the service and cause behind the outside ones. A photo search names the sources that did not answer and one cause among them, which the picker shows only when it has no photo to offer.

`GET /health/services` tells monitoring how these services are, with no sign-in and nothing but their names and states: `ok`, `down` (their outage, status 200) or `fault` (refood's side, status 503). `apps/api/src/health` decides it from two things. Probes ask Silpo's public OAuth discovery, the model's list of models and the sign-in provider's discovery document, each at most once in five minutes, with no Member's token and no model tokens; two refusals of refood in a row make a fault. A logger counts the failures of refood's own (`Refused`, `Internal`, a spent AI allowance) that real use logs, and failures in three different minutes within fifteen make one. The photo sources have no probe. Both are held in memory, and the bot's process is not covered.

### `packages/silpo`

Effect client for Silpo's Streamable HTTP MCP server at `https://mcp.silpo.ua/mcp`.

- It speaks MCP 2026-07-28 and 2025-11-25, and asks `server/discover` first. A server that lists 2026-07-28 is used statelessly: no handshake and no session id, the protocol version and client capabilities in each request's `_meta`, and the `Mcp-Method` and `Mcp-Name` headers on each POST. Any other answer that is not a 2026-07-28 error gets the `initialize` handshake at 2025-11-25. A server that speaks neither is refused. On an SSE answer, events without data are skipped, and resuming a closed stream with `Last-Event-ID` is not supported. `pnpm silpo:live-tools` prints the version negotiated and each listed tool's description and schemas.

- A SilpoConnection belongs to the Member who made it, because a Silpo account is personal (phone number, bonuses, addresses). That Member grants the Household access to the cart explicitly, and can withdraw it. The grant ends when they disconnect or leave the Household. A Household has at most one shared cart at a time: sharing another one asks to replace it. Cart writes need their own MCP scope, `silpo:cart`, separate from the recipe scopes.
- Every request leaves through one function (`Http.ts`), which names refood in `User-Agent` as `refood/<version>`: Silpo's Cloudflare answers Node's default name with a 403.
- A failed call is logged once, by `SilpoClient`, with whose side it is on (`silpoCause`).
- OAuth 2.1 with PKCE S256. refood registers **one** client with Silpo for the whole app, not one per Household, using a Client ID Metadata Document where Silpo supports it and Dynamic Client Registration otherwise ([ADR 0005](adr/0005-client-id-metadata-documents.md)). Stored credentials are keyed by issuer, and the client checks the `iss` returned with an authorization response (RFC 9207).
- Tokens are encrypted with an authenticated cipher before they reach `SilpoConnectionStore`, with the SilpoConnection id as associated data, so a row copied to another connection does not decrypt. The key comes from `Config` at the app's edge, and only `packages/silpo` decrypts. Keys carry an id, so a new key can encrypt while old rows are re-encrypted in the background.
- Refresh is single-flight per SilpoConnection across processes, since a refresh token may be usable only once. It takes a **session** advisory lock on a dedicated connection with a short timeout, outside any transaction, calls Silpo, and writes the new tokens before releasing the lock. The whole locked section is shielded from interruption, so a cancelled request cannot lose rotated tokens; its timeouts still apply. Cart writes are shielded the same way, and a caller that records them in an AgentCheckpoint shields both together. If the process dies after Silpo rotated the token but before it was stored, the next attempt fails and the connection moves to `SilpoReauthorizationRequired`, which asks the Member to connect again.
- A closed, default-deny allowlist of 7 reviewed tools, each a typed method, with pinned schema hashes checked on every connection ([ADR 0004](adr/0004-silpo-no-checkout-guardrail.md)). Reading the cart is two-step (`silpo_get_my_shopping_cart`, then `silpo_get_shopping_cart_by_id`) and supplies the active branch, delivery type (`DeliveryExpressByPromise` normalized to `DeliveryHome`) and timeslot for `silpo_find_products_batch` and `silpo_get_product_details`; loyalty, checkout links and personal fields are dropped at the schema boundary. Silpo finds nothing for a slot that has passed, and a cart keeps its old one, so once the cart's slot has started, search and product details ask about the same `Europe/Kyiv` time of day on the first day still ahead (`Slot.ts`); a slot that cannot be read is passed on as it is. The cart's own slot is never written. A search says when it did this, and the chef and the shopping list tell the Member once. A Member without an active cart gets `SilpoNoActiveCart` instead of creating a cart (which requires choosing an address and slot). For `weighted: true` products, `step` and cart quantities are in kilograms regardless of `displayRatio`, and `hasOfferAtBranch: false` forces a product unavailable. Results are parsed, and a changed tool is refused with `SilpoToolChanged`.
- From a ShoppingList a cart is only raised: each product ends with the larger of what the cart holds and what the list needs, and nothing is removed. The chef's `silpo_sync_cart` does the same unless it is asked to set exact quantities.
- Cart changes are applied at once as a diff (batched by remove, update with preserved line comments, and add with `companyId`/`branchId`), re-read via `silpo_get_shopping_cart_by_id`, shown to the Member, and undone with one tap. There is no confirmation step.

### `packages/importer`

Turns a link, text, photo or video into a Recipe draft. `ImportJob.run` returns a `Stream` of tagged progress stages that ends in `Completed`, `NeedsInput` or `Failed`.

- **Web page:** JSON-LD `Recipe` first; the model reads the page text only when that is missing or incomplete.
- **Text and photos:** structured extraction by the model. Amounts read from pasted text are checked like video evidence below; amounts read from a photo are `FromFrame`.
- **YouTube and Instagram:** an Effect port of the v1 Go pipeline, described below.
- **Details and units:** what the source states of the description, times, equipment, tips and storage is kept, and nothing is made up to fill the rest. Ounces are converted by code. Spoons and cups are converted to grams or millilitres with the ingredient's own density, and a metric amount the source writes beside them wins. The source's wording stays with the converted amount.
- **Grounding:** up to three similar recipes from `RecipeCatalogue` help fill gaps. When both the ingredients and the method are missing, both come from one recipe, so the draft is not stitched from two. What they contribute is `Estimated` and cites its source.
- **Dish photos:** for a suggestion or a Recipe without an image, search Wikipedia, Wikimedia Commons, Openverse, TheMealDB and, with `PIXABAY_API_KEY`, Pixabay. The chef gives each dish it suggests or saves a short common name in English and Ukrainian (`dishName`), and up to two plainer English names (`plainer`), all used only for this search; a missing or odd one falls back to the title or is dropped and refuses nothing. Wikipedia's article search is asked in the language of the title, and in the other one when that finds nothing and the chef gave a name in it. An article counts only when its title is about the dish (`fittingArticle`): it says nothing the name does not and may leave out only little, such as the pasta shape before "Carbonara", so lists, places, films and other dishes are refused, and a Commons file from a search counts only when its name names the dish. A wrong photo is worse than none. From Wikipedia, only images hosted on Commons are taken, since Wikipedia hosts non-free fair-use files locally. Licenses must be CC0, public domain, CC BY, CC BY-SA or the Pixabay license, never NC or ND. TheMealDB's free key is for development, so production needs its supporter key or drops that source. The source, author and license are stored with the image and shown beside it. Commons refuses a search for a moment when it is busy, so a temporary refusal (`cirrussearch-too-busy-error`, `maxlag` or 5xx, honouring `Retry-After`) is asked again a few times within the source's 8 seconds. A source that still does not answer is named beside the others' photos, and only its reason code is logged.
- **The order of names** (a suggestion and its later tries): the exact name first, as above, at every source. Only when no source has a fitting photo by it, the first plainer name is looked up, then the second, and the lookup stops at the first name with a fitting photo, so a photo by the exact name always wins. A plainer name is how a photo collection names what is on the plate; one that is a bare ingredient or a kind of food alone ("fish fillet", "pasta") is dropped (`dishOf`). Each name is matched by the same strict rule, and for a plainer one a heading that says raw, uncooked, frozen, dough, ingredient and the like does not fit unless the name says it (`fittingPlainPhotos`). Openverse allows ten searches a day without a registered client, so it is asked by the exact name only. A source that did not answer by one name is not waited for again by the next, and the whole lookup keeps its 20 seconds. The picker and the photo tools search by the exact name only.
- **No two dishes alike:** a photo that another card of the thread or another Recipe of the Household shows (`PhotoLookupStore.shownPhotos`, by its source page), or that was chosen a moment ago for a dish looked up at the same time, is tried after the other fitting ones of the same name. With no other, it is used.
- **A photo on request:** the chef, and `/mcp` clients, find a saved Recipe's photos with `find_recipe_photos` (`recipes:read`): at most six that fit the dish, or the Member's search words, leaving out those the Recipe has or had and those named in `without`. `set_recipe_photo` (`recipes:write`) takes one `PhotoRef` and the revision it is based on, never a URL, and appends a RecipeRevision in the AgentCheckpoint, so Undo brings back the earlier photo or none. `RecipePhotos` in `mcp-server` holds what these tools and the api's endpoints share: the licence and author are read from the source again, then the file is downloaded, stored and attached. A suggestion not saved yet has no such tool.
- **Trying again later:** `DishPhotos` writes each lookup to `photo_lookups` before it starts and deletes it once it is settled. When no photo was found while a source did not answer, or the lookup was cut short, `PhotoRetries` (run by `apps/api`) takes it up again after 2 minutes, 5, 20, 1 hour, 4 and 12, never sooner than a paused source allows, and gives up after six tries or a day. A lookup that every source answered with nothing is not repeated. A late photo goes on the card, and on the Recipe saved from it as a revision in the save's own AgentCheckpoint. A Recipe edited or deleted meanwhile, or given a photo by hand, is left alone and nothing is asked for it. An open web chat reads its thread again a few times while a card lacks a photo, and an open Recipe page does the same with its Recipe; a Telegram message already sent is not edited. Any photo set on a Recipe closes its open lookups and those of its card, in the transaction that sets it.
- **Source limits** are kept by `PhotoSearch`:
  - Each source's complete answer is kept for a day, by the search text trimmed and compared without case, for all Households (at most 500 of each kind). A failure is not kept, so only what failed is asked again. Kept answers and the limit of three requests at once are each process's own; pauses are shared and survive a restart (`PhotoSourcePauses`, table `photo_source_pauses`). Equal searches at the same time share the requests.
  - A 429 (or MediaWiki's `ratelimited`) is not retried. No request goes to that source before its `Retry-After`, at least 5 seconds, and the source is named as not answering. All Wikimedia hosts, previews and downloads included, are one source here, as their limit is per address.
  - At most three requests to Wikimedia are under way at once. One search by one name makes at most four: one or two Wikipedia searches, one Commons search, and one Commons query for the records of every file Wikipedia and TheMealDB named.
  - The search leaves out Openverse's Wikimedia results (`excluded_source=wikimedia`): their previews fail at Openverse's thumbnail service, and Commons is searched directly.
  - With `OPENVERSE_CLIENT_ID` and `OPENVERSE_CLIENT_SECRET` (both or neither), Openverse is asked with a client token, kept until shortly before it ends.
- **Pixabay** ([API](https://pixabay.com/api/docs/), [license](https://pixabay.com/service/license-summary/)): asked by the dish's English name a plainer name or a Member's search words, photos of food only. It weighs every word, so of a dish's name it is sent only the words a file has to name to count (`searchWords`: the core before "with", "in" and the like, or the whole name when the core is only a kind of food); words a Member types are sent as they are. A name or search in Ukrainian is not sent, since it finds nothing there, and the picker says so under its results. Without search words, the picker searches a Ukrainian Recipe by its title and the English one: the title's kept translation, or one made and kept as any title's is. It waits 4 seconds for it, then searches by the title alone and leaves the translation to finish. It receives the words and nothing about the Household.
  - The key is part of the address of requests to `pixabay.com/api/`. Those requests are never traced, no redirect is followed, and a failure keeps its code but no cause, which would hold the address.
  - A Pixabay photo counts as the dish only when its `heading` names it, by the rule for Commons files. Those that do go ahead of Openverse, wide and square ones first. The others come last, for a Member to choose from. One that Pixabay marks as AI-made or low quality, or whose heading says illustration, is never offered. `heading` and both marks are undocumented, so each may be missing: with no heading a photo is only offered.
  - Its license asks for no credit, but its API asks to say where photos are from: the photographer and the photo's page are stored and shown, the word Pixabay linking to that page, and the picker links to Pixabay above what it found there. The Telegram caption links the word too.
  - Previews and downloads come from `pixabay.com` and `cdn.pixabay.com` only, the download at most 1280 wide, and refood keeps its own copy. The limit is 100 requests a minute; a 429 pauses Pixabay until `X-RateLimit-Reset`.
  - Its terms set conditions. A change keeps each of them:
    1. Requests are cached for 24 hours. Every complete answer, a search or a photo read by `id`, is kept in Postgres (`PhotoSourceAnswers`) under a digest of the request without the key, for the API and the bot and across restarts; expired rows are deleted when the next answer is kept. A photo is asked again sooner only when its kept image address has stopped working.
    2. Wherever search results are shown, Pixabay is named and linked: the picker, a suggestion's card and page, and the Telegram caption. The chef's photo offers carry each photo's page.
    3. No permanent hotlinking. A used photo is downloaded and served by refood. No Pixabay image address is stored with a Recipe, suggestion or message, or given to a browser, Telegram or an outside client.
    4. Requests come from real people. A search runs when a Member asks for a dish or opens the picker. A suggestion asks Pixabay by a name only when Wikipedia and Commons gave no fitting photo by it, at most three searches for one dish, one a name. A later try (`PhotoRetries`) only reads kept answers, and nothing looks again for Recipes saved earlier.
    5. No mass downloads: only the photo that is used is downloaded in full.
    6. No standalone distribution: a photo is shown only as part of a Recipe or suggestion, to signed-in Members.
    7. Nothing misleading: the credit stays with the photo, and AI-made images are left out.
    8. One key per operator, from the settings, never in an image, the repository or an answer.
- **Photo previews:** the CSP lets the browser load images from the app's own origin only, which also keeps a Member's address from the sources, so the api serves each preview itself. It is named by `PhotoRef`, never by a URL. `PhotoSearch.preview` takes the address from what a search found in the last few minutes, or from the source again, fetches the small rendition through `GuardedFetch` from the preview hosts only, a few at a time, and the api re-encodes it as a small WebP that the browser keeps privately for a day.

The video pipeline keeps the behavior v1 learned in production:

1. Normalize the URL to a canonical YouTube video or Instagram `/p/` or `/reel/` form, and reject everything else (`/live/`, `/embed/`, `/share/` and `/<user>/reel/` included). A link is also found inside a message's prose.
2. Fetch metadata with `yt-dlp --dump-single-json`, anonymously: no cookies, no account, `--ignore-config`. Instagram wraps one Reel in a playlist, so a playlist with exactly one entry is flattened to it, and one with more is an unsupported source.
3. Reject live and overlong videos before downloading.
4. Download at up to 720p (the shorter side, so a portrait Reel counts as 720p at 720×1280) with `--load-info-json` from the saved metadata, which avoids a second extraction and its rate limits.
5. Collect captions, and on YouTube the uploader's own comments. Both are optional: a failure is recorded, and the import goes on.
6. Measure the file with `ffprobe`, since metadata can be missing or wrong, and apply the duration limit again.
7. Sample up to 12 frames with `ffmpeg`, limiting the **long** edge so portrait Reels are not enlarged.
8. Ask the model, in one call without tools, for the Recipe with the evidence claimed for each amount, and check every claim. The model receives the frames, or the MP4 itself where it and the provider accept one (`REFOOD_IMPORT_NATIVE_VIDEO_BYTES`, off by default), falling back to the frames when it refuses the request. There is no OCR step.

Each job works in its own scoped directory on tmpfs, removed on success, failure and interruption. Subprocess time, output size, file size and the number of concurrent jobs are all limited, and the largest file times the most concurrent jobs must fit in the tmpfs size the deployment sets: the defaults are 200 MB and 2 jobs against a 512 MB tmpfs.

| Variable | Default | Meaning |
| --- | --- | --- |
| `REFOOD_IMPORT_MAX_VIDEO_SECONDS` | 240 | Longest video, 15 to 900. |
| `REFOOD_IMPORT_MAX_VIDEO_BYTES` | 200000000 | Largest download. |
| `REFOOD_IMPORT_CONCURRENCY` | 2 | Videos processed at once. |
| `REFOOD_IMPORT_TMPFS_BYTES` | 536870912 | The tmpfs budget. Start fails unless bytes × concurrency fits. |
| `REFOOD_IMPORT_TMP_DIR` | system temp | The tmpfs mount. |
| `REFOOD_IMPORT_NATIVE_VIDEO_BYTES` | 0 | An MP4 up to this size is sent to the model itself; 0 sends sampled frames. Keep 0 with the default model too. |
| `REFOOD_YTDLP_PATH`, `REFOOD_FFMPEG_PATH`, `REFOOD_FFPROBE_PATH` | the tool's name | Executables, or sandbox wrappers. |

`ImportJobs` starts a job in a fiber it owns and returns its id. Readers subscribe by id, get the latest update first, and can leave without stopping the job; cancel interrupts it. Both check the Household. At most 20 jobs run or wait at once. A job tells an `ImportRecorder` of each update before it publishes it, so what a reader saw is already stored; `packages/mcp-server` supplies the recorder.

`node packages/importer/src/probe.ts <URL>` is an opt-in check against one public video: it runs steps 1 to 7 with the real tools and prints counts and sizes only. It needs `yt-dlp`, `deno`, `ffmpeg` and `ffprobe` on `PATH`.

#### Sandboxing tools and fetches

- **The guarded fetcher**, `GuardedFetch`, is owned by `packages/importer`. `apps/api` imports it from there for CIMD documents, as the import matrix allows, so pages, images and client metadata all go through the same code. It resolves the name, checks every address, then connects to the checked address itself and sends the original Host and SNI, so a second DNS answer cannot point it somewhere else. Redirects repeat the whole check. A caller that knows where its file lives, such as the photo finder, limits the hosts too, checked before each hop connects. Public addresses that lead back to the deployment itself, such as the host's own public IPs, are listed in `REFOOD_FETCH_DENY` and refused like private ones, so a page cannot reach what listens on the host's public interface.
- **`yt-dlp`** runs with `--use-extractors youtube,instagram`, so a URL that slipped past normalization cannot reach the generic extractor, plus `--ignore-config`, no cookies, and `--` before the URL. It downloads one video stream, so it merges nothing.
- **`ffmpeg` and `ffprobe`** read untrusted files with `-protocol_whitelist file,pipe` and a forced demuxer (`mov` for MP4, `matroska` for WebM and MKV). Any other file is refused, so a playlist or a concat script is never followed.
- **The code also enforces,** for all three: a bare environment (`PATH`, and the job directory as `HOME`, `TMPDIR` and cache), so no secret of the app reaches them; a timeout and a stdout limit per call; a process group of their own, killed on timeout, failure or interruption; and stderr classified into a reason, never logged.
- **The deployment must enforce the rest** (#25), in a sandbox container apart from `apps/bot` and the parts of `apps/api` that reach Postgres and Authelia:

| Limit | Mechanism |
| --- | --- |
| Public addresses only for `yt-dlp` | The sandbox network's egress rules refuse private, link-local and metadata ranges. |
| No network for `ffmpeg` and `ffprobe` | A wrapper set as `REFOOD_FFMPEG_PATH` and `REFOOD_FFPROBE_PATH` that drops the network namespace. |
| Read-only filesystem except the job directory | `read_only: true`, with a tmpfs mounted at `REFOOD_IMPORT_TMP_DIR`. |
| Memory | The container's memory limit, covering the tmpfs, the frames and, when enabled, one native video per job. |
| No privileges | Non-root user, all capabilities dropped, `no-new-privileges`. |

#### Confidence of imported amounts

The model's evidence is itself model output, so it is checked before it counts.

- `FromSource` is given only when the quoted span is found, on word boundaries and after normalizing case, whitespace and decimal commas, in the text collected from that same source: page text, captions, the transcript (a platform's auto-generated captions, fetched with the other captions), uploader comments or pasted text. The quoted span must hold exactly one amount, which is the claimed number with the claimed unit written after it (a piece may have no unit), and must name the ingredient. Anything else is `Estimated`.
- `FromFrame` covers amounts read from a video frame or a photo, which cannot be checked against text. It is shown like an estimate, with the frame or photo it came from.
- An amount stated in a page's JSON-LD or typed by a Member carries no confidence value.

### `packages/mcp-server`

The one tool surface, over Streamable HTTP, targeting the MCP specification dated 2026-07-28, which is pinned and changed only by a pull request that reviews the new version. That version is stateless and closing the response stream cancels the request, so long work such as a video import returns an ImportJob handle at once and reports progress through it, never inside the tool call.

- The planning calls that `apps/api` and the tools share: the week, its slots and copies, ShoppingList generation and edits, the Pantry, Silpo matching and cart sync, and undo. They take the caller's `PlanningStore` and write through the ambient `ChangeContext`. In `apps/api`, each planning write is an AgentCheckpoint of its own, so the Member can undo it.
- Tools and resources for Recipes, RecipeRevisions, AgentCheckpoints, WeeklyPlans, ShoppingLists, the Household with its KitchenNotes, ImportJobs, and the safe part of Silpo.
- Every handler runs with a caller: Member, Household and scopes. Outside clients get it from their access token; the built-in agent gets it from the signed-in Member.
- Mutating tools write through the ambient `ChangeContext`, which carries the author and the open AgentCheckpoint.
- Tool errors are written for a model to act on and contain no internals.
- Both ways in go through one registry, `McpTools`. The agent holds a `turn` open across calls, which share one AgentCheckpoint and one untrusted mark; each outside call is a session of its own. A checkpoint is opened by the first write, so reading records none, and a turn's `recorded` names it only when it holds a change to undo.
- `set_meal_slot` counts as destructive when it empties a planned meal or puts another Recipe in its place. `import_recipe_from_url` is refused in a marked turn, because injected text could choose a URL that carries Household data out; outside clients need only the `import` scope for it.
- A tool result can carry **cards** beside its content: typed `ToolCard` values built from domain values, which the chat draws and the model never reads. A cart change card names a product when Silpo has already answered with it in this process. A `Proposal` card, drawn nowhere either, keeps a change that waits for the Member's tap with its message, so that a reload or another device offers it (`waitingProposals` in `domain`). A tap claims the card before the tool runs, so it is applied once; a failed call releases it. A cart proposal that a later message's cart change or cart proposal overtook is not offered. A `CartNames` card is drawn nowhere: it keeps the names of the cart's products with the chat, for a confirm button to use. The names add up over a turn. A refused `silpo_sync_cart` call answers with a `CartNames` card of every product it lists, which goes out before the proposal, so the web app and the bot can name it whatever became of the search's cards; when a product has no name, nothing is proposed and the model is told to search for it. The tools that read or write the plan answer each day with its weekday and date in words, in the Member's language (English for an outside client), beside the machine value, so no model works a date out; the chat's prompt carries the same words for every day of this week and next. Today, and so this week, is the date in `Europe/Kyiv` (`todayAt` in `domain`): a Household has no time zone of its own, and the web app marks the reader's local day. A result can also name the dishes a call changed (`DishChange`), which `ToolFinished` carries to the chat for the list beside Undo.
- The media store (`MediaStore`) lives here, so the api, the bot and `DishPhotos` keep images the same way. `DishPhotos` searches the importer's photo sources for a dish, takes the first of three fitting files, those not already shown first, that downloads, decodes and is not mostly border, keeps it for the Household with its credit, and answers none otherwise, within 20 seconds; what a busy source cut short is tried again later. A found photo, offered or searched, is stored without the plain white or black bands along its edges (`trimBands`), which a plain background is not; one that would lose more than a quarter of its area gives way to the next file, or is kept whole when someone chose it. A Member's own picture is never cut.
- `silpo_search_products` takes up to 30 queries, which go to Silpo in one request, and answers each with a few short offers (four by default), since every later step of the turn reads them again. The server remembers each Member's answers, so a cart card can name a product and a write carries its company and branch without the model repeating them.
- Every line of `silpo_get_cart` carries its title, unit and pack size. Silpo looks nothing up by id and publishes no shape for its cart, so the names come, in this order, from this process's searches, from the products the Member's chat cards have shown (`ShownProductRepository`, which survives a restart), from a search by the article code where the cart gives one, and from the bare name where it gives one. A line none of these names is answered as `unnamed`.
- `silpo_compare_cart_with_plan` does the chef's adding up: the meals of a range of days at their planned servings, one food under all its names (the reference foods), less the Pantry, against the cart. It answers what is missing, too little, surplus and not comparable, and the exact `silpo_sync_cart` input that takes out only the surplus. A product is matched to a food by its title, which must begin with a word of the food's name; the chef can state a match the titles do not show.
- `silpo_sync_cart` only raises by default (`mode: "fill"`): a product ends with the larger of what the cart holds and what was asked, and one product named twice adds up. Lowering and removing take `mode: "set"`, which is destructive.
- **Chat photos** go through the same store, at `chats/<photoId>.webp` with a thumbnail: the format is sniffed (JPEG, PNG or WebP), bytes and pixels are limited before decoding, and a fresh WebP of at most 2048 px is written, so no metadata survives. `keepChatPhoto`, `deleteChatPhotos` and `sweepChatPhotos` (`media/ChatPhotos.ts`) keep files and records together, and one Member has at most 40 photos waiting for a message.
- `import_recipe_from_photo` starts the photo import from a photo the caller can see. The chat offers it as a button.
- A `silpo_sync_cart` cut off part way (the client disconnects) still reads the cart and records what landed. If that read fails, it records every planned change, which undo applies only to products still holding the planned quantity.
- `/mcp` also answers clients that still `initialize` a 2025-11-25 session. Every request is authenticated on its own, whichever version it speaks. A Member without a Household gets 403, not 401.
- A Recipe does not yet record whether it was imported, so every result carrying stored Recipe text marks the turn.
- The app supplies `McpAuthenticator` (its tokens). `apps/api` and `apps/bot` each hold the tool surface and `ImportJobs`, described next, over the same database.
- `Live.ts` holds the live parts behind the surface that both apps compose the same way: the importer, the Food.com catalogue and the Silpo client.

`ImportJobs` runs the jobs of `packages/importer` and stores each stage, the draft and the finished Recipe's id in Postgres:

- An import a Member starts in the app or in refood's chat (a tool call in a turn, or a proposal they tap) saves its Recipe itself when it completes, also after the turn has ended. That is the Member's own import, so it records no AgentCheckpoint. An import an outside client starts over `/mcp` keeps its draft, which the client reads and saves with `create_recipe`. The choice is made where the tool session is made, so no tool argument can change it.
- A job saves one Recipe at most, however often its end is reported: the Recipe and the job's `Completed` stage commit in one transaction.
- A source without servings ends in `NeedsInput`. The Member supplies the number, and the kept draft becomes the Recipe without reading the source again.
- Jobs live in the process that started them, and each is stored with its owner, `api` or `bot` (`ImportJobs.layerFor`). When a process starts, it ends the jobs an earlier run of the same process left unfinished as `Failed` with `cancelled`, so none looks as if it were still running, and leaves the other's alone. This is why only one api and one bot may run on a database. A process reads another's job from the database: it sees the stage last saved but not the later ones as they happen, and cancelling it records `cancelled`, so its result is discarded.

### `packages/agent`

The built-in agent, which calls `packages/mcp-server` in process: each turn is one `McpTools.turn`. A turn is a `Stream` of `AgentEvent` (declared in `domain`, so the web app can read it) that ends in `Done` or `Failed`.

- The model is a swappable `LanguageModel` layer, chosen by `Config`. The default is `kimi-k3.2-flash` on OpenCode Go (it reads pictures and video), which expects the app's own `User-Agent` and a stable `x-opencode-session` for each thread, used for routing and prompt caching. The session value is the thread's id, which is a random UUID stored with it. `ModelProvider` is the one model layer, shared with the translator and the importer, and reads the `MODEL_*` variables. The primary endpoint is asked for a `low` `reasoning_effort`: at the default model's own effort it thought for over a minute before the first Recipe. `MODEL_REASONING_EFFORT` sets another level for both endpoints, or `default` to send none to either; unset, the fallback is sent none, since it may not take the field.
- OpenCode Go is a subscription meant for coding agents, with a monthly allowance and 5-hour and weekly caps. Before it is the production default, its terms are checked for this kind of use. The fallback is any OpenAI-compatible pay-as-you-go endpoint behind the same `LanguageModel` layer, chosen by `Config`, serving the same model or one tested to match it in Ukrainian. It takes over automatically when Go answers that its quota or rate limit is spent; a server error or a silent endpoint is retried, and in a chat turn the second attempt described below goes to the fallback; which endpoint and model it is, and whether it is enabled, are configuration, not code. Each Household has a daily model budget, so one Household cannot use up the allowance for the others (not built yet).
- Each model call of a turn is watched while it streams (`ModelStep`). A call that sends nothing for 30 seconds, shows the Member nothing for 100 seconds, breaks down, ends without an answer or uses its output limit up without showing anything is asked once more, from the fallback model when one is set. It is never asked again once it showed text or a card, so nothing appears or happens twice; its other tools run only after it has ended. One call is limited to 3 minutes.
- A provider may stop sending once an answer is written, with only keep-alive comments: 4 seconds after its last whole tool call with none open, or 8 after text that ends a sentence, the stream is closed and the step ends with what arrived, its tokens estimated.
- A phrase repeated many times in a row, in text, reasoning or tool arguments, ends the call (`Repetition`). What came before is kept, stored and put into later prompts; the turn ends normally when that was a finished answer. The few repeats already streamed stay on screen until the thread is read again.
- Calls of one step that only read run side by side, four at once; their results and cards keep the order asked. A call that changes something runs alone, after all that was asked before it.
- **No turn ends in a limit error.** A turn is limited to 60 model calls, 250 tool calls, 2 million tokens and 20 minutes (`TurnBudget`). The step that would be the last one, because of any of these, is asked without tools (`tool_choice: none`) to say what is missing, what was done and that "continue" goes on; 4 of the 20 minutes are kept for it. Calls that would pass the tool call limit are answered "not run". When that step says nothing or fails, or a step runs past the time, refood writes those words itself. The Telegram bot waits longer for a turn than the turn's own limit.
- The texts of a turn's steps are separate paragraphs. After a refused Recipe, the next step's text is held back and dropped when that step calls tools again, so the chef's talk about corrections is not shown.
- Culinary, Ukrainian cooking, macro, meal-prep, Silpo and import skills are structured prompt modules, loaded when a turn needs them.
- Chat threads belong to one Member, who can share a thread with the Household and stop sharing it. The owner can delete one.
- **Photos.** A message carries up to four, named by id, with or without words. Each costs about a thousand input tokens in every model call that holds it, so a turn shows the model the photos of the newest message that has any (`photoMessage` in `PromptAssembly`): this message's, and otherwise the newest earlier one within the history read. Older messages only say that they had photos. A turn whose sent photo cannot be read ends as `photoGone` without asking the model.
- KitchenNotes shape every turn, and Members can read and delete them in Profile and change them by telling the chef. Because they reach every later turn for the whole Household, the agent creates or changes a KitchenNote only when the Member's own message in that turn asks for it, never on the strength of a tool result or imported content, and never in a marked turn (below). Code checks the first part: the note's text must be whole sentences of the Member's message, none of them a question, leaving out only a greeting or "remember that", so it cannot drop a negation, a condition or an exception. Each new or changed note is shown in the chat with Undo.
- Each mutating turn records one AgentCheckpoint. An answer that is blocked, or is still cut off or empty after the second attempt described below, ends the turn as `replyIncomplete`, and none of its tool calls run. A turn that fails logs its reason and thread id with the tags, codes and HTTP status along the chain of causes (`diagnose`), and leaves out every message and body, since a provider may repeat the prompt in them.

#### Two engines

`REFOOD_CHEF_ENGINE` chooses what runs the steps of a chat turn, behind one seam (`Engine.ts`). Both engines are given the same turn: its prompt, tools, limits and stream of `AgentEvent`. Each calls a tool only through that turn, so marked turns, confirm-tap proposals, checkpoints, Undo and cards work the same. Only chat turns move; translation, product matching, food estimates and imports stay on the `MODEL_*` endpoint.

- `opencode`, the default, is refood's own Effect loop over the `MODEL_*` endpoint, which the bullets above describe.
- `claude-agent-sdk` answers through the Claude Agent SDK, which runs a Claude Code process for each answer, against Anthropic or an Anthropic-compatible gateway (`REFOOD_CLAUDE_*`).
  - The process has none of Claude Code's built-in tools (`tools: []`), reads no settings or instructions from disk (`settingSources: []`), keeps no session and works in empty temporary directories that are removed with the turn. Its environment is built from nothing, so no secret of the server but the Claude key reaches it. A session that offers a tool that is not refood's is not used.
  - refood's tools reach it through an MCP server inside the agent's process. None of them orders or pays ([ADR 0004](adr/0004-silpo-no-checkout-guardrail.md)).
  - PostgreSQL stays the record of a chat: each turn sends the earlier messages as data.
  - The turn limits above apply, and the calls of one model call run together or not at all. Claude Code retries a failed request twice; the second attempt described above is the `opencode` engine's alone.
  - When Claude cannot answer (no key or a refused one, a spent allowance or rate limit, a breakdown or silence, or four answers already running in the process), the Member is told in a sentence, with when the limit returns if known, and the `opencode` engine finishes the turn, knowing what Claude already did.

#### Strict tool schemas

The provider is asked to hold a model to a tool's schema (`strict`) only where the schema allows it: every object requires all of its keys and admits no other (`strictModeHolds`). A model held to a schema writes keys in the order it lists them, so with a key that may be left out it can skip past it, be unable to write it, and make another up. Every object is closed, as no tool reads an unknown key. A tool with an optional key, such as `suggest_recipe` or `update_recipe`, is sent without `strict`; its input is parsed all the same, and outside clients may still leave the key out.

#### Stopped and cut answers

The `api` learns of a Member's Stop only as a closed response stream, the same as a lost connection, so both are treated as one: a turn that did not finish is over, and the chef takes its request up again only when a later message asks, as "go on" does. A turn that failed counts too. After a lost connection the Member is shown the failure with Retry, which sends the request anew; resuming it unasked could repeat a change that already happened.

This is read from the stored conversation. A request with no reply is followed in the prompt by a note that none was given. A reply stored by an unfinished turn ends in ` …`, or has no words when only cards were shown, and gets a note that it was cut short. The notes stand in the chef's own turns, never in the Member's, and the chef's instructions say to do only what the newest message asks. A finished answer always has words: where the model wrote none, the runtime adds a short sentence in the app's language.

#### The Pantry

- **Foods are named, not numbered.** `get_pantry` and `update_pantry` (`mcp-server`, scopes `plan:read` and `plan:write`, offered to outside clients too) take `NamedPantryChange`s: the four `PantryChange`s with a name, and a place when two items share it, in the place of an id and a version. A model copies a name far more reliably than a UUID, and a version it read earlier may be stale. `resolvePantryChanges` (pure, in `domain`) turns them into `PantryChange`s over the items read under the Pantry's lock, so nothing is ever stale. Only a name of the same words, in any of their forms, resolves (an item of exactly that name first): one that merely shares a word is answered with the near names, and one in two places asks for the place. One refusal refuses the whole call. A `Use` may name a share (`half`, `third`, `quarter`) in place of an amount; code works it out from what the item holds, rounded like a converted amount, and refuses it for a food kept without an amount (`PantryShareUnknown`).
- **A shape a small model can write.** A change is sent strict ([Strict tool schemas](#strict-tool-schemas)): every key of it is required, `null` for what was not said, and a refused call names every wrong field and shows a correct one. Outside clients send every key too.
- **A food is written once.** Within one turn or `tell` run, any further change of a food an earlier call wrote is refused (`rewrittenPantryFoods`), so nothing counts twice or is second-guessed. `tell` hears one message, so after a call that wrote, it accepts a further change only of a food the message names (`namesFood`, in any of the forms `FoodWords` knows; a word already standing for a recorded food does not count again). So a food nobody spoke of cannot be touched, while one the first call left out can still be recorded: the result of a call says what was recorded and asks for the rest only. Words the model writes after a call refused this way are dropped. A chat turn has no such guard, since "yes, do it" names nothing.
- **A part left out is said.** Only for `tell`, and only after a call that wrote, code splits the message at sentence ends, semicolons and line breaks (not at a decimal or an abbreviation) and takes the parts that name no recorded food (`leftOutParts`, in `domain`). The result of the call quotes them and asks the model to record them or say why not. If the chef ends the run with nothing to say, the answer's `words` quote each part that surely speaks of food: one, other than a question, that names a food the Pantry already held, or gives an amount with a unit. Any other part, such as thanks, is passed over in silence, as is a new food named without an amount. When no part names a recorded food, as in a message of one sentence, nothing is taken to be left out.
- **What the chef knows.** Every turn's context lists the Pantry by place, at most 120 items, and says how many more there are. The names are between the quote markers. Neither tool marks the turn, since every turn already holds these names and a mark would stay on the thread for good.
- **Emptying much at once.** Removing or emptying what the Member named is an ordinary change. A call that removes or empties more than 10 items is destructive: refused in a marked turn and without `refood:destructive`, and in any chat turn the agent turns it into a proposal the Member taps.
- **The card** `Pantry` shows what a call changed, each item before and after, or what `get_pantry` found, by place.
- **Plain words without a chat** (`PantryTeller`, `POST /api/pantry/tell`). One short run of the model with the two Pantry tools and nothing else, under tighter limits than a chat turn (4 steps, 45 seconds). It reads and saves no thread, so each message stands alone. It answers with what changed and the checkpoint, or with the chef's short question or remark. A run that fails after a change still answers with the change, so it can be undone; one that fails before any answers `PantryChefUnavailable`. A run that was refused and changed nothing, or ran out of steps, says that it did not work. A call that would need the Member's confirmation is refused, since there is nothing to tap.

#### Cards and suggestions

A turn emits `Card` events beside its text. A card sent again under the same id replaces the earlier one, as when its photo arrives after it. The cards are `Suggestion`, `Recipe`, `RecipeList`, `WeeklyPlan`, `ShoppingList`, `Products`, `CartChange`, `KitchenNote`, `ImportJob` and `Pantry`, and each carries what it shows, so a client draws it without another call.

- `suggest_recipe` is the chat's own tool, unknown to outside clients. The model calls it once per dish with a whole Recipe, and nothing is saved. The card is shown as soon as that call's arguments have arrived whole, while the model is still writing the next one.
- The chef writes a new Recipe only as a suggestion: `create_recipe` is offered to outside clients, not to it. It saves one with `save_suggestion`, by the card's id, which `suggest_recipe` answers and later turns are told with the dishes shown. The tool is in `mcp-server`, is not listed on `/mcp`, takes only cards of the turn's thread, and answers the `recipeId`. The clients get a `SuggestionSaved` event and mark the card where it stands. A marked turn proposes the save instead.
- While a cart is being filled, a `Progress` event says how many of the products searched for in this turn are in it; the web chat and the bot show it until the answer starts.
- While a Recipe is being written, by `suggest_recipe`, a `Writing` event carries its title as soon as that string of the streamed arguments is closed, under the id its card will take. A refused one written again keeps the id. It is not stored, and Telegram ignores it.
- Before a suggestion is checked, what our own rules settle is put right (`SuggestionRepair`): null or empty optional fields and unknown keys, numbers written as text, unit spellings and spoons, cups and pinches of known ingredients, an amount a step left out that the others determine, a list a rounding away from its steps (a tenth, or for small amounts up to 1 g or ml and a quarter), one ingredient listed twice, later steps that name the whole amount again (only the first is counted), water a step pours in, a step's ingredients written under `ingredients`, by `name` or as bare words, and times shorter than their parts. Nothing that needs a guess is repaired.
- The photo is looked up beside the turn and never delays the card. A turn waits a bounded time for lookups still running before it ends.
- A reply shows what it changed, not what the chef read on the way. A card from a read-only tool is held until the answer is complete, so it never appears and then vanishes. It is dropped when a change succeeded or a dish was suggested, and shown when the turn only looked things up, also one whose change failed. A stopped turn keeps only what was shown.
- Clients draw a reply's product searches as one card with a part for each query (one offer each once there are more than six), and leave them out beside a cart change, which covers replies stored earlier (`drawnCards` in `domain`).
- A cart change gives each quantity its unit, kg or pieces, when refood has seen the product.
- Later turns are told briefly which suggestions a reply showed, so the chef can talk about them again. The cards themselves are not sent back to the model.
- Text around the cards is a sentence or two; the Recipe is not repeated in Markdown.
- After a result that shows a list as a card (saved Recipes, the plan, the ShoppingList, products, a cart change), the runtime adds a short note to what the model reads: the Member sees every item, so write one or two sentences and no list. For saved Recipes it states the count, and the card holds all of them.
- Asking to see something never writes: with nothing there the chef says so and offers to make it. `pnpm chef:eval` counts this, the short text beside a card and the dates, over an in-memory kitchen with the real plan and Recipe-list tools.

#### The chef's standard

`chefStandardProblems` in `domain` is the check on every Recipe the chef suggests or saves in chat: a description, the three times, equipment and storage are filled in; every ingredient has an amount in pieces, g or ml; every ingredient is used by a step, unless it is marked optional, and every step's uses add up to the list; and every step has a title, its time, what goes in and how to tell it is done. A refusal goes back to the model, naming the dish, and it corrects that one within the turn. The log records which rules refused, by name and count. Imports, Members' own Recipes, `update_recipe` and outside MCP clients are not held to it.

#### Untrusted content in turns

Imported content is data in every turn, not only during extraction. Recipe text, captions, transcripts, comments, translations, ImportJob results and anything else that came from outside the Household reach the model wrapped as quoted data, with a fixed marker the prompt modules explain, and never as instructions.

- **Code marks the turn, not the model.** A turn is marked the moment any of its context or any tool result carries imported content: prompt assembly marks it when the prompt holds some, and every tool whose result can hold imported content (reading a Recipe from outside, an ImportJob result, a translation, a catalogue match, a Silpo product search, reading the cart) says so in its result type, which marks the turn when the result arrives mid-turn. A mark is never removed within the turn.
- **A Recipe knows where its words came from.** Each RecipeRevision keeps an origin (`recipe_revisions.origin`): `member` for a Member's own edit in the app, `chef` for the chef in an unmarked turn, and `outside` for an import, an outside MCP client, or the chef in a marked turn. The writer says which through `ChangeContext.origin`. A new revision is never cleaner than the one it follows, so a Member's later edit leaves an outside Recipe outside, and Undo and restoring a revision keep the current origin. A saved suggestion is `chef` when the reply that showed its card held nothing from outside, and `outside` otherwise, or when the chef saves it in a marked turn. A revision kept before origins were has none and counts as `outside`, unless its Recipe's only checkpoints are its save from a card of an unmarked reply (migration `0018`). Listing, reading, restoring or listing the revisions of Recipes marks the turn only when one of them is `outside`. What a tool answers of a Recipe's photo is only whether it has one, since its credit and page are a photo source's own words.
- In a marked turn, `mcp-server` refuses destructive tools (deleting a Recipe, clearing a WeeklyPlan, removing items from the cart) KitchenNote writes and the chef's save of a suggestion outright, whatever the Member's message said. A chat message keeps whether it can hold imported content, so a later turn that reads it is marked too. The agent proposes the change instead, and the Member applies it with a structured action, a button in the web app or the bot, which runs it as a new call outside the marked turn and records its own AgentCheckpoint. The chef reads that a button under its answer does the change (`awaitsTap` in `agent`), and says in a sentence that it waits for a tap. A later turn reads, after each reply that left a button, whether the Member tapped it, as refood's own note outside any quoting.
- In an unmarked turn the model sees only the Member's own messages and the Household's own data, so the rule "the Member's own message asks for it" has no outside text to be steered by.
- **Photos are outside content**, so a turn that looks at one is marked. What is in it is also a guess until a Member agrees, so `photoRefusal` holds more: in the turn that receives photos, every tool that changes something waits, and while an earlier photo is still read, so do the Pantry and the cart (`heldAfterPhoto`). A tool the web app can name on a button (`proposable`) becomes a proposal; the others are refused until the Member asks in a message without a photo.
- **Outside MCP clients are not marked.** The server can't see where an outside client's turn begins, so it can't tell that a client read an imported Recipe before calling a destructive tool. For them the destructive tools and KitchenNote writes need a scope of their own, `refood:destructive`, which the consent screen offers unticked, and they carry MCP's `destructiveHint` annotation so a client asks the Member before calling one. Each such call is its own checkpoint, so Undo covers it.
- Undo stays the safety net, but it only helps when a Member notices, so these rules come first.

### `packages/ui`

Theme tokens (Light, Dark, Pretty Pink, Midnight Pink), one icon set (Phosphor or Lucide), Motion spring primitives, and components that receive their text from the caller's `en` or `uk` dictionary. Components take domain values and callbacks, and never fetch.

The font is Fixel: its Text design (weights 400 to 600) everywhere, and its Display design (700) for the `title` and `display` text styles. `src/fonts/` holds WOFF2 subsets per script (Latin, Latin Extended, Cyrillic with ₴) and the OFL licence, `src/fonts.css` declares them with fallback faces of the same metrics, and `fonts/build.py` rebuilds the files from the upstream variable font. The build changes the font in one respect: tabular digits have a plain zero and one width.

### `apps/api`

A thin Effect `HttpApi` server and the main entry point for composition.

- Web sessions through Authelia OIDC, and Household invites. An invite is single use, expires after 7 days, and can be revoked. After signing in, the invitee sees a confirm page that names the Household and the Member who invited them, and joins only by confirming there.
- The OAuth 2.1 authorization server for MCP, `/mcp` itself, and personal tokens.
- Chat, Ask Chef and import progress over SSE. The streams are part of the `HttpApi` contract, carry one JSON element per event, send a comment every 15 seconds, and end with a terminal element. A turn lives as long as its response: when the browser goes away, the turn is interrupted, what was said is kept, and its AgentCheckpoint is closed.
- Ask Chef answers from the RecipeRevision and step on screen, scaled to the chosen servings, and the allergies and dislikes of the Household. It is one model call without tools, stores nothing, and gets no body measurements.
- A Member's SilpoConnection: status, connecting, sharing and disconnecting, with the callback at `/silpo/callback` and, when `SILPO_CLIENT_METADATA_URL` is on this origin, the client metadata document.
- The Pantry: `GET /api/pantry` lists it by place and name, and `POST /api/pantry/changes` applies 1 to 100 changes all or nothing, as one AgentCheckpoint, answering with the items, what changed and the checkpoint. `POST /api/pantry/tell` does the same from a sentence of at most 500 characters ([The Pantry](#the-pantry)).
- KitchenNotes: `GET /api/kitchen-notes` lists the Household's, newest first, and `DELETE /api/kitchen-notes/:id?version=` soft-deletes one as one AgentCheckpoint. Notes are written and edited only by `update_kitchen_notes`, from the chef or an MCP client.
- `POST /api/shopping-lists/:id/pantry` puts reviewed bought lines into the Pantry and marks them, as one AgentCheckpoint, list first. A marked line is left out the next time, and undo restores both.
- Profile pictures: upload and removal for the signed-in Member, and serving to their Household ([Profile pictures](#profile-pictures)).
- `GET` and `PATCH /api/whats-new`: the signed-in Member's own seen mark in the list of what changed, and their switch ([What's new](#whats-new)). Neither takes a Member's id.
- Chat photos: `POST /api/chat/photos` takes one upload and answers its id, a turn names ids, `GET /media/chat/:id[/thumbnail]` serves one to whoever can read its message (its uploader alone before it is sent), and `DELETE /api/chat/threads/:id` deletes a chat with its files. Photos never sent are removed after a day, by the sweep that runs with the purge job, which also deletes every file no record names.
- The purge job and the sweep of unused profile pictures, as the api starts and every 6 hours after.
- The background job that estimates unknown foods ([Food facts](#packagesdomain)), and `GET /api/foods/estimates`, the estimates of the foods in the Recipes the Member can see.
- Two parts are optional. Without `SILPO_TOKEN_KEYS` Silpo is off, and without `REFOOD_CATALOGUE_PATH` imports go ungrounded. Once set, they must be valid, or the api does not start.
- `POST /api/chat/cards/:cardId/save` saves a suggestion as its card shows it, without asking the model, and answers with the Recipe and the checkpoint that undoes the save. A card the Member cannot see, or that is no suggestion, is `SuggestionNotFound`.
- Uploaded and imported images, re-encoded to WebP, stripped of metadata, stored on a local volume, and served with an access check.

### `apps/bot`

A thin Telegram shell and the second entry point.

- A Member links Telegram by opening a one-time link and signing in to Authelia in the browser. The link carries a random, single-use token that expires after 10 minutes and is bound to the Telegram **user id** that asked for it, not to the chat. After sign-in, a confirm page in `apps/api` (`/telegram/link/:token`) names the Telegram account and the access it gets, and the link is made only when the Member confirms there. This stops someone from sending their own link to a Member and getting their Telegram tied to that Member's account. The bot sends the link to the sender's private chat only, since another person in a group could open it and tie their account to the sender's Telegram. `GET` and `DELETE /api/telegram/links` list and remove a Member's links for Profile, and `/unlink` removes one from the chat. The reverse proxy must not log the path of the confirm page, which holds the token.
- Updates are parsed into a `Command` union by a pure router. Long polling also delivers what waited while the bot was down, which is answered like anything else unless the message is over 24 hours old.
- In a private chat with Telegram's threads mode on, each thread is a conversation of its own: its messages carry `message_thread_id`, and the reply, the streamed edits, the buttons and "typing" stay in it. `/reset` starts that thread's conversation over.
- No private message from someone unlinked is met with silence: each gets how to link in their language, with a button that links and one that opens Connections in the app (`/profile`). Telegram's service messages, such as the note that a thread was opened, are not messages from a person and get nothing.
- One fiber per chat and thread keeps messages in order while chats run side by side, with bounded queues. `/reset` and `/unlink` interrupt the sender's running work. Buttons run beside the chat, so Undo does not wait for an import.
- A private chat talks to the same `AgentRuntime`, tool surface, stores and Household context as the web app, with Undo on a turn that changed something and a button to apply what a marked turn proposed. The status message fills with the answer as it is written. Links and photos import with a status message that is edited in place; a finished import is saved as a Recipe with its own AgentCheckpoint.
- Cards are formatted for Telegram. Short ones are appended to the reply. A Recipe or a suggestion follows it as its photo, with the credit in the caption, and as many messages as its ingredients and numbered steps need, split between lines. A suggestion has a Save button, which saves it through the same `SuggestionStore` and offers Undo. The bot keeps and reads photos on the media volume it shares with `apps/api` (`REFOOD_MEDIA_DIR`).
- Groups answer only when addressed. A group command acts as the sender's own linked Member, and an unlinked sender is refused. A group question goes to a culinary assistant that is handed the question and nothing else: no Member, no Household and no tools. A group import replies with the card of the public source.
- `GET /healthz` answers 503 once long polling has failed several times in a row or been silent for three minutes. SIGTERM interrupts running jobs, which end their status messages.

### `apps/web`

A PWA: Vite, React 19, TanStack Router, Tailwind v4 and `motion/react`, in English and Ukrainian, with its own layouts for a phone and for a desktop. It has five tabs, along the bottom on a phone and in a sidebar on a desktop, where the screen beside it is one rounded pane. A phone's Recipe and suggestion pages have their own dock in place of the tabs:

- **Chat:** agent threads, with Undo on each mutating turn. A + menu adds photos (camera on a touch device, library) or a recipe's link; photos are also pasted, or dropped on a desktop. The browser makes each smaller (longest side 1600 px, JPEG) before it uploads on send, and a draft keeps them, as long as the page lasts, until the message is on its way.
- **Recipes:** the library, import, and the fullscreen CookingSession with Wake Lock, step timers inline, a servings scaler and Ask Chef.
- **Weekly Plan:** MealSlots, a batch-prep tray, and the Silpo shopping drawer.
- **Pantry:** what the Household has at home by place, with search, amounts stepped in place, staple levels, and a bar for telling the chef in plain words.
- **Profile:** language, theme, Household, KitchenNotes (listed and deleted), SilpoConnection, and connected MCP clients.

How it is put together:

- **One runtime.** `src/main.tsx` builds the only `ManagedRuntime`, over `WebApi`: the client `HttpApiClient` derives from the `RefoodApi` contract, with transport and decoding failures mapped to `ApiUnavailable`. Views receive a `Run` function through context and use hooks (`useRemote`) over the Effect values in `calls`; nothing fetches directly, and tests hand the same views a runtime over a fake `WebApi`.
- **Phone and desktop.** `src/app/layout.tsx` alone decides which is on screen (desktop from 64rem). A screen keeps its data and state in one hook (`useChatView`, `usePlanView`, `useLibrary`, `useDetail`, `useCooking`) and its content in shared parts, and arranges them in two files, `…Phone.tsx` and `…Desktop.tsx`. A desktop screen is a toolbar over columns that scroll by themselves; the window does not scroll. The panel beside a chat shows the week, or a Recipe the chef proposes to change; never one a card in the thread already shows. It stays closed, unless the Member opens it, while the week is empty and there is no such Recipe. Under `OverlayLayout`, `packages/ui`'s `Sheet` becomes a dialog or a side panel, and `data-density="compact"` (a desktop with a fine pointer) makes its controls smaller, so a wide touch screen keeps 44px targets.
- **Installing.** `src/features/install/store.ts` is made in `main.tsx` before the app renders, so an early `beforeinstallprompt` is caught and the browser's own bar held back. A signed-in Member on a touch phone sees one card above the tab bar (`InstallCard.tsx`, not on Profile or a Recipe's page, and only at a quiet moment, on a visit that has nothing to say about an update), which takes room of its own (`--card-room`) as a notice does. "Not now", or a no in the browser's dialog, keeps it away for 30 days; installed, never again. The answer is the device's, in `localStorage`. Profile has a row whenever the browser offers. Chrome's install criteria ask for no service worker, and there is none.
- **What's new.** `src/features/whatsNew`, described under [What's new](#whats-new). `src/app/useQuietMoment.ts` is the one rule for putting something in front of a Member unasked: no reply streaming, no Cooking Mode, no open sheet or dialog, nobody in a text field. The install card, the dialog and the update notice all use it.
- **Moves between screens.** `src/app/transitions/` gives each navigation a View Transition type (`moves.ts`), which `transitions.css` draws with the durations in `packages/ui`; typed transitions come through the router, so a browser without them changes screens at once, and one that has already drawn its own back gesture is left alone. Names are given only while such a move runs, to the Recipe's page and to the pressed card (`travel.ts`, which also scrolls that card back where it was). Both ends must be on screen at once, so the signed-in shell keeps what was shown (`kept.tsx`): the library's Recipes, and enough of each opened Recipe to draw its page while it is read. Both belong to one Member of one Household. A saved Recipe opened from a chat card leads back to that chat. A planned dish is a link that carries its servings and week in the address (`?servings=&plan=`), through Cooking Mode and back, so the page opens at those servings and its way back returns to that week and place; the weeks already read are kept (`kept.tsx`) so the dish is on screen to scroll to. A page swaps in the read Recipe only after the move ends, because a browser drops a transition whose elements are replaced. A browser gives a press made during a transition to the document, so `running.ts` ends the move and passes the press on. Steps of Cooking Mode are not navigations; `motion` turns them.
- **Session.** `GET /api/auth/me` decides between the sign-in screen and the app. Signing in is a plain `GET` form to the api's `/auth/sign-in?returnTo=…`, which redirects to Authelia and back. Writes are same-origin `fetch` calls, so the session cookie and the `Origin` header the api checks go with them.
- **URL.** Each tab is a path (`/chat`, `/recipes`, `/plan`, `/pantry`, `/profile`) and its own lazily loaded chunk. The HttpApi contract lives under `/api`, apart from `/health` and `/media`, the api renders its own pages under `/auth`, `/invite`, `/oauth`, `/privacy` and `/terms`, and Silpo returns the browser to `/silpo/callback`; anything else is the web app, so a tab and an endpoint never share a path.
- **Cards.** A turn holds its cards by id, so a late photo replaces its card, and a suggestion already saved stays saved. A Recipe, suggested or saved, is one card: its photo (or a colour taken from the dish's name), title, times and a serving's energy, with buttons to plan, save and open. While it is being written, the same card stands with its title and the simmering line where the times will be, in place of the chef's line, and goes with the reply if no card comes. Writing a Recipe has no tool chip; other work has one chip for each kind, and the list of what an answer changed names no read. Pressing elsewhere opens its page: `/recipes/$recipeId` when saved, `/chat/suggestions/$threadId/$cardId` for a suggestion, which reads the card from the saved conversation, so the address survives a reload. Planning or cooking a suggestion saves it first, with Undo. The other cards are drawn from what they carry, each in `src/features/chat/cards`; only live state is read from the api: the ticks of a ShoppingList and the progress of an import. A list or table takes the reply's whole width, without a box, and a long one shows its start. A Products card has no pictures: Silpo's are outside addresses, which the Content-Security-Policy refuses. The current ShoppingList is one for the signed-in app (`ShoppingListStore`), so a tick in the chat and in the plan tab is the same tick. The editor keeps every Recipe field it has no control for, and follows ingredient positions when a list changes. On a narrow screen the week card folds two or more days in a row with nothing planned into one row; today is always a row of its own.
- **The Recipe page.** `features/recipes/views/RecipePage` draws saved and suggested Recipes alike: photo and title, facts, a line of time, ingredients, method and notes. The photo's credit is on the page, never on the card. The line has a part per step, dark for work by hand and light for waiting, as the step's `handsOn` says; a step without it, in `model/steps.ts`, waits when it has a timer of 10 minutes or more, uses the oven, or sits on a low hob.
- **Ingredients and method.** `src/features/recipes/parts` draws them for the Recipe page and Cooking Mode. A step's sentence names its ingredients (`stepParts` in `packages/domain`), so each amount stands in the sentence at the chosen servings; a use the sentence does not name is listed after it. Which ingredient and which steps belong together is a pure model (`model/linking.ts`): pointing at, focusing or tapping one marks the other. Servings rescale amounts with `scaleRecipe`; numbers written as plain text in a step are left as written, and the method says so. Timers started outside Cooking Mode live above the router, so they keep running across screens.
- **Chat, plan and shopping.** `src/features/chat`, `plan` and `undo` hold each feature's pure reducers and selectors beside its views. The open conversation lives above the tabs, so a reply keeps streaming and keeps its Undo while another tab is shown. So do the unsent messages, one per chat (`chat/drafts.ts`): kept in `localStorage` per Member and chat, read by the input field alone so that a keystroke draws nothing else, given back when a send fails, forgotten with a thread that is no longer listed, and removed by signing out. A chat opens at its newest message, placed before it is first painted and again after the router's own scroll to the top, and stays there while photos load until the Member scrolls; only the way back from a Recipe or a suggestion opened from it returns to the place it was left (`chat/place.ts`). The button to the newest message (`chat/ChatDock.tsx`, `useToNewest.ts`) is told where the end is by two `IntersectionObserver`s, moves there in 400 ms from at most a screen away, and then follows a growing reply until the Member scrolls back. A composer that grows over an end in view takes the view with it. While a field in the dock has the focus the page keeps no scroll padding (`styles.css`): the field sits inside that room, so a browser would scroll at every keystroke. A turn and an applied proposal are `POST`s answered with server-sent `AgentEvent`s, which the derived client gives as a `Stream`; interrupting it closes the request. A stream that breaks or stays silent is `ApiUnavailable` (`src/api/streamed.ts`), and a dropped turn can be reloaded from the saved history. Weekly Plan, Shopping List, Silpo match/sync and Checkpoint undo calls derive from `RefoodApi` too. The open thread, the week and the shopping view are in the URL.
- **Pantry.** `src/features/pantry` keeps its items above the tabs, so a change on its way, a refused one and the bar's answer survive a switch. Pure models in `model/` decide the steps, collect quick taps on one item into one `Set`, group and search, and reduce the state. Writes go one at a time, each on the version the one before returned. A stale one is read again and shown on its row or in its form, to be made again or dropped. Every change has Undo, and an Undo first sends what is still being collected. `/api/pantry/tell` is given up after 90 seconds.
- **Silpo.** `src/features/silpo` reads `/api/silpo/status` into one union (not configured, not connected, sign in again, connected) that Profile and the shopping list show; a server without Silpo is a quiet state. Connecting sends the window to the returned authorization address, and `/silpo/callback` returns to the path it started from with `?silpo=`, which the app shows once and removes from the address.
- **Connections.** `src/features/connections` shows the Telegram accounts, MCP clients and personal tokens in Profile, each row opening a sheet. It reads them again when the page becomes visible, since linking and connecting finish elsewhere.
- **Recipes and cooking.** `src/features/recipes` and `src/features/cooking` hold the pure models (filters, the editor's parser, revision diff lines, import progress, duration parsing, the CookingSession reducer) and the views. They reach the server through two client ports, `RecipeApi` and `ChefApi`, shaped by what the views need, both derived from `RefoodApi`. An import's progress is followed over SSE: a dropped stream is opened again with a growing wait, and after a few connections that bring nothing new the Member gets a Reconnect button. The job id is in the URL, so a reload resumes it.
- **Cooking mode.** `/recipes/$recipeId/cook` fills the screen, without the tab bar. It asks for a Wake Lock and asks again each time the page becomes visible. Durations written in a step, and the step's stored timer, are offered as timers that keep their end time, and one clock rings them whichever step is showing. An unfinished CookingSession (step, servings, ticked ingredients and timers with their end times) is also kept in this browser's storage, so a reload, or a phone dropping the tab, takes it up again; a timer that ran out meanwhile is shown as finished and does not ring. Finishing, leaving or going back clears it, and it is not taken up after six hours without a change or a running timer, nor for another revision of the Recipe. What is read back is parsed, and anything unreadable, or a browser that refuses storage, starts over (`model/stored.ts` decides, `sessionStore.ts` reads and writes).
- **Timers on a locked screen.** A locked phone does not run the page's scripts, so nothing rings when a timer ends while it is locked. The cooking screen's help says so, and on return it shows which timers finished and when. A notification is a possible follow-up.
- **Appearance and language.** Theme and language picked in Profile are kept on the device (`localStorage`) until the contract has an endpoint for the Member's settings. The language is the device's choice, else the Member's `locale`, else the browser's first language (the rule the api applies to `Accept-Language`). The theme follows the system's light or dark until one is picked.
- **Serving.** `vite build` writes static files to `apps/web/dist`. In development Vite proxies the api's paths to `apps/api`. In production `apps/api` serves the bundle itself from `REFOOD_WEB_DIR`, which its image sets: files by name, hashed `/assets/` cached for a year and everything else revalidated, and `index.html` for any other `GET` outside the server's paths (`/api`, `/health`, `/auth`, `/invite`, `/silpo`, `/mcp`, `/oauth`, `/media`, `/.well-known`, `/privacy`, `/terms`). [`docs/deploy.md`](deploy.md) is the runbook.
- **Content-Security-Policy.** The api serves the app with `style-src 'self'` and `script-src 'self'`, so nothing may add an inline `<style>` or script. The theme's `--rf-*` variables are generated from `packages/ui/src/theme/tokens.ts` into the built stylesheet by the Tailwind plugin that `styles.css` loads, and `motion`'s `popLayout` mode, which inserts a `<style>`, is not used. Fonts are `font-src 'self'`: they are built as hashed `/assets/` files, never inlined, and `index.html` preloads the two Text files that every screen draws. `apps/web/test/build.test.ts` checks the built files.

## Runtime flows

### Signing in, and MCP authorization

Authelia is the only place where people sign in. The web app uses OIDC with PKCE, `state` and `nonce`, and holds a server-side session in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. Every `HttpApi` write also checks the `Origin` header against the app's own, since a cookie alone does not stop cross-site requests.

```mermaid
sequenceDiagram
  participant C as MCP client
  participant A as apps/api
  participant I as Authelia
  C->>A: POST /mcp without a token
  A-->>C: 401 with the protected resource metadata URL
  C->>A: Identify by metadata document (CIMD) or register (DCR)
  C->>A: Authorize with PKCE S256 and resource=/mcp
  A->>I: OIDC sign-in, unless a session exists
  I-->>A: Identity
  A->>A: Member consents to the client and its scopes
  A-->>C: Code, then a short-lived access token and a rotating refresh token
  C->>A: POST /mcp with the token
```

- Client ID Metadata Documents are the preferred way to identify a client. Dynamic Client Registration stays for older clients, rate-limited, and unused registrations expire ([ADR 0005](adr/0005-client-id-metadata-documents.md)).
- The consent screen names the `client_id` host and the redirect host as well as `client_name`, and is served with `frame-ancestors 'none'`. Authorization responses carry `iss` (RFC 9207).
- `/mcp` accepts only tokens issued for it as the audience. Authelia and Silpo tokens never pass through it in either direction.
- Refresh token reuse revokes the whole grant. Codes, tokens and personal tokens are stored as hashes.
- Personal tokens serve clients without OAuth. They have scopes and an expiry, are shown once, and can be revoked in Profile. A personal token holds `refood:destructive` only when the Member ticks it while making the token. The built-in agent takes no such scope: the marked-turn rule in "Untrusted content in turns" covers it instead.

### Silpo

1. A Member connects their own Silpo account through Silpo's own OAuth page, then chooses whether to share its cart with the Household. The callback is bound to the Member's session: the `state` is stored only as a hash, beside a hash of the session, works once and for 10 minutes, and any other session finds nothing to finish. The browser then returns to a path of this app, with the outcome in its `silpo` parameter.
2. "Fill the cart" uses the acting Member's own SilpoConnection when they have one, and otherwise the Household's shared cart. It matches the ShoppingList to products and shows any substitution.

   Silpo's search matches words in a Ukrainian catalogue, so the first answer to a line's name is often not the food ([Matching products](#matching-products)).
3. `packages/silpo` reads the cart, applies the diff at once, reads it again, and records the difference that took effect in the AgentCheckpoint, together with the SilpoConnection id, so undo goes to the same cart. The Member sees that difference with Undo.
4. The Member opens Silpo and places the order there.

The guardrail is the allowlist inside `packages/silpo`: neither the agent nor an outside client can name a tool that is missing from it, and an allowed tool whose schema changed is refused.

#### Matching products

`matchItems` in `packages/mcp-server` asks a `ProductMatcher` twice, with one call each for the whole list (per 30 lines, for a long one):

1. **Search words.** One to three short Ukrainian queries for the plain product of each line, none for what is not bought (tap water), and what one piece weighs where the line counts. They are remembered by line name in the api process.
2. **Judging.** From the products Silpo returned, those that are the food, best first. An answer can only name positions it was given. Only these are candidates, and the first one in stock is suggested. The cart is read beside step 1, and an in-stock product it already holds comes ahead of the other fitting ones, so a sync raises that product rather than adding a second brand. A cart that cannot be read within 5 s counts as empty here.

Names and product titles reach the model as quoted data, and neither call has tools. When a call fails or is too slow (10 s for words, 15 s for judging), or the Member's allowance of model calls (shared with translations) is used up, lines are searched by their names, marked `unjudged`, and nothing is suggested: the Member picks.

How much to take is pure (`cartQuantity` in `domain`): a pack label (`500г`, `1,8л`, `5*80г`, `10шт`, `60+15г`) is read and packs cover the amount, and a weighed product is taken in kilograms. A counted line that meets something sold by weight uses the weight per piece from step 1, or 100 g when there is none. One step fewer is taken when the last one would be mostly unused: what it is for is under half a step and at most a tenth of the summed need. A need of a whole number of steps gets them all, and never fewer than one is taken. The web app adds up the lines that chose one product and counts it once. `pnpm match:eval` counts right and wrong choices with the real model over recorded Silpo answers.

### Suggesting and saving a Recipe

```mermaid
sequenceDiagram
  participant M as Member
  participant C as Client
  participant A as Agent
  participant D as Postgres
  M->>C: What can I cook in 30 minutes?
  C->>A: Turn
  loop each dish
    A->>A: suggest_recipe, checked against the chef's standard
    A->>D: Keep the card
    A-->>C: Card
    A-->>C: The same card with its photo, when one is found
  end
  M->>C: Save
  C->>D: SuggestionStore.save(card id)
  D-->>C: Recipe and its AgentCheckpoint
```

A photo that arrives after the save joins the saved Recipe in the same checkpoint. A reloaded thread returns each message with its cards, and a suggestion says which Recipe it was saved as ([ADR 0007](adr/0007-chat-cards-saved-as-shown.md)).

### Revisions, checkpoints and undo

- A Recipe points to its current RecipeRevision. A write supplies the revision it was based on, so two concurrent edits produce a typed conflict instead of a lost update.
- **Every aggregate a checkpoint can touch carries a version**: Recipe (through its revision), WeeklyPlan, MealSlot, ShoppingList, KitchenNote, Household and PantryItem. Every write supplies the version it was based on, and a stale one is a typed conflict.
- **Deletes are soft.** A deleted aggregate keeps its row as a tombstone with the version it was deleted at, so undoing a delete has something to restore.
- An AgentCheckpoint lists what one turn changed, with the state before and after and the version each change produced. A turn that changes nothing records none. The server cannot see where an outside client's turn begins, so each of its mutating calls is a checkpoint of its own.
- **A checkpoint has a state:** `Open` while its turn runs, `Closed` when the turn ends, and `Undone` once undone. The turn closes its checkpoint whether it succeeds, fails or is interrupted (a finalizer on the turn's scope), so a crashed turn can still be undone; a checkpoint still `Open` after the longest a turn may run (30 minutes) belongs to a dead process and is closed by the purge job. Undo first moves it from `Closed` to `Undone` with a compare-and-set in the same transaction as the database part, so a double tap, or the web app and the bot together, undo it once at most, even when the checkpoint holds only a cart diff.
- Undo is all or nothing within Postgres. It appends revisions that restore the earlier content, and is itself recorded. When any aggregate's current version differs from the one the checkpoint produced, undo changes nothing and returns a conflict that names it.
- A Silpo cart lives outside the transaction. Undo reverses the recorded diff against the cart as it is now, after the database part commits, and reports anything it could not restore.
- **Undo in a chat survives a reload.** A reply keeps the checkpoint of its turn (`chat_messages.checkpoint_id`), a tapped proposal the checkpoint of the call it ran (`chat_cards.applied_checkpoint_id`), and a saved suggestion the checkpoint of its save (`chat_cards.saved_checkpoint_id`, while its Recipe is live). `ChatThreadStore.recent` returns them as each message's `changes`. The thread's history (`GET /api/chat/threads/:id/messages`) adds where each Undo stands now, from `CheckpointRepository.standings`: `ready`, `undone`, `changedSince` when an aggregate's version is no longer the one the checkpoint produced, or `expired` after the undo window. It reads without locking, so the tap still decides; a cart diff is not foreseen. Only the thread's owner is given them. The web app draws each earlier turn's, save's and tapped change's Undo as it does a fresh one, and says when a later change prevents it. A save the chef made inside a turn or a tapped call has no Undo of its own: undoing that checkpoint takes it back. Replies kept before this have no checkpoint and show no Undo.

### Profile pictures

A Member sets, replaces and removes their own picture. No request names whose: `PUT` and `DELETE /api/avatar` act on the signed-in Member.

- **What is stored.** The browser decodes the chosen photo, cuts the square the Member placed and sends it as a JPEG, so HEIC works wherever the browser can open it (Safari does). The api takes nothing on trust: it limits the bytes (`MEDIA_MAX_IMAGE_BYTES`) and the pixels before decoding, turns the image upright, cuts it square and writes a WebP of at most 512 px. Neither the upload nor its metadata is kept. The api's sharp build cannot decode HEIC, and refuses it like any other format it does not accept.
- **Where.** On the media volume, through `MediaStore`, at `members/<memberId>/<avatarId>.webp`, beside the Households' directories, because a picture goes with its Member and not with a Household. The volume already survives redeploys and is part of the backup, and already holds every other image; Postgres would add a second way to store and serve files and grow every database dump. `member_avatars` holds which file is each Member's.
- **Reading.** `GET /media/avatars/:id` answers the Member and the current Members of their Household. Everyone else, and a Member who left, gets the same 404 as for an unknown id. A new picture has a new id, so the answer is cached for a year (`private`, `immutable`, and `Vary: Cookie`). `GET /api/avatars` lists the pictures the caller may see.
- **Deleting.** Replacing or removing deletes the old file. A deleted Member's row goes with them by cascade, and a sweep that runs with the purge job deletes every file no row names once it is an hour old.

### Keeping and purging history

History exists so a Member can undo, not to keep what they deleted.

- The undo window is 7 days. After it, a checkpoint can no longer be undone, and its before and after states are purged, leaving only what changed, who changed it and when. ImportJobs, whose drafts can hold pasted text, are deleted 7 days after they started, and Silpo authorizations nobody finished once they expire. A purge job in `apps/api` runs these rules every 6 hours; each step is idempotent, so a run that stops halfway is finished by the next.
- When a Member deletes a KitchenNote or a chat thread, or stops sharing a thread, its content is purged from checkpoint states once the undo window ends, and tombstones keep no content.
- A PantryItem removed longer ago than the window loses its name, once no checkpoint can bring it back.
- RecipeRevisions stay append-only while the Recipe exists. Deleting a Recipe and letting the undo window pass purges its revisions.
- When a Member leaves a Household, their private data (body measurements, private threads, their SilpoConnection) leaves with them, and so do their targets, which the Household could see only while they belonged to it. Recipes, plans and KitchenNotes they wrote for the Household stay, with only their author id.

### Import progress

```mermaid
stateDiagram-v2
  [*] --> Validating
  Validating --> ReadingSource
  ReadingSource --> Downloading: video
  ReadingSource --> Extracting: page, text, photo
  Downloading --> SamplingFrames
  SamplingFrames --> Extracting
  Extracting --> Grounding
  Grounding --> Completed
  Grounding --> NeedsInput
  Completed --> [*]
  NeedsInput --> [*]
```

Every state can also end in `Failed`, with a typed reason; a video that is `tooLong` also carries the longest the server accepts (`maxVideoSeconds`), which the web app and the bot name. The web app receives the stages over SSE and the bot turns them into message edits. The latest stage is saved with the ImportJob, so a client that reconnects starts from it. Cancelling interrupts the fiber, which ends its subprocesses and removes its directory.

### What's new

- **The list ships with the web app** (`features/whatsNew/notes.ts`), newest first, so it never names what is not deployed. An entry has a stable id, a day, a kind and one sentence in `en` and `uk`. It is its own chunk, as are the dialog and the page (`/profile/whats-new`).
- **The mark is the Member's.** `members` holds the id of the newest entry seen and the switch. Order decides what is new (`whatsNewFor` in `domain`), not dates. A Member from before the mark is told the newest day's changes once; one who joins later is told nothing. An id no longer in the list, as after a rollback, tells nothing and the mark moves to the newest entry.
- **Telling.** At most five, in a dialog at the first quiet moment; closing it in any way, or opening the page, marks everything as seen. While the visit may still have something to say, the offer to install stays away.
- **A newer build.** When the page comes back to the foreground, the app reads `/` again (served `no-cache`) and compares the hashed files it names with its own. A difference offers "Reload"; it never reloads by itself, and a failed check says nothing. There is no polling and no service worker. With the switch off there is neither dialog nor notice.

### Two languages

Each RecipeRevision has one canonical language, the one it was written in. Reading it in the other language translates on demand, field by field (title, details, ingredients, steps) as a reader needs them, and caches the result by revision, locale and translator version. Amounts, units and ids stay structured outside the translated text, and edits always go to the canonical content.

- `RecipeTranslator` runs as a model call **without tools**, treats the source as quoted data, and its output is parsed by a schema before it is cached. It is implemented in `packages/agent` only because that package owns the provider layer.
- Translations are rate-limited per Member and per MCP client, since every cache miss is a model call.
- A revision never changes, but a translation can be wrong. Bumping the translator version invalidates the whole cache, and a single entry can be evicted.

## Test seams

| Package | Pure tests | With fake `Layer`s | Contract or integration |
| --- | --- | --- | --- |
| domain | All of it, with property tests for scaling, rollup, diffs and clipping | None needed | None needed |
| db | Row mapping, FTS query building | None: the database is the subject | Real Postgres in a container: migrations, constraints, revision and version conflicts, undo running once, purge after the undo window; a small catalogue file built with the v1 schema |
| silpo | Allowlist contents, excluded kinds, schema-hash pinning, result parsing | OAuth refresh, single flight, crash during rotation, a changed tool refused, failed cart writes | Recorded MCP exchanges; an opt-in check of live tool schemas, which only warns early, since the runtime pin is the guard |
| importer | URL rules, playlist flattening, frame plan, evidence parsing, including spans missing from the source | Stage order, optional failures, interruption cleanup, with fake subprocess, HTTP, model and catalogue | `ffmpeg` and `ffprobe` on generated clips, including one that references a URL and is refused; an opt-in run against public videos |
| mcp-server | Tool schemas, scope rules | Handlers with fake repositories, Silpo and importer | An MCP client over HTTP: authorization, Household isolation, tool list |
| agent | Prompt assembly, turn limits, quoting of imported content | Turns with a scripted `LanguageModel`: tool calls, checkpoints, provider failures, a scripted injection in imported content that must not reach a destructive tool or a KitchenNote | Opt-in calls to the provider: headers, text and image input (`live-provider.ts`); `pnpm chef:eval` asks the real chef a fixed set of questions in both languages over an empty kitchen and prints the times, the model calls, refused checks and repetitions; `evaluate-cart.ts` has it fill a week's shopping into a made-up Silpo and prints the seconds, calls and tokens; `pnpm names:eval` prints the exact and plainer dish names it gives for 20 dinners and breakfasts |
| ui | Token completeness and contrast | None needed | Components in a browser: keyboard, themes, reduced motion |
| api | OAuth state machine, redirect and PKCE checks, link and invite token rules | Endpoints with fake services, including `Origin` checks and Telegram link and invite confirmation | OIDC against a test issuer; the full MCP authorization flow; end to end over HTTP and Postgres |
| bot | `Command` router, message splitting, group reply rules | Ordering per chat, threads, progress and streamed edits | Recorded Telegram updates; the real agent on Postgres with a scripted model |
| web | Reducers, selectors, timer arithmetic, dictionary parity | Views with a fake API client | End-to-end on a phone viewport, in both languages |

Opt-in tests use real services, run outside `pnpm check`, and hold no credentials in the repository.
