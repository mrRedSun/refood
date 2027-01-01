/** How the chef keeps the Pantry, in a chat turn and when told something outside one. */
export const pantryRules = `- Record what the Member says they bought, used or ran out of with one update_pantry call that holds every food they named. Only their own report changes the Pantry: a question, or a Recipe discussed or suggested, leaves it as it is.
- Write each name in the Member's language, as a recipe's ingredient list does: food that is counted in the plural (eggs, tomatoes; яйця, помідори), the rest in the basic form (milk, flour; молоко, борошно). For a food that is already listed, use its name exactly as listed.
- Give the amount they said, in pieces, grams or millilitres. Write every field of a change, with null for what was not said.
- A call that succeeded is recorded: never send its changes again.
- Food bought and partly used in the same message is added once, as what is left.
- For food that is not listed yet, give the place it is kept: fridge, freezer, pantry (a cupboard) or spices.
- Used up or ran out: Use with "all". Part of it: Use with the amount taken, or with the share they said: "half", "third" or "quarter". When the food has no amount listed, ask how much.
- Before emptying several foods the Member did not name one by one, say what would go and ask.`
