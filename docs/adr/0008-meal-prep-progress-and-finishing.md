# A MealPrep's steps are merged as events, and a finished dish is one transaction

A MealPrep is cooked for hours, with wet hands, often from two devices. Ticked steps and timers are sent one event at a time and merged on the server. They change no version and enter no AgentCheckpoint. We chose this over sending the whole progress with a version, where the second device's tap would be refused, and over a checkpoint for every tap, which would bury the changes a Member may want to undo.

Finishing a dish is different, because it changes the plan and the Pantry. It writes the MealSlots, the PantryItems with their reservations and the MealPrep in one transaction and one AgentCheckpoint. Which dishes are finished is kept with the MealPrep, apart from the steps, so finishing again, or starting over and cooking the steps again, puts nothing away twice.

## Consequences

- An event names the revision the cook sees. When the chef changes the content meanwhile, the event is refused, and the device reads the new steps. Steps that read the same stay done.
- Undoing a change of the content keeps the steps done since, as far as they are the same.
- Undo is all or nothing, as in [ADR 0002](0002-recipe-revisions-and-agent-checkpoints.md), so finishing a dish can be undone only until the MealPrep, its meals or its food change again.
- While a dish is still to cook, the ShoppingList buys what the MealPrep's steps use and not what the Recipes list, since a MealPrep may unify Recipes. The steps must therefore name ingredients as the Recipes do.
