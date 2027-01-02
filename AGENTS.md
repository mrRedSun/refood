# refood

Effect TypeScript monorepo for a bilingual (`en`/`uk`) meal-planning, recipe and Silpo shopping app.

## Read before editing

- [`GLOSSARY.md`](GLOSSARY.md): the domain language. Read it before naming a type, table, tool, route or issue, and use its terms exactly.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): the target design. Read the section of each package your ticket touches, plus the import matrix, before adding a file, import or dependency.
- [`docs/adr/`](docs/adr/): why the design is this way. Read the matching ADR before changing revisions, checkpoints, MCP authorization or the Silpo tool surface. A change that contradicts one ships with a new ADR.

Skills in [`.agents/skills/`](.agents/skills/) (`.claude/skills` is a symlink to it):

- [`refood-teamwork`](.agents/skills/refood-teamwork/SKILL.md): before picking up an issue, commenting on one, or opening or rebasing a pull request.
- [`refood-coding`](.agents/skills/refood-coding/SKILL.md): before writing, changing or reviewing any code or test.
- [`refood-debugging`](.agents/skills/refood-debugging/SKILL.md): before fixing anything broken, flaky or slow.
- [`refood-agent-docs`](.agents/skills/refood-agent-docs/SKILL.md): before opening or rewriting an issue, or changing this file or a skill.
- [`effect-ts`](.agents/skills/effect-ts/SKILL.md): before writing or reviewing any TypeScript outside pure React components.
- [`refood-boundaries`](.agents/skills/refood-boundaries/SKILL.md): before writing data, calling Silpo or a model, logging, or adding a cross-package import.
- [`refood-ui`](.agents/skills/refood-ui/SKILL.md): before touching `packages/ui`, `apps/web`, or any text a Member reads, bot messages included.

## Commands

- Node 24 and pnpm, with both versions pinned in the root `package.json`.
- `pnpm check` is the single gate: format, strict typecheck, type-aware lint with zero warnings, and tests. CI runs the same parts, at once in separate jobs, under a check of the same name. Run it before every push, and resolve findings in the code.

## Workflow

- **Every change goes through a pull request.** [`refood-teamwork`](.agents/skills/refood-teamwork/SKILL.md) leads from the issue to it. Squash-merge once checks are green **and** the pull request has an approving review from someone other than its author: the owner, or a separate reviewer agent whose review is recorded on the pull request. Agents share one GitHub account, so an agent's approval is a COMMENT review whose first line ends in `APPROVE`, posted by an agent other than the author, on the pull request's current head commit. Squash with an explicit title and message, so GitHub adds no co-author trailer. An author never merges on green checks alone. The owner can always require his own approval on a pull request, and it then waits for him. Nobody pushes to `main` directly.
- **Credit human contributors only.** Commits, branches, and pull request titles and bodies carry no AI names, co-author trailers or "generated with" lines, with one exception: pull request bodies, reviews and comments may carry the disclosure line their tool adds.
- **Secrets live in the runtime environment.** Document each variable in `.env.example` with a placeholder. Fixtures use invented people, tokens and addresses.
- **Say what is new.** A pull request with something a Member can notice adds its entry at the top of [`notes.ts`](apps/web/src/features/whatsNew/notes.ts), in both languages, dated the day it goes live, in words for someone who cooks. Other pull requests leave the list alone. An entry keeps its id for good.
- **Docs move with the code.** A change to a package's responsibility, imports or flows updates `docs/ARCHITECTURE.md` in the same pull request.
