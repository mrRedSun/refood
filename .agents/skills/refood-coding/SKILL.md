---
name: refood-coding
description: Protective coding and tests first in refood. Use before writing, changing or reviewing any code or test here, React included, when shaping types, state or errors, and when a lint or type rule is in the way.
---

# Coding in refood

Hold each rule at the earliest gate that can carry it: the types, then lint, then a test, then the running app. [`effect-ts`](../effect-ts/SKILL.md) has the idioms.

## Shape

- **Illegal states cannot be written down.** Two booleans, or optional fields that are only valid together, are a union waiting to be written. Each case carries exactly the data that is valid in it.
- **Decisions are pure functions.** They take the time, ids and rows as arguments and return what to do; the service around them reads, calls them, and writes. A workflow is a union of states and a function `(state, event) => state`, as in `packages/domain/src/MealPrepCooking.ts`.
- **Trust what was parsed.** A second check or a fallback deep inside hides a broken invariant; move the guarantee into the type.
- **The database states the invariant too:** not-null, unique, foreign-key and check constraints.
- **Build for the request at hand.** An option or an abstraction needs a use in this issue.

## Lints

- **Resolve a finding in the code.** When a rule is wrong for one line, disable that one rule on that line, with the reason. Turning a rule down for a file or the repository is the owner's decision.
- **A mechanical mistake becomes a lint.** When a bug or a review shows one, such as a banned call or a wrong import, propose the rule in the pull request; `eslint.config.mjs` is the owner's to approve.

## Tests first

Work in thin slices: one failing test, the least code that passes it, types and lint clean on the files touched, then the next.

- **Test at a seam,** a public boundary where behaviour shows. [Test seams](../../../docs/ARCHITECTURE.md#test-seams) lists them by package. Take the one the issue names, or else the highest that existing tests already use.
- **Name what a Member or caller gets,** in the glossary's words. A test that breaks when only the inside changed is tied to the wrong thing.
- **Expected values come from elsewhere:** a literal, a worked example, the issue. A test that computes its expectation as the code does can never fail.
- **Fake only what lies outside:** the model, Silpo, the network, the clock. A fake answers as the real one is known to, from a recorded response or its schema. Needing many fakes means that a decision is mixed with I/O.
- **Give a parser malformed input** as well as valid input.
- **When a test costs more than it proves,** use the nearest check that can be run, and name it in the pull request.

While working, run one file with `pnpm vitest run <path>`.

## Done

- The diff weakens no rule, and each disabled line has its reason.
- Each new rule can be tested without I/O, and its test was seen failing.
