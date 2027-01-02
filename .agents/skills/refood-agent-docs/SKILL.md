---
name: refood-agent-docs
description: Writing what other agents work from. Use before opening or rewriting an issue, and before changing AGENTS.md or a skill.
---

# Writing for agents

The reader has this repository and your text, and nothing else.

## Issues

An issue is **cold** when such a reader can finish it without asking. One issue is one pull request that leaves `main` working.

- **Title:** the result in plain words ("A meal prep can be deleted").
- **Body, leaving out what has nothing to say:**
  - the problem, and for a bug its cause with the files;
  - what is wanted: behaviour, names, limits, failures, and what is out of scope;
  - what to mind: traps, saved data, other issues that touch the same code;
  - what it waits for, as "After #N", with the reason;
  - done when: facts that can be observed, each with its test, command or picture.
- **Decisions** carry their reason, who made them and the date. Mark your assumptions as assumptions.
- **When the scope changes,** edit the body, and say in a comment what changed.
- **The repository is public.** State what someone asked for in neutral words of your own. Leave out people's names, addresses, hosts and secrets.

Read it once more as that reader, and write in the answer to each question you would have to ask.

## AGENTS.md and skills

- **AGENTS.md is read on every turn:** it holds only what every task needs, and one line per document saying when to read it. A skill's `description` costs the same. Begin it with the word that should trigger it, and give one trigger per case.
- **A rule lives in one place.** Before adding one, search the skills, `docs/` and the lint config. Link to it, or sharpen it where it stands. What lint or a script can hold belongs there.
- **Each sentence changes what an agent would do.** Delete what it does anyway, and what it finds in a file or `--help`. Keep what it cannot look up: an unwritten convention, a reason, a trap.
- **Say what to do.** A prohibition is for a hard limit, with the right way beside it.
- **Steps end on a condition** that can be checked. Keep what belongs together under one heading, and move what only some cases need into a file beside `SKILL.md`, with a link that says when to read it.
- **A new skill** is `.agents/skills/<name>/` with `SKILL.md` and `agents/openai.yaml`, and a line in AGENTS.md. Weigh a section in an existing skill first.
- **Text taken from elsewhere** keeps its licence notice in the skill's folder.

Test it by walking an open issue through it with only the repository's files. Each guess you have to make is a gap to fix.
