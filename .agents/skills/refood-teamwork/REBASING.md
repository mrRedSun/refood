# Rebasing and conflicts

1. `git fetch`, then `git rebase origin/main`. Before touching a conflict, read the pull request and issue of the other side: you need what it was for, not only its lines.
2. Keep both intentions. Where they cannot both hold, `main` stands, your change adapts, and the pull request says what gave way. Add no behaviour that neither side had.
3. Places that conflict often:
   - **What's new** (`notes.ts`): keep both entries, yours on top, dated no earlier than the one below.
   - **Migrations:** `main` keeps its number. Rename yours to the next free one, in its file name and in `packages/db/src/Database.ts`, even when git reports no conflict.
   - **The chef's instructions** (`packages/agent/src/skills/`): read the merged text as a whole, since two rules can contradict each other without a conflict.
   - **`pnpm-lock.yaml`:** take `main`'s and run `pnpm install`.
4. Stage files by name. After the last commit is replayed, run `pnpm check` on the result: code that merged cleanly can still be wrong together.
5. `git push --force-with-lease`. An approval counts for one head commit, so a rebased pull request needs a new one.
