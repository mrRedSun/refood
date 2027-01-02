# <img src="apps/web/public/icon.svg" alt="" width="40" height="40" align="top"> refood

**Your household's meal planner, recipe book and shopping list, with a chef you can talk to.** In English and Ukrainian.

![refood on a laptop and a phone: a week of meals with its shopping list, and a recipe in the Pretty Pink theme](docs/images/hero.png)

Tell the chef what your week looks like, and it plans the meals, writes the recipes and works out what to buy. The plan, the recipes and the shopping list are shared with the people you cook with. Whatever the chef changes in a reply, one tap undoes.

refood runs on your own server. It can fill your [Silpo](https://silpo.ua) cart from the shopping list, and ordering and paying always stay with you.

[Run your own](#run-your-own) · [Developing refood](docs/development.md) · [What's new](apps/web/src/features/whatsNew/notes.ts)

## Plan the week in a conversation

Ask for dinners for the week, something quick on Tuesday, or a lentil dish instead of chicken. The chef answers with whole recipes and a plan, and saves the ones you like. Send it a photo of the fridge or a receipt, and it offers to update the Pantry.

![A chat with the chef: the week's dinners as a card, and a red lentil curry suggested for Wednesday](docs/images/chat.png)

## A week you can see at a glance

The plan starts with today and shows every meal with its photo, its calories for one person and what is left to cook. Food cooked ahead shows up as meals that only need reheating. The shopping list comes from the plan and leaves out what is already at home.

| Your week, on a phone                                                | Your Pantry, in Ukrainian                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| ![The week's plan on a phone, in Ukrainian](docs/images/plan-uk.png) | ![The Pantry on a phone in the Midnight Pink theme, in Ukrainian](docs/images/pantry-uk.png) |

## One recipe book for the whole household

Add a recipe from a web page, a YouTube or Instagram video, a photo or pasted text, or keep one the chef wrote. Every edit keeps the earlier version, so nothing is lost. Recipes show calories per serving, and a recipe written in one language can be read in the other.

| The recipe book                                        | A recipe                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| ![The recipe book on a phone](docs/images/recipes.png) | ![A recipe on a phone in the Pretty Pink theme](docs/images/recipe.png) |

## Cook one step at a time

Cooking mode shows one step at a time, readable from across the counter, with its timer and how much of each ingredient goes in. It picks up where you were after a reload, and keeps going in a small card while you use the rest of the app.

![Cooking mode on a laptop in the dark theme, with a step's timer and ingredients](docs/images/cooking.png)

## And also

- **Opens without a signal:** your list, your week and the recipes you opened are there offline, and ticks are saved once you are back online.
- **Installs like an app** on Android, full screen from the home screen.
- **Four themes:** Light, Dark, Pretty Pink and Midnight Pink.
- **Meals for some of you:** a dish can be for one or a few people, with each person's own week and calories.
- **Connect your assistant:** Claude, ChatGPT and other assistants can reach your recipes and plan through refood's MCP server.

## Run your own

refood runs on one host with Docker Compose: PostgreSQL and the api, which also serves the web app. You bring a reverse proxy with a certificate, an [Authelia](https://www.authelia.com) instance for sign-in, and a key for any OpenAI-compatible model. [Deploying](docs/deploy.md) walks through the whole setup.

## Developing refood

[docs/development.md](docs/development.md) covers the workspace, the checks, running each app and how the README pictures are made. [AGENTS.md](AGENTS.md) says how changes are made, and [the architecture](docs/ARCHITECTURE.md) and [the glossary](GLOSSARY.md) explain the design.

The pictures above are of the web app itself, running over a fake server with an invented household. `pnpm readme:assets` takes them again.

## License

[MIT](LICENSE).
