---
name: refood-ui
description: Interface craft and en/uk localization rules for refood. Use before building or changing a screen, component, theme, icon or animation, and before writing any text a Member reads in English or Ukrainian, including bot messages and recipe translations.
---

# refood interface

The app is used one-handed in a kitchen, on a phone, often with wet hands, and at a desk with a mouse and a keyboard. The two get their own layouts: build the phone at 360px, then compose the desktop for 1024 to 2560px.

## Components

- **Reuse before building.** Look in `packages/ui` first. A pattern used by two screens moves there.
- **Colors, radii, shadows and type sizes come from semantic tokens** (`surface`, `text-muted`, `accent`, `danger`), named for their role. A raw color belongs only in the theme definitions.
- **Corners are one family of soft squares, by height, not by kind:** `rounded-tag` for a mark under 32px, `rounded-control` for a control up to 44px, `rounded-tall` from 48px, and `rounded-full` only for a circle by nature (a person, a check or radio mark, the switch, a timer's ring, a dot, a progress line, a sheet's handle). Every card, dock, sheet and pane takes one corner, `rounded-xl` (`rounded-sheet` is the same), and what is nested in it takes that corner less its inset. A field or bar around controls takes `nest-control-*` or `nest-tall-*`, which set its padding and the corner that runs parallel to theirs. The docks at the bottom of a phone screen are one height: tall controls in `nest-tall-2`, or 44px controls in `nest-control-3`. `dense:` may change a size and with it the step, never the family.\n- **Four themes ship together:** Light, Dark, Pretty Pink and Midnight Pink, each over its own picture (`theme/backgrounds/`), and Auto in the web app. A theme may offer more pictures, listed in its `backgrounds` and picked under Theme in Profile; each is made for that theme, declares its own `backdrop`, and is drawn by a `[data-theme][data-background]` rule in `styles.css`. A new token gets a value in all four, with text contrast of at least 4.5:1 and 3:1 for icons and control outlines; a translucent fill is held to it over the picture's darkest and brightest colours (each background's `backdrop` in `tokens.ts`), which the picture keeps to.
- **Depth has three planes.** The canvas (`canvas` on a screen's root, the theme's picture); translucent planes on it (`bg-surface border border-border shadow-card`), for cards and groups; and glass floating over content that scrolls behind it. A small raised part, such as a selected segment, takes `shadow-raised`.
- **Glass is for the few floating layers:** `LiquidPanel` for the docks that float (the tab dock, the composer, a page's dock, the desktop pane), `glass` for bars with one edge, `glass-strong` for sheets, dialogs, side panels and popovers, with `glass-rim` for the hairline (a bar with one edge takes `border-border-glass`) and `shadow-floating`, `shadow-popover` or `shadow-sheet`. A scrim is `glass-scrim`. The utilities turn solid by themselves without `backdrop-filter` or with reduced transparency. Never put them on cards in a list: each blur costs a phone another pass.
- **On `glass`, write `text` and `text-muted`.** Accent and danger text, and control outlines, go on it only over calm content, or on `glass-strong`; `glassPairs` in `tokens.ts` lists what is tested.
- **The logo is `Logo` from `packages/ui`,** drawn from `brand/logo.ts` on its own dark tile, so it reads on every theme; it stands beside the name, which screen readers get instead. The app's icon files in `apps/web/public` are that same drawing, and a test keeps them equal to it, so change `logo.ts` and render the files again.
- **A control and its state show by more than a shade:** what is picked reaches 3:1 against what is not, by fill, outline or mark. A chip that is on is solid `primary` with a check, one that is off is outlined in `border-strong`; the pick in a row of choices is `selected-mark`; fields are outlined in `border-strong`; disabled is half strength. `tokens.test.ts` holds these over each picture's darkest and brightest colour.
- **Icons come from the `packages/ui` icon primitives,** one family at one stroke weight. Interface chrome uses these icons wherever an emoji might be tempting. An icon-only control has a translated accessible name.
- **Touch targets are at least 44×44px,** with 8px between neighbours, wherever a finger may be used. Primary actions on a phone sit within thumb reach, clear of the safe-area insets.
- **Motion uses the `packages/ui` spring primitives** and explains a change of state or place. Under `prefers-reduced-motion`, movement becomes a short fade or an instant change.
- **Accessibility:** semantic elements first, visible focus, focus returned when a sheet closes, and live regions for streamed chat, import progress and timers.

## Desktop

A desktop screen is not the phone screen made wider.

- **Compose, do not stretch.** Put the screen's data and state in one hook and its content in shared parts, and arrange them in `…Phone.tsx` and `…Desktop.tsx`. `useLayout` (`apps/web/src/app/layout.tsx`) picks one. A desktop arrangement is not written with `lg:` classes on phone markup.
- **Use the width for more things side by side:** a list beside what it opens, a panel beside the work. No single narrow centred column and no single stretched one. Running text stays near 68 characters wide.
- **A toolbar row** (`components/Toolbar.tsx`) holds the screen's title and actions. A screen that is one scrolling page takes `<DesktopScreen body="flow">`, so it passes behind the glass toolbar; otherwise the columns under it scroll by themselves.
- **Nothing floating covers content for good.** A composer or action bar docked over a scrolling page sits in the flow (`sticky`) and carries `data-dock`, which widens the scroll padding so focused controls stop short of it.
- **Overlays** are dialogs, or side panels for work that goes on beside the screen (`<Sheet desktop="panel">`). No bottom sheets.
- **Controls are dense** (about 36px, the `dense:` variant), labelled with text and as wide as their words. No full-width pill buttons. Hover, focus and active states all show.
- **The keyboard does everything the mouse does,** including whatever can be dragged. Enter sends and Shift+Enter breaks a line.
- **Look at it at 1024, 1440, 1920 and 2560px.**

## State

- **One discriminated union per view.** Loading, empty, failed and ready are cases that each carry their own data and are rendered exhaustively. Every failed case offers a next step.
- **Reducers and selectors are pure functions** in their own files, tested without rendering. Derive during render whatever can be derived.
- **Tabs, filters and the open recipe live in the URL,** so Back and shared links work.
- **Agent changes appear at once with Undo.** A streamed turn keeps the reader's scroll position.
- **A CookingSession survives a locked screen.** Step timers store their end time and compute what remains; the Wake Lock is requested again when the page becomes visible. A locked phone does not run the page's scripts, so nothing rings at the end time; when a timer starts with the screen able to lock, schedule a notification for its end where the browser allows it, and say so in the timer when it does not.

## Text

- **Every string is a key present in both `en` and `uk`,** typed so a missing key fails the build. This includes accessible names, errors, bot messages and notifications.
- **Whole sentences are keys, with placeholders.** Word order and case endings differ, so joined fragments break in Ukrainian.
- **Format through `Intl`** for the active locale. Ukrainian needs the `one`, `few`, `many` and `other` plural forms: 1 порція, 2 порції, 5 порцій, 1,5 порції.
- **Leave room.** Lay out with the longer of the two strings, and let labels wrap.
- **Write Ukrainian as a Ukrainian cook would,** from the meaning rather than word by word from the English. Address the Member with «ви», and give recipe steps in the infinitive («нарізати цибулю»).

Culinary vocabulary:

| Meaning | Write | Replaces |
| --- | --- | --- |
| curd cheese | кисломолочний сир | творог |
| vegetable oil | олія | масло, рослинне масло |
| butter | вершкове масло | масло, where it could be read as oil |
| raisins | родзинки | ізюм |
| to serve | для подавання | для подачі |
| flour | борошно | мука |
| cream | вершки | сливки |
| dill | кріп | укроп |
| beans | квасоля | фасоль |
| pinch | дрібка | щепотка |
| over low heat | на малому вогні | на повільному вогні |
| zucchini | цукіні, кабачок | цуккіні |
| chef | шеф | кухар, помічник |
| chat | чат | розмова |
| kitchen note | кухонна нотатка | нотатка кухні |
| to connect (Silpo, an app) | під’єднати | підключити |
| to link (Telegram) | прив’язати | підключити |
| for 10 minutes | протягом 10 хвилин | на протязі 10 хвилин |
| next step | наступний крок | слідуючий крок |

Add a row when a review corrects a term.

## Done

- The screen has been looked at in all four themes and both languages, at 360px and at the desktop widths above.
- It works by keyboard, and with reduced motion on.
- Each view state has been rendered, including empty and failed.
