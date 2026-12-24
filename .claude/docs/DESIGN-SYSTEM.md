# RalphCTL — TUI Design System

The single source of visual truth for the Ink TUI. Every view, prompt, and component follows the tokens,
patterns, and contracts in this document. Before adding a new component or one-off glyph, read this first —
most needs are already covered.

Companion docs:

- [REQUIREMENTS.md § TUI](./REQUIREMENTS.md#tui) — the testable acceptance criteria.
- [ARCHITECTURE.md § Terminal UI Layer](./ARCHITECTURE.md#terminal-ui-layer-srcapplicationui) — file layout and
  runtime wiring.
- `src/application/ui/tui/theme/tokens.ts` — the tokens themselves, in code.

## 1. Design philosophy — "Technical Letterpress"

A developer tool should read like a well-set page, not a game HUD. That gives three rules:

1. **Typography carries hierarchy.** Bold + dim are the workhorse. Color is reserved for semantic state.
2. **Glyphs are a curated family.** One set, used consistently. A new glyph is a design decision, not a convenience.
3. **Personality is concentrated, not smeared.** Ralph lives in the Home banner and the occasional pull-quote —
   not on every screen.

If a change trades legibility for decoration, it fails the test. Restraint is the aesthetic.

## 2. Tokens

All tokens are exported from `src/application/ui/tui/theme/tokens.ts`. **Never inline a hex code, a unicode
glyph, or a magic spacing number in a view** — import the token.

### 2.1 Color — `inkColors`

Semantic only. Each color means the same thing on every surface.

| Token       | Meaning                                                   |
| ----------- | --------------------------------------------------------- |
| `success`   | completion, pass, done                                    |
| `error`     | failure, blocked, fail                                    |
| `warning`   | in-progress, draft, paused                                |
| `info`      | annotations, meta, help, info cards, spinner default      |
| `muted`     | secondary text, inactive, disabled                        |
| `highlight` | focus, selection, "next" marker                           |
| `primary`   | brand accent — section stamps, active phase               |
| `secondary` | personality — quote rail, Ralph flavor bits               |
| `rule`      | keyline / divider tone — recessive card + divider borders |

Rules:

- Never `color="red"` / `"green"` / `"yellow"` — always `inkColors.error` / `inkColors.success` / `inkColors.warning`.
- **Focus pattern** is inline: `<Text color={inkColors.highlight} bold>…</Text>`. There is no separate `focus` token.
- Truecolor hex; terminals without truecolor fall back to ANSI-256 automatically.

### 2.2 Glyphs — `glyphs`

Canonical set. If a view needs a symbol not in this list, **add it to `glyphs` first** (and document it here).

Step trees draw depth with `spacing.indent` columns per level plus the phase glyphs above — no `├ └` connectors.
A connector would cost two columns per level at 100 cols and add a glyph family without making the tree easier to read.

| Group           | Tokens                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase / status  | `phaseDone ■`, `phaseActive ◆`, `phasePending ◇`, `phaseDisabled ◌`                                                                                         |
| Cursors         | `actionCursor ▸`, `selectMarker ›`, `focusBar ▍` (picker focus rail), `caretBlock █` (text-input caret — same char as `barFilled`, separate role)           |
| Disclosure      | `disclosureCollapsed ▸`, `disclosureExpanded ▾` (collapsible rows, e.g. Tasks-panel commit messages)                                                        |
| Section markers | `badge ▣`, `sectionRule ━`                                                                                                                                  |
| State           | `check ✓`, `cross ✗`, `warningGlyph ⚠`, `infoGlyph i`, `modified ✎`, `unknownGlyph ?` (undetermined verdict, never tinted), `stethoscope ✚` (footer doctor) |
| Bullets         | `bullet ·`, `inlineDot ·`, `emDash —`, `arrowRight →`, `activityArrow ↳`, `refresh ↻`                                                                       |
| Separators      | `pipe │`                                                                                                                                                    |
| Motion          | `spinner` (braille frames `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`), `busyDot ●` (gen-eval busy indicator)                                                                              |
| Meters          | `barFilled █`, `barEmpty ░` (fixed-width progress meters — ratio reads by density alone)                                                                    |
| Clip markers    | `clipEllipsis …`, `collapseExpand ▼ more`                                                                                                                   |
| Overflow cues   | `moreAbove ▴`, `moreBelow ▾` (windowed-list `OverflowRow` "N more" rows)                                                                                    |
| Personality     | `quoteRail ┃`                                                                                                                                               |

Do not mix glyph families (no `✔` from one set and `✓` from another). No emoji in TUI surfaces.

**`glyphFor(signalKind)`** — exported from `tokens.ts`. Maps each `SignalKind` to a shape-distinct glyph
that conveys meaning without colour, for use under `NO_COLOR=1`. Kinds whose label already reads distinctly
(`done` / `script` / `proposal` / `skills`) return the empty string. Import from tokens; do not inline the
character.

### 2.3 Spacing — `spacing`

Vertical rhythm comes from a handful of constants. Every `marginTop` / `marginBottom` / `paddingX` value in a
view must reference one.

| Token         | Value | Use                                      |
| ------------- | ----- | ---------------------------------------- |
| `section`     | 1     | Blank line between top-level sections    |
| `actionBreak` | 2     | Breath before a final CTA / decision row |
| `indent`      | 2     | Left-indent for nested content / bullets |
| `gutter`      | 1     | Internal padding inside card-like boxes  |
| `cardPadX`    | 1     | Horizontal padding inside cards          |

`ViewShell` handles header → body → hints spacing. Views only add spacing **inside** their body.

### 2.4 Typography

Ink gives you three knobs: `bold`, `dimColor`, and `color`. Use them like this:

| Role                           | Style                                                            |
| ------------------------------ | ---------------------------------------------------------------- |
| Section title (stamp)          | `bold` + `color={inkColors.primary}`                             |
| Field label                    | `dimColor` + trailing colon                                      |
| Field value                    | default weight                                                   |
| Selection / focused row        | `bold` + `color={inkColors.highlight}` + `actionCursor ▸` prefix |
| Secondary / help text          | `dimColor`                                                       |
| Status word (`DONE`, `FAILED`) | semantic `color` + `bold`                                        |

Never use `underline`. It reads as a hyperlink in most terminals and we don't have any.

### 2.5 Field alignment

Field lists use `FIELD_LABEL_WIDTH = 14` from tokens. That fits the longest label in the app
(`Repositories:`, `Pull request:`) with its colon. Override only when a specific view demands it.

### 2.6 Responsive layout — breakpoints

All terminal-width decisions use the named breakpoints exported from `src/application/ui/tui/theme/tokens.ts`.
**Never hardcode a raw column number in a view** — import the token or helper.

| Name  | Threshold (cols) | Typical layout                               |
| ----- | ---------------- | -------------------------------------------- |
| `sm`  | ≥ 80             | Single-column stack; minimum supported width |
| `md`  | ≥ 100            | Narrow multi-column; Execute compact mode    |
| `lg`  | ≥ 140            | Execute sidebar layout (sidebar + main)      |
| `xl`  | ≥ 180            | Sidebar context cards sit side by side       |
| `xxl` | ≥ 220            | Extra room                                   |

**Helper functions** (all exported from `tokens.ts`):

- `breakpointFor(columns): Breakpoint` — returns the largest satisfied breakpoint key.
- `responsive<T>(columns, { sm, md?, lg?, xl?, xxl? }): T` — picks the value for the active breakpoint,
  falling through to the next smaller specified value. `sm` is required as the floor.
- `listCapacity(rows, { rowHeight?, chromeRows?, min, max? }): number` — for windowed lists. Computes `floor(max(0, rows - chromeRows) / rowHeight)`, floored at `min`
  and (if supplied) capped at `max`. `chromeRows` defaults to `LIST_CHROME_ROWS` (12 — the `ViewShell`
  header + `StatusBanner` + `PromptHost` + footer stack every view pays); pass an explicit `chromeRows`
  when a view's own chrome (section stamp, summary line, footer hint, …) adds more. `rowHeight` defaults
  to `1`; set it higher for a card-based list whose rows span several terminal lines. Replaces the
  per-view `Math.max(min, terminalRows - ownChromeConstant)` idiom (the sprint picker used to hand-roll
  this as `VERTICAL_CHROME_ROWS` / `MIN_VISIBLE_ROWS`).

**React hook**: `useBreakpoint(): { breakpoint, columns, rows, atLeast(target) }` — re-derives on every
`SIGWINCH`, so layouts react cleanly on terminal resize. Import from
`src/application/ui/tui/runtime/use-breakpoint.ts`.

**Execute view widths** (`views/execute-view-internals/responsive-layout.ts`): ≥140 cols (`lg`) the sidebar
layout (`ImplementLayout`) owns the region below the header; at `md` (100–139) Tasks takes the full width and the
header's main-step strip names the steps; below `md` a single-column stack. `tokens.ts` exports `CONTEXT_WIDTH`
for the context cards — use it and the breakpoint helpers, not new magic numbers.

## 3. Layout anatomy

Every non-Home view mounts through `<ViewShell>`:

```
┌─ ViewShell ─────────────────────────────────────┐
│  <SectionStamp title="VIEW TITLE" />            │ ← header (always)
│                                                 │
│  <body>  ← the view-specific content            │
│                                                 │
│  <StatusBanner />  ← dismissible banners (auto) │
│                                                 │
│  <PromptHost />  ← inline prompts (auto)        │
└─────────────────────────────────────────────────┘
<StatusBar>  ← owned by the router (breadcrumb + merged KeyboardHints: view-local + global)
```

**Views never render their own header, hint strip, or status bar.** `ViewShell` + router own all three.
Home is the single exception — it renders the Banner + status card (with the `SprintPipeline` line) instead of a
SectionStamp.

**Height regimes.** The boxed 12-row banner needs both width (≥ 100) and height (≥ 56 rows — what Home's whole menu
needs beside it). Below either, Home keeps the bare wordmark and quote without the frame (7 rows, from 80 columns and
40 rows; `ViewShell wordmarkBanner`) and every other view gets the compact strip. Under 40 rows (`useShortTerminal`)
the chrome also drops its blank spacer rows (breadcrumb margins, section-stamp gap, Home card inner gaps) to keep the menu's first
groups above the fold at 80x24. Nothing else moves and no key changes.

**Two chrome lines never wrap.** The breadcrumb / header line and the footer hint line are each exactly one terminal
row at any width. Each side of the header is one truncating `Text`. The path keeps its start; the right side is
fitted to what is left (`fitBreadcrumbRight`): project / sprint names clip with `…` first, the `[P]` / `[S]` hints
stay whole, and the status badge goes only when names would drop below six cells; the footer drops whole hints before clipping one mid-word
(`fitHints` in `keyboard-hints.tsx`: the view's own hints and `? help` / `q quit` are pinned, the global tail goes
right to left; while a prompt owns the keyboard the footer is only `ctrl+c quit`). A row of shrinking `Box`es is
the failure mode — Yoga squeezes each child until its text wraps into one-letter columns — so never build either
line out of sibling Boxes.

**The Execute header card carries one more row**: the main-step strip (`FlowProgressStrip`), between the model lines
and the task locator, at every width and for every flow (§ 7.8). The locator reads `step <label>` while running and
`failed at <label>` once settled failed — never a raw element name.

**Home menu groups**, top to bottom: `NEEDS ATTENTION` (only while something needs the operator — § 5.0, § 5.1a),
`NEXT STEP`, `SWITCH SPRINT` (digit quick-switch + `+`), `WORK`, `OBSERVE`, `SYSTEM` (Settings, Skills, Doctor,
Housekeeping `H`). The cursor starts on the first row, so `↵` does the most urgent thing. `NEXT STEP` is
drawn as a `primary` card (`ActionMenu framedSection`; a plain group under 40 rows);
`home-internals/next-step-items.ts` turns the `buildNextSteps` rows into menu rows `↵` can act on, each explained on
focus; while a run is live on the current sprint it offers `Watch <run>` instead. An interrupted task replaces the plain
Implement row. While another live ralphctl process works the sprint, the row is gone and a line above the menu names its
pid. `+ Create new sprint` is left out while `NEXT STEP` already offers it. The blocked-task row opens the sprint with
the cursor on the first blocked task. Rows with a hotkey show it.

## 4. Component inventory

All components live in `src/application/ui/tui/components/`. Use these. Don't write a sibling that does 90% of
the same job.

### 4.1 Shell + chrome

| Component                | Purpose                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `ViewShell`              | Frame for every view. Owns header + body + hints spacing.                                                           |
| `SectionStamp`           | `▣ VIEW TITLE ━━━…` header. Brand-mustard accent.                                                                   |
| `Breadcrumb`             | Header line under the banner: route path left, `project: … [P] · sprint: … [S]` right. One clipped line.            |
| `StatusBar`              | Breadcrumb + global hotkey hints; only `ctrl+c quit` while a prompt is up. Owned by router, never a view.           |
| `KeyboardHints`          | One truncating `Text` of `key label` hints; `fitHints` drops whole hints to fit. Published via `useViewHints([…])`. |
| `QuitConfirmOverlay`     | Quit with live runs: `[y/N]`, default No (§ 6.5). Mounted in `Layout`.                                              |
| `HelpOverlay`            | Modal `?`-key overlay from the keyboard map. Sized to the scroll viewport's rows, opens at the top.                 |
| `Banner`                 | Rendered by `ViewShell` only: boxed, bare wordmark (Home) or strip, by terminal size (§ 3).                         |
| `MemoryPressureBanner`   | Heap-pressure strip mounted at App root. Subscribes to the EventBus.                                                |
| `ChainLogDegradedBanner` | Latched warning when the on-disk `chain.log` sink can't keep up. Mounted at App root.                               |

### 4.2 Content surfaces

| Component        | Purpose                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Card`           | Bordered content box. Base for ResultCard.                                                                                                                                                                                                                                                                                                                                         |
| `ResultCard`     | Outcome card at the top of a settled Execute run: `kind` is `success` / `attention` (finished, tasks blocked) / `failed` / `aborted`. Carries `title`, `outcome`, `summary`, `fields` (status / steps / tasks / elapsed, left out under 40 rows), `nextSteps`, `nextStepsHint`, `forensics`. Elsewhere use `Card` (tone `info` / `warning` / `error` / `success`) or `EmptyState`. |
| `NextStepList`   | Renders "what to do next" rows (`<key> → <label> (<detail>)`) from `buildNextSteps` (`ui/shared/next-steps.ts`): the settled `ResultCard`, the Flows orientation card, Sprint detail's `NextStepCard`. Home shows the same rows as menu items (§ 3). Never re-derive the wording in a view.                                                                                        |
| `WindowedList`   | Universal windowed-list primitive (`windowed-list.tsx`). Id-based cursor, arrows-primary navigation, `▴/▾` overflow cues. **Use this for every long, scrollable, homogeneous list** — replaces the deleted `CardList` and `ListView`.                                                                                                                                              |
| `ListCard`       | Shared frame for cards in a vertical list (tickets, tasks); thin wrapper over `Card`.                                                                                                                                                                                                                                                                                              |
| `FieldList`      | Aligned `[label, value]` rows. Used inside cards and detail views.                                                                                                                                                                                                                                                                                                                 |
| `StatusChip`     | `[DRAFT]` / `[ACTIVE]` / `[REVIEW]` / `[DONE]` bracketed tag.                                                                                                                                                                                                                                                                                                                      |
| `Spinner`        | Braille-frame loading indicator with trailing label.                                                                                                                                                                                                                                                                                                                               |
| `EmptyState`     | "Nothing here yet" surface with optional next-step pointer.                                                                                                                                                                                                                                                                                                                        |
| `OverflowRow`    | `▴ N more` / `▾ N more` cue row emitted by `WindowedList` when items are clipped above or below the visible window. Optional `label` overrides the trailing word (default `more`) for a caller with its own copy.                                                                                                                                                                  |
| `AsyncListFrame` | Owns the `overlay → loading → error → empty → children` ladder for a `useAsyncLoad`-backed view (`async-list-frame.tsx`). Reuses `LoadingRow` / `LoadErrorRow`; pass an `EmptyState` as `empty`. First consumer: the sprint picker's `PickerBody`.                                                                                                                                 |
| `Divider`        | Horizontal rule.                                                                                                                                                                                                                                                                                                                                                                   |
| `ScrollRegion`   | Scrollable viewport with PgUp/PgDn. Keeps the focused row visible; on menu pages prints `▴/▾ N more` cues (§ 6.4).                                                                                                                                                                                                                                                                 |
| `SprintPipeline` | One-line `Refine → Plan → Implement → Review → Done` tracker shared by Home, Flows and Sprint detail.                                                                                                                                                                                                                                                                              |
| `ActionMenu`     | Menu for Home and Flows. Home's items come from `home-internals/menu-items.ts` (`buildMenuItems`).                                                                                                                                                                                                                                                                                 |

### 4.3 Execute-view family

Specialised components owned by `ExecuteView`. Don't import them from other views.

| Component               | Purpose                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FlowProgressStrip`     | One-line main-step strip in the header (`steps ■ Prepare → ◆ Run tasks 0/1 → ◇ Finish`, position or `failed at …` right-aligned). One truncating `Text`; `fitStepStrip` degrades full labels → glyph-only except the active step → active step alone.                                                                         |
| `FlowStepsTree`         | Read-only step tree over the flow-progress projection (sidebar Steps, full-width Steps, or the main column of a flow without task work items). Windowed (`computeListWindow` + `OverflowRow`), anchored on the running row, or the failed row once settled failed. A failed step's message sits on its own row, never inline. |
| `TaskStepTree`          | The same rows inside an expanded task card: Prepare / Attempt n/N / Round n/N / Verify / Commit / Finish. A short round renders inline (`◆ Round 2/5 · ⠼ Generate · ◇ Evaluate`); a finished round ends in a `✓` / `✗ dimensions` / `?` verdict chip.                                                                         |
| `TasksPanel`            | Dependency-aware per-task card list of a live run. Status pill + activity. `j`/`k` nav, `Enter`/`Space` expand. On a settled run it shows only the card opened from `SettledTaskList`.                                                                                                                                        |
| `SettledTaskList`       | Settled run: one row per task plus its blocked / warning / prior-work line. `space` opens the card.                                                                                                                                                                                                                           |
| `RecentEventsTail`      | Rolling log-tail panel. Receives pre-filtered `LogEvent[]` as a prop.                                                                                                                                                                                                                                                         |
| `TokenBudgetCard`       | Subscribes to `TokenUsageEvent`; renders `(input + output) / contextWindow` progress bar.                                                                                                                                                                                                                                     |
| `BaselineHealthCard`    | Renders `SprintExecution.setupRanAt` history in the context column.                                                                                                                                                                                                                                                           |
| `BaselineHealthChip`    | Inline status chip summarising the latest setup-script outcome per repo.                                                                                                                                                                                                                                                      |
| `StatusBanner`          | Tiered `info` / `warn` / `error` banner driven by `BannerShowEvent` / `BannerClearEvent`. Replaces `RateLimitBanner`.                                                                                                                                                                                                         |
| `MultiFlowStrip`        | Horizontal strip listing concurrent session statuses above the tasks panel.                                                                                                                                                                                                                                                   |
| `EvaluatorFailurePanel` | Per-dimension evaluator verdict, parsed from the attempt's `evaluation.md`. Renders inside `EvaluationOverlay`.                                                                                                                                                                                                               |
| `ProgressOverlay`       | Full-screen overlay (`g`) that reads `progress.md` from disk on open; no live tail.                                                                                                                                                                                                                                           |
| `EvaluationOverlay`     | Full-screen overlay (`v`) that reads the focused task's `evaluation.md` on open. Degrades to the one-line verdict.                                                                                                                                                                                                            |
| `CancelScopeOverlay`    | Modal picker (`c`) offering cancel-attempt vs cancel-flow choices.                                                                                                                                                                                                                                                            |

### 4.4 Prompt family (`src/application/ui/tui/prompts/`)

Two legitimate integration modes — pick by who's asking:

- **Business-flow prompts** (a chain leaf / use case needs to ask the user something,
  provider-agnostic). Never build a new prompt component for this — call the injected
  `InteractivePrompt` port and let `createInkInteractivePrompt` queue it onto the `PromptQueue`
  rendered by `PromptHost`.
- **View-local ephemeral prompts** (a browse/action view needs a quick confirm or multi-select
  before an in-view mutation — no chain involved). Mount the prompt **component** directly in the
  view's own conditional render, driven by local React state, exactly like `<ConfirmCard>` /
  `<ConfirmPrompt>` in `sprints-view.tsx` / `sessions-view.tsx`, or `<MultiSelectPrompt>` in
  `skills-view.tsx`'s enable/disable flow picker. The view must `ui.claimPrompt()` for as long as
  the component is mounted (`ConfirmCard` does this internally; a raw `MultiSelectPrompt` mount
  does not — claim it yourself in a `useEffect`) so global hotkeys stay muted underneath it.

| Method           | Returns                             | Cancel behavior                            |
| ---------------- | ----------------------------------- | ------------------------------------------ |
| `askChoice`      | `Result<T, DomainError>`            | Result.error(AbortError) when queue drains |
| `askConfirm`     | `Result<boolean, DomainError>`      | Result.error(AbortError) when queue drains |
| `askText`        | `Result<string, DomainError>`       | Result.error(AbortError) when queue drains |
| `askTextArea`    | `Result<string, DomainError>`       | Result.error(AbortError) when queue drains |
| `askMultiChoice` | `Result<readonly T[], DomainError>` | Result.error(AbortError) when queue drains |

There is no file-browser or single-`editor` method on the port; the path-picker and multi-line text-area are
renderer components selected by prompt `kind` (`text` / `textarea` / `confirm` / `choice` / `multi-choice`).

`askTextArea` is the Claude-style multi-line inline editor (↵ submits; `\↵` or ctrl+j inserts a newline; Esc
cancels). No external editor spawn. Its hint line reads `↵ submit · \↵ newline · ←/→/↑/↓ cursor · home/end edge ·
esc <escLabel> · ctrl+w word · ctrl+u clear`. `escLabel` is the caller's wording; without one `PromptHost` says
`cancel run` for a run's question and `cancel` otherwise.

`<MultiSelectPrompt>` (used both by `askMultiChoice`'s queue path and view-local mounts) supports
`Choice.disabled` (dims the row, skips it on cursor movement and `a` select-all, rejects a direct
toggle — same contract as `<SelectPrompt>`'s single-select cursor) and an optional
`initialSelectedValues` prop to pre-check a starting selection (e.g. a skill's `recommendedFor`
list) instead of forcing every choice from scratch.

## 5. State surfaces — one visual per kind

Pick the right surface for the state. Don't mix raw `<Text color={inkColors.error}>…</Text>` with `ResultCard`.

| State                   | Surface                                                                | Notes                                                 |
| ----------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------- |
| Loading / running       | `<Spinner label="…" />`                                                | Info color default. Never bare text.                  |
| Empty (no data)         | `<EmptyState>` or `<Card tone="info" />`                               | "No X yet" + next-step pointer.                       |
| Precondition failed     | `<Card tone="warning" />`                                              | "Needs Y first" + next-step pointer.                  |
| Error                   | `<Card tone="error" />`                                                | One-line message. No stack dumps in user-facing copy. |
| Success / terminal done | `<Card tone="success" />` (on a settled Execute run, `<ResultCard />`) | fields + next steps.                                  |
| Idle (waiting on input) | the prompt itself                                                      | Don't render a spinner while a prompt is up.          |

### 5.0 Waiting on the operator

A run parked on a prompt is not "running". `useAwaitingSessions` (`runtime/use-awaiting-sessions.ts`) derives
session id → waiting-since from the prompt queue; the Ink prompt adapter stamps `PendingPrompt.sessionId` (the
root session of the asking scope) and `askedAt`. Every surface that shows a run reads it: the Execute header
(`⚠ [WAITING] your answer`, `waiting 41s` replacing `elapsed`, warning-tone card, no `Spinner`) and its status
chip, `MultiFlowStrip` chips (`⚠ WAITING` in place of the elapsed time), Sessions rows (`[WAITING]`), the footer
(`⚠ [WAITING]` beside the running count) and Home's `NEEDS ATTENTION` group (`⚠ [WAITING] <run> · 3m`, `↵` opens the
run). `PromptHost` titles a prompt from a run other than the one on screen `▣ Question  from <Flow> · <sprint>`. The
prompt adapter also publishes an `awaiting-input` bus event; `notification-subscriber` turns it into an `attention` OS
notification (`Waiting on you`), honouring `settings.ui.notifications`.

### 5.1 Blocked tasks

A `blocked` task is error-level, never the muted grey a `pending` / `skipped` task gets — a dependency
gate or a self-block still needs the operator's attention, so it must never read as "just hasn't run
yet". Every surface that renders a task's own status agrees on `inkColors.error`:
`STATUS_PRESENTATION.blocked` (the Tasks-panel card header — `task-card-parts.tsx`),
`TASK_STATUS_COLOR.blocked` (the Execute-view sidebar's passive task-nav minimap —
`implement-sidebar.tsx`), and `taskStatusKind('blocked')` (`status-chip.tsx`, the generic
`StatusChip` used wherever a task status renders as a bracketed tag). The glyph is
`glyphFor('blocked')` (△, U+25B3) — the same triangle already reserved for the harness `blocked`
signal kind, reused verbatim on the status card and the sidebar minimap so a blocked row never
reads as an ordinary skip (`phaseDisabled ◌`) or pending (`phasePending ◇`) row.

Rollup counts render as the last bullet-separated, iconless part: `N tasks blocked` in `inkColors.error` on Home's
card, `N blocked` (bold error count + dim label) on the Sprints-list row. Don't prefix it with
`glyphs.warningGlyph` or any other icon — the count + color carries the state on its own. Sprint-detail's own
`Tasks` field is the one exception: it's a plain `FieldList` value (`N (M done · K blocked)`, default weight, no
color) rather than a rollup badge.

The card's `blockedReason` (first line, `⚠` icon, warning tone) renders whether the card is collapsed
or expanded — it's the headline fact. When the block came from a generator `task-blocked` signal that
supplied its own structured triage (`BlockedTask.blockerClass` / `.question` / `.whatUnblocksMe`), the
EXPANDED card additionally shows the concrete question (`?` icon, dim tone) and what would unblock it
(`→` icon, dim tone) — supplementary elaboration, not the headline, so they don't clutter the collapsed
one-liner.

**Chords.** `u` unblocks the focused card's stuck task, on both the Execute-view Tasks panel (settled
runs only — see [§6.2](#62-execute-view-keys--active-when-execute-view-owns-the-focus)) and the
sprint-detail task list (no such gate — it's a browse view, never a live run). Sprint-detail also binds
`B` (jump to the next blocked task, wrapping) so an operator doesn't have to arrow-key past a long task
list to reach a row the header already flagged; its footer hint reads `u unblock` / `B next blocked`,
both gated on a blocked task actually existing. Sprint-detail also binds `r` (always available, mirroring
the Sprints list) to re-read the sprint bundle from disk: this view never polls, so an out-of-process
mutation — `ralphctl sprint reopen <id>` run from another terminal, say — stays invisible here until `r`
re-fetches it. The chord has no footer hint (the strip is already near its 100-column budget when `u` and
`B` show); the help overlay lists it, and the one toast that needs it names it. When an unblock's own sprint reopen is refused (another sprint of the project already holds
it) or stalls short of `active`, the `u` toast's retry clause names the fix in order: run
`ralphctl sprint reopen <id>`, press `r` to reload, then `u` again — the Sprints list's bulk `u` mirrors
the same clause (`unblock-feedback.ts`).

**Prior-work question.** When git holds the task's quarantined rejected diff, `u` asks first (`ui/shared/prior-work.ts`,
asked through `InteractivePrompt` by `useUnblockTask`): a single `askChoice` (recommended option first — Continue for a
self-block / operator cancel / stuck `in_progress`, Start fresh otherwise) or, from the Sprints list, one
`askMultiChoice` with the recommended-continue rows pre-ticked. Esc writes nothing and toasts `i unblock cancelled`. No
stash, or a stash probe that failed, never asks; a failed probe warns in the toast. The Execute panel has no toast
surface, so its answer shows only through the log line and the next poll (the card notice below).

**Prior-work notices.** One formatter, `priorWorkNotice(task, surface)` (`ui/shared/prior-work-copy.ts`), returns
`{tone, icon, text}` for the rejected-diff row on a task card; Execute feeds it through the `priorWorkById` overlay (its own
`IndentedNotice` beside the blocked reason, never folded into it) and Sprint detail renders it on collapsed and expanded
cards. A stamp on the current (running) attempt beats the task-level `quarantinedDiff` fact. Glyphs and tones are tokens only.

| State                    | Tone        | Text                                                                                                                          |
| ------------------------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| blocked + stash          | dim `i`     | `rejected diff kept in git stash · <stat> · u decides what the next attempt does` (Sprint detail: `u unblocks and decides …`) |
| todo, chose fresh        | dim `i`     | `next attempt starts fresh · rejected diff stays in git stash (<stat>)`                                                       |
| todo, chose continue     | dim `↻`     | `next attempt continues from the rejected diff · <stat>`                                                                      |
| todo, no recorded choice | dim `↻`     | `next attempt restores the rejected diff in git stash (no choice recorded)`                                                   |
| attempt restored         | dim `↻`     | `continued from earlier rejected work · <stat>`                                                                               |
| attempt kept-by-choice   | dim `i`     | `started fresh by choice · rejected diff still in git stash`                                                                  |
| attempt not-restored     | warning `⚠` | `earlier rejected work not restored — <reason>; still in git stash`                                                           |

Toast copy for the unblock outcomes (`✓ unblocked "<name>" — next attempt continues from its rejected diff (<stat>)` /
`… starts fresh; its rejected diff stays in git stash`, `⚠` when the stash probe failed, `i unblock cancelled — "<name>" is
still blocked`, and the bulk summary) lives in `prior-work.ts` / `unblock-feedback.ts`; the bulk question's rows read
`<name> — <stat> · <why it stopped>`.

**Anchoring.** Once a run settles, the Tasks panel collapses to `SettledTaskList`; no card opens by itself. The cursor,
and with it the visible window, starts on the task the run stopped in, else the first `blocked` one, else the last, so
a task blocked early in a long list is never hidden behind an "N more above" cue. Closing an opened card returns the
cursor to it.

**Reconciling a live trace against the polled entity.** The Execute view's bucketed trace and the polled
task list can disagree for two reasons, both corrected wherever a bucket drives a status-sensitive
surface (a card glyph, a done/total count, the sidebar minimap): an own-failure block renders `pending`
once `u` revives the task with an empty attempt ledger and an archived `retiredAttempts` entry to show
for it, and a CASCADE-cleared dependent — blocked only because its prerequisite never finished — also
renders `pending` once `u` on the root clears it back to `todo`, even though a pure dependent archives
no `retiredAttempts` (it never ran an attempt of its own). The cascade-clear correction applies only
once the producing run has settled; while a run is still live, a `todo` snapshot there is
indistinguishable from the dependency gate's own in-flight block not yet reaching the next poll. The
revived-root correction has no such gate — it fires live-run or not, since unblocking (Sprint-detail's
`u` is never gated on run liveness) can happen while other tasks in the same run are still executing,
e.g. after `D` (Detach) backgrounds a run whose own-failure block already settled that task's trace.

### 5.1a Interrupted tasks

A task is **interrupted** when it is `in_progress`, its last attempt is still `running`, and no implement run of this
process owns the sprint — the harness died mid-attempt (crash, `kill -9`, power loss). One predicate
(`ui/shared/interrupted-tasks.ts`, `interruptedTasksOf`) feeds every surface so they never disagree:

- **Home › NEEDS ATTENTION** — first group, cursor seeded on it: `"<task>" was interrupted · attempt N · 12m ago` (age of
  the dead run's last write, else of the attempt's start). The focused description says only what was learned from
  disk: `N uncommitted changes` (the task's worktree, else its repository), `session resumable` or `no session to
resume, restarts from the brief`, then `↵ resumes Implement`; unknown facts are omitted, never guessed. `↵` launches
  Implement through the normal launcher (same pickers); the dead run's stale record is dismissed only after that
  launch actually started, so a cancelled or refused launch keeps it. More than 3 fold into `N more interrupted —
resume picks them all up`. While another live ralphctl process owns the sprint (rechecked every 5s) no task is
  listed as interrupted, because its `running` attempt is in flight there. Home names that process instead and reloads
  once it stops.
- **Sessions** — each record whose owner is gone is a row (`[INTERRUPTED]` chip, flow, elapsed) under the live
  sessions; `↵` = `resume on Home`, `d` = dismiss the record (only an interrupted one — a live run's is never removed).

## 6. Navigation contract

### 6.1 Global hotkeys — owned by the router

These work from **every** view. Don't override them.

| Key                 | Action                                                           |
| ------------------- | ---------------------------------------------------------------- |
| `Esc`               | Pop one frame (no-op at root)                                    |
| `h`                 | Home                                                             |
| `n`                 | New flow (flows view)                                            |
| `Tab` / `Shift+Tab` | Cycle running flow (next / prev)                                 |
| `Ctrl+1..9`         | Jump to running flow (Nth running session)                       |
| `x`                 | Sessions view                                                    |
| `s`                 | Settings                                                         |
| `!`                 | Doctor                                                           |
| `b`                 | Toggle banner compact ↔ full                                     |
| `g`                 | Progress overlay (reads `progress.md` from disk)                 |
| `y`                 | Yank active-task summary to clipboard                            |
| `P`                 | Open project picker (cross-project)                              |
| `S`                 | Open sprint picker (cross-project)                               |
| `?`                 | Help overlay                                                     |
| `q`                 | Quit (Home root only; never through a prompt or an open overlay) |
| `Ctrl+C`            | Quit from anywhere — asks first when runs are live (§ 6.5)       |

Switch between running flows via `Tab` / `Shift+Tab` (cycle next / prev) or `Ctrl+1..9` (jump to the Nth
running session); the Sessions view (`x`) lists them all. Both chords cycle / jump over RUNNING sessions
only and are suspended while a prompt or overlay is mounted.

### 6.2 Execute-view keys — active when Execute view owns the focus

| Key       | Action                                                                                 |
| --------- | -------------------------------------------------------------------------------------- |
| `j` / `↓` | Next task card / row                                                                   |
| `k` / `↑` | Previous task card / row                                                               |
| `Enter`   | Live: expand / collapse card or commit row. Settled: Home                              |
| `Space`   | Live: same as `Enter`. Settled: open the focused task's card                           |
| `Esc`     | Collapse / close the expanded card; on a settled run with none open, Home              |
| `e`       | Expand done-criteria for the active card                                               |
| `v`       | Open the focused card's evaluation verdict (`evaluation.md`)                           |
| `c`       | Open cancel-scope picker (attempt vs flow)                                             |
| `D`       | Detach (background the flow)                                                           |
| `r`       | Settled run only — Flows on top of Home, so launch triggers are re-evaluated           |
| `u`       | Settled run only, with a blocked task focused — unblock it ([§5.1](#51-blocked-tasks)) |

`c` / `D` are live only while the chain runs; `r` only once it has settled, so the two sets never
contend. A settled run's hint strip reads `↵ home · r flows · space open task · g progress · v evaluation`
(`r re-run` after a failed or stopped run, `space close task` while a card is open; `g` is the global
progress-overlay chord — hinted here, handled globally, never bound twice), plus a trailing
`u unblock` once the run left a task blocked. `space`, `v` and `u` are hinted only while a task list is on
screen. `u` is advertised ONLY in the settled set: the Tasks
panel's own `u` chord is a no-op while a run is live (blocked-task ids are forced empty mid-run — a
polled entity can flip `blocked` while the in-memory run still thinks it owns the task, and honouring
`u` there would race the run's own write), so hinting it during a run would advertise a key whose
handler rejects every press — the thing the hint-strip invariant in
[§6.3](#63-view-local-keys--declared-once-via-useviewkeys) forbids.

`v` is hinted on both halves (a failed round mid-run is exactly when the critique is wanted) and gated
on some task having recorded a verdict. OPENING is view-local — only a view knows which card the cursor
is on — while CLOSING (`Esc` / `v`) is global, so it wins over the hidden view underneath. Sprint-detail
binds the same `v` on a focused task row; the two surfaces are never mounted at once.

### 6.2a Sprint picker keys — active when the `S` picker overlay is open

| Key | Action                                             |
| --- | -------------------------------------------------- |
| `t` | Toggle scope — all projects ↔ current project only |
| `f` | Toggle hide-done — hide / show `done` sprints      |

The picker is opened globally via `S`; `t` and `f` are its view-local keys and are registered in `keyboard-map.ts`
alongside the other `pickerKeys`. Any new picker keys follow the same pattern.

### 6.3 View-local keys — declared once via `useViewKeys`

A view declares its local keys ONE time. `useViewKeys` mounts the `useInput` dispatcher and feeds
the status-bar hint strip from the same array, so a key can never be advertised as live while its
handler rejects it.

```tsx
useViewKeys(
  [
    { keys: ['↑', '↓', 'j', 'k'], hint: 'move' }, // no `run` — the list primitive owns these
    { keys: ['↵'], hint: 'open' },
    { keys: ['b'], hint: 'browse', run: () => browse(focused) },
    { keys: ['u'], hint: `unblock (${String(stuckCount)})`, enabled: stuckCount > 0 },
  ],
  { active: !modalOpen }
);
```

- `keys` are the literal input strings the binding claims, and (joined by `/`) its status-bar
  spelling. Omit `run` for an entry that only documents a key another primitive owns.
- `enabled: false` mutes the handler AND drops the hint — for a key that genuinely does nothing
  in the current state.
- `hidden: true` drops the hint but keeps the handler — for a key that IS inert but whose handler
  exists to say why (a silent swallow reads as a bug to anyone who found the key in `?`).
- `active: false` mutes the whole dispatcher while a modal / confirm overlay owns the keyboard;
  hints are unaffected, so the strip keeps describing the screen underneath. The exception is a prompt,
  which reduces the footer to `ctrl+c quit`.

A view that publishes hints without owning any local keys can still call `useViewHints` directly.

Canonical vocabulary — reuse these spellings so users build one mental model:

| Key                                | Action                                |
| ---------------------------------- | ------------------------------------- |
| `↑/↓`                              | move cursor                           |
| `←/→`                              | switch panes / prev/next page         |
| `Enter`                            | confirm / open / run                  |
| `Space`                            | toggle / multi-select                 |
| `Tab` / `Shift+Tab`                | next / prev field                     |
| `↵` / `\↵`                         | submit / newline in multi-line editor |
| a single letter (`b`, `r`, `n`, …) | the view's primary action             |

Rules:

- **Any undocumented key is a bug.** If a view responds to it, hint for it — with `useViewKeys`
  the two come from the same entry, so the only way to break this is `hidden: true`, which owes a
  comment naming the reason.
- `Enter` on a terminal/result state pops the view (a settled Execute run goes Home).
- `Esc` inside a submode returns to the parent mode before being claimed by the router.

### 6.4 Windowed-list navigation contract

Every long, scrollable, homogeneous item list mounts through the windowed-list primitive
(`src/application/ui/tui/components/windowed-list.tsx` — `computeListWindow` / `useListWindow` /
`WindowedList` / `OverflowRow`). The primitive owns the cursor and the keyboard so navigation is
identical on every list surface. The map of record is `listKeys` in `keyboard-map.ts`.

**Four key groups** (all handled by `useListWindow`, gated by its `active` flag):

| Group          | Keys            | Action                |
| -------------- | --------------- | --------------------- |
| Move (primary) | `↑` / `↓`       | move cursor one row   |
| Move (alias)   | `j` / `k`       | move cursor one row   |
| Page           | `PgUp` / `PgDn` | move by `visibleRows` |
| Jump           | `Home` / `End`  | first / last item     |

`↵` (Enter / Return) submits the focused item. `g`/`G` vim aliases are absent from `useListWindow` — `g` is bound globally to the progress overlay and would double-fire on list surfaces; `Home`/`End` cover the same ground without the conflict.

**Arrows are primary; `j`/`k` are a global alias.** Advertise `↑/↓` in a view's `useViewHints` when
the view shows a nav hint. **Do not list `j`/`k` (or `PgUp`/`PgDn` / `Home`/`End`) in per-view hints**
— they apply to every list and are documented once in the help overlay's `Lists` section (generated
from `listKeys`). A per-view hint strip names only the view's own keys plus the primary `↑/↓` move.

**Canonical `useViewHints` spellings.** Reuse the [§6.3](#63-view-local-keys--declared-once-via-useviewkeys)
vocabulary: `↑/↓` → `move`, `Enter` → `open` / `confirm` / `run`. Inline-detail lists use
`Enter` → `expand/collapse` ([§7.2](#72-list-views)).

**Overflow-row rule.** When the list is taller than the viewport, `OverflowRow` renders a dim
`▴ N more` cue above the window and a `▾ N more` cue below it (`glyphs.moreAbove` / `glyphs.moreBelow`).
Never render a list longer than its window — the primitive slices before `.map()` by construction,
satisfying the [§7.6](#76-render-caps-for-list-data) cap.

**Id-based cursor rule.** `useListWindow` stores the cursor as the focused item's **id** (via the
required `getId` prop), not its index. A reorder or eviction keeps focus on the same logical item —
or snaps to the nearest survivor by prior index — instead of teleporting to whatever now sits at the
old index. Always pass a stable id; never re-key a windowed list by array index.

**`suppressScrollArrows` rule.** A view that owns a list cursor AND whose content can exceed the
viewport must pass `suppressScrollArrows` to its `ViewShell` so the page-level `ScrollRegion` does
not double-handle `↑/↓` / `PgUp`/`PgDn`. The list cursor wins; the page scroll yields. Views without
a list cursor leave `ScrollRegion` to handle arrows normally. Two exceptions: a page holding an `ActionMenu` yields the
arrow and page keys without the prop (its rows register with the region, which prints the overflow cues), and a settled
Execute run with a task card open gets the scroll keys back, since the card has no cursor.

### 6.5 Keyboard ownership — one owner per keystroke

- **An open overlay outranks a hidden prompt.** Help, progress, evaluation and the quit confirm hide the view and any
  queued prompt beneath them; `useGlobalKeys` keeps handling overlays while a prompt mutes the ambient keys, and
  prompt components read input through `usePromptInput`, which is inactive while `ui.overlayOpen`. `esc` closes the
  overlay and the prompt answers afterwards; `Enter` never answers a prompt you cannot see.
- **View keys are muted under overlays**: `useViewKeys` is inactive while any overlay (help included) is open, and a
  `ctrl` / `meta` chord never lands on a bare-letter binding (`ctrl+c` is never `c`). Binding tokens `↵` and `space`
  match by name.
- **Global letters yield to the view that owns them** — before adding a global letter, grep `use-global-keys.ts`; `g`
  is the progress overlay and is never a scroll key.

### 6.5a Quit with live runs

`q` (Home root) and `Ctrl+C` (anywhere, even while a run waits on a prompt) quit at once when no session is running.
With one or more running they open `QuitConfirmOverlay`: `N run(s) live — quit stops them? [y/N]`, default No. `n` /
`esc` / `↵` / `q` / `Ctrl+C` keep everything running; `y` calls `inProcessRuns.abortAll('quit')` (each run stops
cleanly, its AI CLI children exit, its record is removed), dismisses any prompt no run owns, and exits when that
settles — or after 5s, when the AI CLI process groups are killed and the exit leaves a one-line note in the shell.
While it stops, the card says so and `Ctrl+C` quits immediately. The app, not Ink, owns `Ctrl+C`
(`render(…, { exitOnCtrlC: false })`).

## 7. View patterns

Each view type has one shape. Don't invent a new one.

### 7.1 Workflow views (create / edit / remove / configure)

```tsx
<ViewShell title="CREATE SPRINT">
  {phase.kind === 'running' && <Spinner label={phase.label} />}
  {phase.kind === 'done' && <Card tone="success" …/>}
  {phase.kind === 'error' && <Card tone="error" …/>}
</ViewShell>
```

Reserve `<ResultCard kind="success|attention|failed|aborted" />` for the card at the top of a settled run; ordinary
views terminate with `Card`.

- Drive phase state from local React state or `useReducer`.
- `phase.step` drives the spinner label — set it before each prompt.
- `Enter` on a terminal outcome card pops the view.

### 7.2 List views

- `WindowedList` (via `useListWindow` + `WindowedList`) with `↑/↓ · Enter open · Esc back`. See [§6.4](#64-windowed-list-navigation-contract) for the full key contract.
- Empty state → `EmptyState` or `Card tone="info"` with a next-step pointer.

**Inline-detail toggle variant.** For lists where the parent is short and the detail content fits below in
5–10 rows (today: ticket-list, task-list), `Enter` is allowed to toggle an inline detail card beneath the
highlighted row instead of pushing a separate show view. This keeps the user in one frame and removes a Back
step. When using this variant:

- The view-local hint MUST read `Enter expand/collapse` (not `Enter view detail`).
- Pressing `Enter` a second time on the same row collapses; moving the cursor while
  expanded collapses the previous and expands the new selection.
- Use a `<FieldList>` for the detail body so it visually matches the show-view shape.

For lists with long detail content or where the detail view itself has actions
(e.g. project-detail with repo CRUD), use the standard drill-in pattern (Enter
pushes a dedicated `*-detail-view.tsx`).

### 7.3 Detail views

- `FieldList` for metadata.
- `StatusChip` for lifecycle state.
- Detail views are primarily read-only browse surfaces. An explicit `m` chord is allowed to make the viewed entity current when opening the detail must not implicitly switch the selection (e.g. `ProjectsView` and `ProjectDetailView` — browsing must not clear the sprint cursor as a side effect).
- **Execute view is the one deliberate exception.** Focusing a session (Tab / Ctrl+1..9 / Sessions-open) auto-converges the global selection onto that run's pinned sprint — unlike Projects/Sprint-detail browsing, this view IS the thing currently being worked, so `n → Flows` must target what's on screen, not a stale pick from before the focus switch. The convergence is non-persisting (an exploratory Tab-cycle through old sessions must never corrupt the next boot's default sprint — see `selection-context.tsx`'s `followFocusedRun`) and fires the "✓ now on …" toast so the switch is visible, never silent.

### 7.4 Phase views (refine / plan / implement / review)

- Behave like a workflow view: `SectionStamp`, phase state, an outcome card for the terminal state.
- A settled Execute run leads with that card, then the collapsed tasks, then the header card as run details.
  A create-sprint run that completes on screen goes straight to Home instead.
- No bespoke input handlers — everything goes through the injected `InteractivePrompt` port.

### 7.5 Settings view — section tabs

`SettingsView` is the only configuration surface dense enough to need an in-view nav primitive.
It uses a **segmented section strip** (text tabs, no chrome) along the top: `← / →` cycle
sections; `↑ / ↓` navigate fields inside the active section; `↵ / e` opens the editor for the
focused field. Only one section's fields render at a time. The view lands on **Overview** (read-only: tool and model
per step, tools found on this machine). The page scrolls to keep the focused row visible, and sections with more than
six fields show a `3/10` position cue. **Presets** are grouped by family with a one-line explanation each, name the one
in use (or `custom`), dim those whose tool is missing, and list what will change before applying. The escalation ladder
under Harness shows the generator's tool and your own overrides only.

**Why tabs over collapsible cards or a two-pane split.** A flat scroll listed ~30 editable rows
in one column; the cursor path from the first preset button to the last harness budget was a
keypress-counting exercise. Three candidate fixes:

- **Collapsible cards** (one expanded at a time) — saves vertical space but keeps every label
  on screen and still requires the user to land on the right header before the editable rows
  appear. The collapsed strip is busier than a tab row.
- **Two-pane layout** (left section list, right active section body) — clean at wide widths but
  forces a `←/→` pane-switch idiom that fights every other list view in the app (where `←/→`
  pages or does nothing) and degrades to a single-column stack below ~140 cols anyway.
- **Section tabs** — one horizontal strip, one body card below it. Discoverable (every section
  label is always on screen), bounded (the per-section row count is the per-section keypress
  budget), and the `←/→` idiom matches the canonical "prev/next page" vocabulary in
  [§6.3](#63-view-local-keys--declared-once-via-useviewkeys).

Per-section row counts: `Overview 0`, `Presets 26`, `Global 1`, `Refine 3`, `Plan 3`,
`Implement 6` (generator triple + evaluator triple), `Readiness 3`, `Ideate 3`, `Create-PR 3`,
`Harness 10` (nine scalar/select rows + one `map-add` action row; grows by one `map-entry` row per
user-defined escalation-map override), `Other 2`, `Storage 0` (read-only). Presets is the largest
section; among the rest, Harness is the largest.

**Responsive fallback.** The section strip uses `flexWrap="wrap"`, so on terminals narrower
than the strip's natural width (the default 12 labels) the strip wraps onto a
second row. The body card below the strip is a stock `<Card>` — it follows the same
single-column layout at every breakpoint, since the per-section field lists are short enough
that wrapping was never the bottleneck. No special handling at `sm` is needed beyond the strip
wrap; the active-section glyph (`▸`) keeps the focused label identifiable even when wrapped.

**Model field is catalog-only.** The per-flow model row mounts a `SelectPrompt` populated from
the active provider's catalog. There is no "+ custom" / free-text affordance; pinning to an
off-catalog model is done by editing the settings file directly (or via `ralphctl settings set
ai.<flow>.model <id>`). The read side still shows whatever is persisted — an off-catalog model
remains visible on screen until the user picks a catalog entry to overwrite it.

### 7.6 Render caps for list data

Every list rendered from chain trace, event-bus, or harness-signal data MUST `.slice(-max)` before `.map()` to JSX, with
an elision row above the rendered tail when truncated. Exception: lists with a hard domain bound (legend entries,
settings options, fixed phase order) may render in full — comment the bound at the call site.

Spinner state lives in the leaf `<Spinner />` component (`src/application/ui/tui/components/spinner.tsx`). Don't call
`useSpinnerFrame` from a component that renders a subtree larger than itself — the 90 ms re-render propagates. Use
`<Spinner active … />` instead.

### 7.7 Housekeeping + Doctor

**Housekeeping** (`H` on Home › SYSTEM) is a dry run first: the scan lists reclaimable data in four groups (orphan
sprints, orphan memory, old done sprints, old runs) with sizes, nothing deleted. `space` marks a row, `a` marks all,
`c` clears, `↵` opens a `ConfirmCard` (default No) naming the count, bytes and groups, then purges and rescans. The
purge refuses while a flow runs, and says so.

**Doctor** (`!`) leads with what is wrong: groups ordered worst-first, probes inside a group worst-first, passing probes
collapsed behind `✓ N passed` (`↵` shows / hides them). A probe hint that embeds a path is shortened in the middle of the
path (`fitLineWithPath`), never mid-word.

**Removing data.** Sprint and project removal go through `deps.sprintRemoval` / `deps.projectRemoval`, so a running flow
refuses honestly (`✗ A flow is running…`). Removing a project that owns sprints or memory asks a second, separate
`ConfirmCard` (default No) for that cascade; answering No leaves them as orphans Housekeeping can clear. A
confirmation that follows the last row's removal renders under the empty state, not inside the vanished list.

### 7.8 Flow-step display

Every launchable flow shows its progress as **main steps** (what is left) and **sub-steps** (what is running now),
built from the chain's plan tree plus the live trace and in-flight starts (`runtime/flow-progress.ts`, pure). Hierarchy
comes from the element tree, never from parsing name strings.

- **Main steps** are the top-level steps of the flow. A leading run of bookkeeping steps folds into one `Prepare`
  row and a trailing run into `Finish`. Implement reads `Prepare → Run tasks n/N → Finish`.
- **Hidden steps.** Bookkeeping steps (`display.internal`) don't show. A failed or aborted one pins itself visible.
  While one is the running step, its nearest visible parent shows it as a dim tail (`◆ Attempt 1/3 · Settle attempt`)
  so there is never dead air. A guard-skipped step below the top level is hidden; at the top level it shows
  `◌ … · skipped`.
- **Expansion.** Only the active path and the path to a failed step expand; everything else is one row. A finished
  collapsed row shows `· N steps · dur`. Several steps can run at once under parallel waves.
- **Loops.** The running iteration reads `<label> n/max`. Each finished iteration is one row with its duration and
  verdict chip (`✓`, `✗ dimensions`, `?` malformed). After 3 finished iterations the older ones fold into `▴ k earlier`.
  A body of three or fewer visible steps renders inline: `◆ Round 2/5 · ⠼ Generate · ◇ Evaluate`. A round whose
  verdict failed keeps its `■` status glyph; the chip carries the `✗`.
- **Fan-out.** A row over per-task items shows `done/total` and never expands in the Steps tree — the Tasks panel owns
  the detail, with `TaskStepTree` inside each expanded card. Per-ticket items (refine) expand to one row per ticket,
  labelled with the ticket title.
- **Failure.** The first failed step is pinned and the tree anchors on it; its message sits on its own row below,
  never inline. The strip right-aligns `failed at <label> · <work item>`.
- **Waiting.** While the flow waits on the operator (§ 5.0) the running step is `⚠ … waiting on you` and nothing spins.

Status glyphs reuse the existing tokens: `phaseDone ■` completed, `phaseActive ◆` running composite (a spinner on
a running leaf), `warningGlyph ⚠` waiting / aborted, `cross ✗` failed, `phaseDisabled ◌` skipped, `phasePending ◇`
pending (dim). Depth is `spacing.indent` per level (§ 2.2).

**Where it renders**, by width (the gate for a Tasks panel is structural — whether the flow has task work items):

| Width                         | Task flows (implement)                                                                                                        | Other flows (plan, refine, review, …)                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| ≥ 140 (`lg`+, sidebar layout) | Strip in header. Sidebar Steps = `FlowStepsTree` (3-row floor taken from the task minimap). Main = Tasks with `TaskStepTree`. | Strip in header. Main = `FlowStepsTree`, full height. No sidebar Steps. |
| 100–139 (`md`, compact)       | Strip in header. No rail column; Tasks takes the full width.                                                                  | Strip in header. Steps section = `FlowStepsTree`, full width.           |
| < 100                         | Strip in header (degrades). Tasks section.                                                                                    | Strip in header. Steps section.                                         |

**Strip degradation** (`fitStepStrip`): full labels, then glyph-only for every step but the active one, then the
active step alone (`◆ Run tasks 1/5 · 2/3`). The position (`step k/N`) or the failure locator stays right-aligned.
The row budget of a step tree is derived from the terminal rows; while a task runs, cross-task notes cap at two rows
plus `▴ N more`.

## 8. Copy & tone

### 8.1 Spinner labels

Imperative, present-continuous, one trailing ellipsis. Describe what **the harness** is doing, not what the
user is about to do.

| ✅                     | ❌                                             |
| ---------------------- | ---------------------------------------------- |
| `Loading sprints…`     | `Waiting for sprints…`                         |
| `Saving ticket…`       | `Ticket save in progress…`                     |
| `Fetching issue data…` | `Downloading issue data…`                      |
| `Generating tasks…`    | `AI is thinking…`                              |
|                        | `Type the sprint name…` (that's a prompt hint) |

### 8.2 Empty / error / next-step copy

- **Empty:** state the absence, then the next step. `No sprints yet.` + `Open Sprints ▸ Create sprint.`
- **Error:** state what failed, then what the user can do. Avoid stack traces in the card body.
- **Next step:** single-verb imperative. `Approve requirements.` `Confirm task list.`

### 8.3 Status words

Use one spelling everywhere. `DRAFT`, `PLANNED`, `ACTIVE`, `REVIEW`, `DONE`, `TODO`, `IN PROGRESS`, `BLOCKED`,
`FAILED`. No mixed case (`In Progress`, `in progress`). No synonyms (`complete` vs `done`).

### 8.4 Step labels

Step labels (`Element.label`, shown in the strip and trees) are copy, not identifiers.

- Sentence case, imperative verb plus object: `Check working tree`, `Settle attempt`. Max 24 characters.
- A per-repo step takes the suffix ` · <repo basename>`.
- No ids, no paths, no flow name.
- Bookkeeping steps get a label too — they surface as a tail when running, or when they fail.
- A work-item root's label is the task name or ticket title; that is the one place user content appears.

`tests/unit/application/flows/plan-tree-labels.test.ts` fences the length, id and path rules over every flow's plan tree.

## 9. Anti-patterns (non-negotiables)

- ❌ Hardcoded hex — always `inkColors.*`.
- ❌ Inline unicode glyph — always `glyphs.*`.
- ❌ Magic spacing number — always `spacing.*`.
- ❌ Raw emoji inside an Ink view.
- ❌ View renders its own header / hint strip / status bar.
- ❌ View calls `console.log` / writes stdout directly — use the injected `Logger`.
- ❌ View calls a use case directly — use flow factories from `src/application/flows/<flow>/` and the chain runner.
  **Escape hatch:** a single-shot mutation with no registered flow (manual task unblock, cancel the
  active task, launch a flow session) goes through a runtime hook under
  `src/application/ui/tui/runtime/` — `useUnblockTask`, `useLaunchCreateSprint`. The hook closes over
  `useDeps()` and assembles the use-case argument once; the view supplies only what it knows and never
  names a use case or reaches into `AppDeps`. Reach for this only when there is genuinely no chain to
  run — inventing a one-leaf chain to satisfy the layering buys nothing. Anything with steps, prompts,
  or a trace is a flow.
- ❌ View mounts a prompt outside the injected `InteractivePrompt` port.
- ❌ Mixing `<Text color={inkColors.error}>` with `ResultCard` in the same state.
- ❌ New prompt component — reuse the `InteractivePrompt` port + `createInkInteractivePrompt`.
- ❌ Barrel `index.ts` files — every import points to its source module.

## 10. When to extend vs. reuse

Before adding anything new, work this ladder top-down:

1. **Does a token cover it?** Add color/glyph/spacing via `tokens.ts`, not ad-hoc.
2. **Does an existing component render it?** `ResultCard` + `FieldList` + `StatusChip` + `Spinner` handle ~80% of
   states.
3. **Is it a new state surface?** Add a `ResultCard` `kind`, don't build a parallel card.
4. **Is it a new view shape?** Describe it here first (add a § 7 subsection), then build it.
5. **Is it a new prompt kind?** Add a method to the `InteractivePrompt` port + a prompt component under
   `src/application/ui/tui/prompts/`.

If you reach step 4 or 5, open a design note before the PR — this document should change with the code.

## 11. Checklist for new views

Run this before opening a PR on a new TUI surface:

- [ ] Wrapped in `<ViewShell>` (not bare, unless Home).
- [ ] Title is an ALL-CAPS `SectionStamp`.
- [ ] Every color / glyph / spacing value comes from `tokens.ts`.
- [ ] All interaction is an `InteractivePrompt` call.
- [ ] `useViewHints([…])` lists every key the view responds to.
- [ ] Loading state uses `<Spinner>`; terminal states use a `Card` (on a settled Execute run, `<ResultCard>`).
- [ ] No use-case or adapter imported directly — flow factory or injected port only.
- [ ] A test asserts the happy path renders the terminal outcome card (a `Card tone="success"`, or a chain-settlement
      `ResultCard kind="success"`).
- [ ] `pnpm typecheck && pnpm lint && pnpm test` all green.
