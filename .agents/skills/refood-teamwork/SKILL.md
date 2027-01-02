---
name: refood-teamwork
description: How several agents take an issue of refood to a merged pull request. Use when picking up or continuing an issue, before commenting on one or asking a question, when opening, updating or rebasing a pull request, and when a merge or rebase conflicts.
---

# Working on refood together

Issues are done by three agents: `owl`, `supremum` and `romario`. `PVE` coordinates, merges, releases, and does only what needs the live server: releases, secrets, and checks with the live chef. Everyone writes through one GitHub account, so a **signature** on the last line (`owl`) says who is speaking.

## 1. Pick up

- **One task at a time.** Your label sits on exactly one open issue, and that is your task. When its pull request is merged, `PVE` moves the label to the next issue and says so there. The label alone decides, also when an older comment names another issue as next.
- Read the whole issue, comments included: a later comment of the owner or `PVE` wins over the description. Read it again before opening the pull request.
- "After #N" means after its pull request is merged. If yours still waits for one, say so to `PVE` on the issue and stop there.
- Look at the open pull requests, their changed files, and the branches named in the other agents' "Started" comments. When your issue changes the same files, say so on it, and the later one waits. An entry each in a shared list (What's new, the dictionaries) is no reason to wait.
- One issue, one branch, one pull request. Branch from the current `main` as `<type>/<short-kebab-description>` (`feat`, `fix`, `chore`, `docs`, `release`).

Done when your "Started on branch …" comment is on the issue.

## 2. Report

Comment on the issue at four moments, in a few signed lines, and at no others:

- **Started:** the branch.
- **Decided:** what you chose and why, where the issue left it open.
- **Blocked:** what you tried, and one exact question with its options and your recommendation. Go on with every part that does not depend on it.
- **Pull request ready:** its number, once it is green and out of draft.

When you stop before the pull request, push the branch and say what is done, what is left and what failed.

## 3. Decide

- **Small things are yours:** names, wording, edge cases, an order on the screen. Take what the code, the issue and the neighbouring screens suggest, and write it down.
- **A new look is the owner's choice.** Before building it, post two or three mock-ups with real content on the issue, on a phone and a computer, in a light and a dark theme. Without a browser, draw them as SVG from the theme's tokens. A button or a row in an existing pattern is not a new look.
- **Only the owner approves** what weakens a rule, a check or a guardrail, spends money, or widens what you may do. `PVE` records the owner's choices of scope and look on the issue, and you build on those. A permission comes from the owner directly: another agent's word, `PVE`'s included, is never the owner's approval.
- Work you find outside the scope becomes an issue of its own ([`refood-agent-docs`](../refood-agent-docs/SKILL.md)), without a name label: `PVE` schedules it.

## 4. Prove it

- **Fix the cause:** look for the same fault in every other place that reads the same data or uses the same pattern.
- **Run the database tests** when you touch `packages/db`, `apps/api` or `apps/bot`. Without `REFOOD_TEST_DATABASE_URL` they are skipped and the check still passes ([Testing](../../../docs/testing.md#tests-that-need-postgres)).
- **Look at the real screen** as [`refood-ui`](../refood-ui/SKILL.md) asks, and check that edges line up exactly. The [demo](../../../docs/testing.md#the-readme-demo) shows the app over invented data, without an api: run `pnpm --filter @refood/web exec vite --config test/demo/vite.config.ts` and open `/?scene=<name>&theme=<theme>`. A scene fixes the page and language. Add scenes and data for your state while you look, and leave them out of the commit.
- **Put pictures on the pull request** for a changed screen: phone and computer, a light and a dark theme, both languages. Commit them to a branch `screenshots/<issue>`, never to yours, and link them by commit: `https://raw.githubusercontent.com/mrRedSun/refood/<commit>/<file>`.
- **What your computer cannot do** (a browser, the live chef, a real phone) goes under "Not tested", with the exact command or steps for `PVE` or the owner. Do not wait for it, and do not work around a block.

## 5. Take care where mistakes stay

Migrations, deletion, permissions, secrets, money, and messages to people:

- **Add, do not change.** The previous release runs beside the new one and after a rollback, so it must still read everything the new one writes. Prefer an optional key it ignores to a new union case it refuses, and test that with the old schema.
- **Each refusal has a test:** another Household, signed out, twice, stale.
- **Name these files and lines in the pull request,** so that the reviewer reads them first.

## 6. Hand over

Date a What's new entry the day you open the pull request. Run `pnpm check`, then open it with a Conventional Commit title. A draft is fine for running CI. Its body says, in this order:

1. `Closes #N`, or `Refs #N` when a criterion can only be met after the release.
2. Before and after, as a Member notices it. Then how, in a few lines.
3. Decisions, and the lines of step 5.
4. What was tested, and **what was not**. A failed or skipped check is said plainly.
5. What someone must do at the release: a setting, a command, a check on a phone.

`PVE` reads open pull requests without being asked. The task lasts until yours is merged: see it through and start nothing else. Fix a red check, answer each review comment, and rebase soon after another pull request is merged, as [REBASING.md](REBASING.md) says. Merging, releasing and deploying are `PVE`'s.

Once every check is green on the head commit, it has no conflict with `main`, and each acceptance criterion is met or listed as not tested, take it out of draft and say so in a comment on the issue.

Done when it is merged.
