# Chat cards are built by code, stored with the thread, and saved as shown

The chat shows Recipes, plans, lists and products as typed cards that tools build from domain values, not as Markdown the model writes. A Suggestion is a card with a whole Recipe that is saved nowhere; saving it stores the content of that card, found by its id, without asking the model again. We chose this over saving suggestions as Recipes right away, which would fill the library with dishes nobody wanted, and over having the model save from the conversation, which can change the Recipe between what the Member read and what is stored.

## Consequences

- Cards are kept in the database from the moment they are shown, so a reload restores them and Save works before a reply ends and from history.
- A stored card outlives the code that wrote it: `ToolCard` and `RecipeContent` change only in ways that still decode old rows, so new fields are optional.
- One `suggest_recipe` call per dish lets each card appear as soon as it is complete, at the cost of one tool call per dish.
- The model does not read cards back. Later turns get a short digest of the suggestions shown.
- A save is its own AgentCheckpoint, because it happens outside any turn.
