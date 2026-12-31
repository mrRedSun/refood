# Immutable recipe revisions, grouped into agent checkpoints

The agent changes data without asking first, so every change must be cheap to reverse. Each Recipe keeps immutable RecipeRevisions, and all changes from one agent turn are grouped into an AgentCheckpoint that a Member can undo with one tap; we chose this over confirmation prompts, which slow every turn, and over editing in place, which loses the earlier content.

## Consequences

- Every aggregate a checkpoint can touch carries a version, and deletes are soft, so undo can detect a later change and restore a deleted row.
- Undo runs at most once per checkpoint, guarded by the checkpoint's own state, because a cart diff has no row to conflict on.
- After the undo window, every checkpoint's before and after states are purged, and deleted content is purged from revisions ([Keeping and purging history](../ARCHITECTURE.md#keeping-and-purging-history)). These purges are the only exceptions to immutable history.
