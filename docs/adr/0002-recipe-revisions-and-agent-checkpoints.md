# Immutable recipe revisions, grouped into agent checkpoints

The agent changes data without asking first, so every change must be cheap to reverse. Each Recipe keeps immutable RecipeRevisions, and all changes from one agent turn are grouped into an AgentCheckpoint that a Member can undo with one tap; we chose this over confirmation prompts, which slow every turn, and over editing in place, which loses the earlier content.
