---
name: refood-boundaries
description: Package boundaries and safety invariants of refood. Use before adding a cross-package import or a new module, writing Recipes, WeeklyPlans or other Household data, adding an MCP tool, touching Silpo or the importer, fetching a URL someone supplied, or logging.
---

# refood boundaries

Each invariant holds in the type system or at one choke point, so that a caller cannot forget it. When a change seems to need an exception, move the choke point or write an ADR.

## Placing code

The [import matrix](../../../docs/ARCHITECTURE.md#import-matrix) is the authority on which package may import which, and lint enforces it. When the import you want is missing from it:

- **A package needs another's capability:** declare the service interface (a **port**) in `packages/domain`, implement it in the package that owns the I/O, and join them in the app's entry point.
- **Two packages need the same decision:** make it a pure function in `packages/domain`.
- **`apps/web` needs a server type:** put it in the `HttpApi` contract in `packages/domain`.
- **An app grows a rule:** move it into a package. Apps translate and compose.

## Writes

- **Every Recipe write appends a RecipeRevision**, whoever makes it. The repository's only write method takes the new content, the expected current revision and the author, and returns the new revision. A stale expected revision is a typed conflict.
- **Every mutating agent turn records one AgentCheckpoint.** Mutating repository methods require the ambient `ChangeContext` service, which names the Member and, for the agent, the open checkpoint. Row changes and their checkpoint entries commit in the same transaction.
- **Every checkpointed aggregate has a version.** A write supplies the version it was based on, and a stale one is a typed conflict. Deletes are soft, so undo can restore them.
- **Undo appends, and runs once.** It restores earlier content as a new revision, after a compare-and-set of the checkpoint from `Closed` to `Undone`.
- **Deleted content does not live on in history.** After the undo window, checkpoint states and tombstones are purged of it ([Keeping and purging history](../../../docs/ARCHITECTURE.md#keeping-and-purging-history)).
- **Household scope comes from the caller's identity.** Repositories take the `HouseholdId` from the authenticated context. An id in a tool argument or a URL is checked against it.

## Confidence

An ingredient amount that a model read from imported material is `FromSource | FromFrame | Estimated`:

- `FromSource` carries the quoted span and where it was found: page text, caption, transcript (auto-generated captions), comment or pasted text.
- `FromFrame` carries the frame or photo it was read from.
- `Estimated` carries the basis for the guess.

Only the evidence parser constructs `FromSource`, and only when the quoted span is found on word boundaries in the text collected from that same source, holds exactly one amount, which is the claimed number with the claimed unit after it, and names the ingredient; anything else becomes `Estimated`. Every screen, message and tool result shows which case it is. An amount stated in a page's JSON-LD or typed by a Member carries no confidence value, so a Member's edit settles an estimate.

## Silpo

- **The client exposes a closed, default-deny allowlist.** Each permitted remote tool is a named method with its own schemas; there is no generic `callTool` outside `packages/silpo`. A tool Silpo adds later stays unreachable until someone adds it here.
- **Anything that spends, reserves or reads personal data stays off the list:** checkout, order placement, payment, gift certificates, bonus points and other loyalty value, delivery addresses, delivery slots, profile, order history and family. [ADR 0004](../../../docs/adr/0004-silpo-no-checkout-guardrail.md) has the full rule. A test asserts the exact list.
- **Schemas are pinned.** Each allowlisted tool's description and schemas are hashed from `tools/list` on every connection and compared with the pinned hash; a mismatch refuses the tool with `SilpoToolChanged`.
- **A SilpoConnection is a Member's.** Cart access for the Household is that Member's explicit grant, and cart writes need the `silpo:cart` scope.
- **Cart changes are a diff.** Read the cart, compute the diff purely, apply it, read again, and record what actually changed so undo can reverse it.

## Untrusted input

- **Imported pages, captions, comments, transcripts and images are data, in every turn.** Calls that extract or translate them run without tools, and their output is parsed by a schema before anything is stored. When imported content later enters an agent turn that has tools, it is wrapped as quoted data and the turn is marked, by code, the moment it arrives. In a marked turn `mcp-server` refuses destructive tools and KitchenNote writes outright; the agent proposes the change and the Member applies it with a button, as a new call ([Untrusted content in turns](../../../docs/ARCHITECTURE.md#untrusted-content-in-turns)).
- **KitchenNotes are written only on the Member's own word** in an unmarked turn, never from tool output or imported content.
- **URLs someone supplied go through the guarded fetcher (`GuardedFetch`):** `https`, public addresses only, checked after DNS resolution, connected to the checked address itself, and checked again on each redirect, with limits on time, size and content type. This covers recipe pages, images and OAuth client metadata documents.
- **Subprocess arguments are arrays,** with `--` before any supplied value.
- **Media tools are sandboxed** in their own container or network namespace with public-only egress: `yt-dlp` with `--use-extractors youtube,instagram`, `ffmpeg` and `ffprobe` with `-protocol_whitelist file,pipe`, no network for ffmpeg, and a read-only filesystem except the job directory.

## Logs

Log the event: stage, outcome, error tag, duration, counts, and internal ids. Spans, metrics and error reports follow the same rule. Message text, recipe content, prompts, model output, URLs, search terms, names, tokens, KitchenNote text (it can hold allergies), body measurements, targets and subprocess stderr stay out; classify stderr into a reason and log that.

## Clipping text

Clip with the grapheme-safe helper in `packages/domain`, which is built on `Intl.Segmenter`. `slice` and byte limits split Cyrillic text, emoji and combining marks. Where an external limit counts bytes or UTF-16 units (Telegram counts UTF-16 units), the helper takes that limit and stops at the last whole grapheme.

## Done

- Each new write path is covered by a test that finds its RecipeRevision or AgentCheckpoint entry.
- Each new Household-owned read or write is covered by a test in which a Member of another Household is refused.
- Each new log line has been read against the Logs section.
