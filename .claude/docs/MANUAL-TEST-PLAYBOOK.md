# Manual TUI Test Playbook

Automated tests pass on code-level invariants but can't see the alt-screen, the keystroke timing, or the AI
CLI handover. **Before claiming a TUI feature "ready", walk through this playbook in a real terminal.** Each
scenario is a known regression or a contract the agent is supposed to honour.

If you find a deviation, file it as a one-line bullet under "Known issues" at the bottom and link the commit
that fixes it.

## Setup

```bash
pnpm install
pnpm dev    # runs ralphctl from src against the real ~/.ralphctl/ data
```

If you want a clean slate:

```bash
RALPHCTL_HOME=/tmp/ralphctl-test-$RANDOM pnpm dev
```

Use a real terminal (iTerm, Terminal.app, alacritty, kitty). Don't test inside VS Code's integrated terminal —
its alt-screen behaviour differs.

---

## Scenario 1 — readiness check on a repo

**Setup:** at least one project registered with one repository.

1. From the Home action menu, press `p` to open the Projects view
2. Drill into a project → repository detail
3. Pick the "Run readiness" flow
4. **Expected:** routed to Execute view, project/repo selection prompt appears over a quiet canvas
5. Confirm → AI CLI takes over the full terminal (alt-screen exits, the AI's own UI appears). The ralphctl
   banner is GONE during the session.
6. Have a brief conversation with the AI, exit
7. **Expected:** ralphctl re-appears with the alt-screen restored, the chain advances to the
   `agents-md` confirmation prompt
8. **Expected:** prompt shows the AI's suggestion as the default. Type `c` somewhere in the field — confirm
   it does NOT trigger a global hotkey on the underlying execute view.
9. Submit each confirm prompt
10. **Expected:** the settled page opens on a result card reading `✓ Readiness finished`. The breadcrumb shows the path.
11. Press Esc back to Home

---

## Scenario 2 — refining tickets (interactive)

**Setup:** a draft sprint with at least 2 tickets, all `pending`.

1. From Home (or the flows view), select the **Refine** flow
2. **Expected:** routed to Execute view, `refine <sprint-id>` in breadcrumb. Per-ticket "Start refinement
   session for this ticket?" confirm appears (each ticket asks individually)
3. Press Enter to accept first ticket
4. **Expected:** AI CLI takes over with full UI for ticket 1. The TUI is hidden during the session.
5. Have a conversation; the AI emits its approved requirements as a `refined-ticket` signal into `signals.json` when
   done, then exit
6. **Expected:** ralphctl re-appears with the parsed requirements shown inline, then an approval
   prompt titled `Approve refined requirements for "<ticket title>"?` that shows the proposed body
   inline, offering choices Approve / Edit / Reject. "Post as comment" appears only when the ticket
   has a linked issue. Pressing Enter selects Approve (the default).
7. Press Enter to approve
8. **Expected:** ticket 1 transitions to `approved`, sprint saved, chain moves to ticket 2
9. Repeat for ticket 2
10. **Expected:** session completes once all tickets done. Press Enter — lands on Home with the same
    project/sprint still selected. the stage line's Refine is now ■ done.

**Negative tests:**

- Press `s` while typing the requirements text → must NOT open Settings overlay
- Press `b` while typing a description → must NOT open browse menu
- Press Tab inside a prompt → must go to the prompt's next field, not cycle flow sessions
- Press Esc inside a prompt → cancels the prompt, doesn't pop the view

---

## Scenario 3 — planning (interactive)

**Setup:** a draft sprint with all tickets `approved`.

1. From Home, select the **Plan** flow
2. **Expected:** routed to Execute view, `plan <sprint-id>` in breadcrumb
3. **Expected:** repo selection prompt appears (which repos to explore)
4. Pick repos → confirm
5. **Expected:** AI CLI takes over with full UI; the prompt instructs it to read the ticket requirements +
   write the dependency-ordered task array as a `task-plan` signal to `signals.json` in its output directory
   under `<sprintDir>/plan/<run-slug>/`
6. Have a planning conversation, ask the AI to write the file, exit
7. **Expected:** ralphctl re-appears, parsed task list rendered as a table
8. **Expected:** if the plan has an obvious quality gap (a task with no verification criteria, a
   placeholder command, a duplicate criterion id, …), a "Plan check found N issue(s) — advisory, you
   decide:" block renders above the task list, error findings before warnings
9. **Expected:** "Confirm ready to execute?" prompt regardless of findings — the critic never blocks
10. Press Enter
11. **Expected:** tasks saved, session completes. the stage line now marks Implement `◆` with the next
    task count.

---

## Scenario 4 — implement (background-able, sequential)

**Setup:** an active sprint with planned tasks.

1. From Home, select the **Implement** flow
2. **Expected:** session starts, task panel populates with the planned task list (cards collapsed by
   default), the first task transitions to `IN PROGRESS`. Press `j`/`k` to move between cards; press
   `Enter` or `Space` to expand the focused card. Press `e` to expand done-criteria.
3. **Expected:** setup-script runs once per repo — baseline-health chip shows `success` / `failed` /
   `skipped` per repo in the context column (≥180 col terminal). `BaselineHealthCard` lists full history.
4. **Expected:** `round N/M` in the task header updates via `TaskRoundStarted` events (not a ref hack).
   ETA estimate (median of past settled attempts) appears once the first attempt settles.
5. Press `g` to open the progress overlay
6. **Expected:** `progress.md` renders as a full-screen overlay. Press `g` again or `Esc` to close.
7. Press `y` (yank)
8. **Expected:** a brief "Copied to clipboard" `info` banner flashes. Paste confirms the task summary text.
9. Press `b` to toggle banner compact ↔ full. Banner collapses to a single line; pressing `b` restores.
10. Tab away to another running flow OR press the background hotkey (`D`)
11. **Expected:** view pops back to wherever you came from, the `[N] implement <sprint>` indicator stays in
    the Sessions list
12. Open Sessions list, press Enter on the session
13. **Expected:** routed back to Execute view with the live trace + the per-task panel + recent-events tail
14. Watch a task settle:
    - **Expected:** pre-task-verify runs, generator runs, evaluator runs, post-task-verify runs (attribution
      chip: `clean`), task transitions to `DONE`. `TokenBudgetCard` updates in the context column.
15. Press `c` (cancel-scope picker)
16. **Expected:** overlay appears offering "cancel attempt" vs "cancel whole flow". Press `Esc` to dismiss.
17. Confirm cancellation via the overlay — two distinct outcomes depending on which option you chose:
18. **"Stop run now" (cancel-attempt):** the chain is aborted immediately; no repo write for the task — the
    task stays `in_progress` (no repo write occurs). On the next Implement launch it is queued first and
    `start-attempt` settles the aborted attempt in history, then opens a fresh attempt. The attempt header
    reads "attempt N · resumed from aborted M at HH:MM".
    **"Stop and mark blocked" (cancel-flow):** `cancelActiveTaskUseCase` calls `markTaskBlocked(task, 'user
cancel', 'own')` — the task lands `blocked` and is not re-entered automatically. Re-entry requires
    `ralphctl task unblock` (or TUI `u`). The session also aborts after the write.

**Negative tests:**

- Refine / plan / readiness sessions: pressing `D` must do NOTHING (those flows are foreground-only).
- Tab between sessions multiple times → breadcrumb stack must stay flat (`Home › Execute`), never grow.
- Press `g` outside an active sprint → must show an appropriate empty / error state, not crash.

---

## Scenario 5 — forensic CLI commands (export-context + runs)

**Setup:** a sprint that has had at least one implement run (so `progress.md` exists). To exercise the
optional `events.ndjson` step below, run that implement spawn with `RALPHCTL_DEBUG_TRACE=1`.

1. Run `ralphctl export-context --sprint <id> --project <id> --output /tmp/context.md`
2. **Expected:** a markdown digest of the sprint state (sprint + project + tasks) is written to the output
   path; stdout prints a one-line `wrote <path> (<bytes>)` confirmation. Exit 0. No Ink mount. Open the file
   to confirm the task list and sprint metadata are present.
3. (Optional, when `RALPHCTL_DEBUG_TRACE=1` was set during the run) Verify `events.ndjson` contains
   `=== chain-run <id> <flowId> started <iso> ===` / `… completed …` brackets around each run.
4. Run `ralphctl runs list`
5. **Expected:** table of per-run forensic artifacts (run id, flow, started, outcome, step counts). Exit 0.
6. Run `ralphctl runs prune --keep-last 3` (adjust N to taste)
7. **Expected:** older run artifacts removed; the three most recent are retained. Confirm with another
   `ralphctl runs list`.

---

## Scenario 6 — resume after kill

**Setup:** a sprint mid-implement with at least one task `in_progress`.

1. Force-quit ralphctl (`kill -9` the process; a plain `q` / Ctrl+C with a live run asks first — Scenario 25)
2. Re-launch `pnpm dev`
3. Re-enter the **Implement** flow on the same sprint
4. **Expected:** any task left in `in_progress` from the prior run stays `in_progress` and is queued FIRST.
   On its first `start-attempt` the prior `running` attempt is settled as `aborted` (cause
   `harness-interrupted`, visible in the per-task attempts panel) — you WILL see the aborted attempt in history.
   A fresh attempt opens and the task resumes in place; it does not reset to `todo`, and the aborted attempt
   does not use up a `maxAttempts` slot.
5. **Expected:** completed tasks stay `DONE`; planned ones stay `TODO`; no double-execution

For the full crash-and-resume walk-through (interrupted rows, orphaned AI processes), see Scenario 25.

---

## Scenario 7 — keyboard discipline

Test that view-level shortcuts do NOT fire while a prompt owns the keyboard. This is a regression class we
keep fixing.

For every prompt context (an editor, a select, an input):

- Press the letters of common shortcut keys: `b`, `c`, `D`, `g`, `h`, `j`, `k`, `s`, `d`, `y`, `?`, `!`.
  Each should appear as text in the input or navigate the select — never trigger the matching shortcut.
- Press Enter to submit. The prompt resolves; THEN view-level shortcuts resume working.

---

## Scenario 8 — first-launch onboarding

**Setup:** clean data dir (`RALPHCTL_HOME=/tmp/ralphctl-fresh pnpm dev`).

Launch from inside a git repository.

1. **Expected:** `WelcomeView` picks a preset for the AI CLIs found, then routes to Create project
2. **Expected:** the repository you launched from is offered: `Work on this repository?` with `Yes, set up <folder>`
   focused
3. Press `↵` — **expected:** project saved, lands on Home with `Create the first sprint` under the cursor

**8a — zero-CLI keypress gate.** Repeat with no AI CLI on `PATH` (e.g. a scrubbed `PATH` env var).

1. **Expected:** lands on `WelcomeView` showing "No AI coding tool found. Install one of …" plus "Press ↵ to
   continue" — the view holds here instead of auto-routing away
2. Press `↵` (or space) — **expected:** routes to create-project (or Home if a project already exists)
3. Repeat, press `Esc` instead — **expected:** same route; the global back-navigation handler does NOT
   also fire on the same keystroke

---

## Scenario 9 — doctor

1. Press `!` from anywhere (or pick **Doctor** in Home's SYSTEM group)
2. **Expected:** doctor view runs all checks: Node version, git, configured AI provider binary + auth
   (per-provider — Claude/Codex show pass/warn, OpenCode shows credential count, Copilot and Grok
   always show `unknown` since neither CLI has an auth-status verb; Grok: sign in with `grok login`),
   data directory writability, project repos, current sprint health
3. **Expected:** failing rows include a short summary line and (where useful) per-item bullets indented below
4. Press Enter to pop back

---

## Scenario 10 — apply-feedback (review)

**Setup:** a sprint in `review` status (every task `done`).

1. From Home, select the **Review** flow
2. **Expected:** the Execute view opens with no launch question and the multi-line editor prompt asks for feedback
3. Type a short feedback message; `↵` to submit
4. **Expected:** AI CLI takes over; resumes the relevant tasks via session-id resume to apply the feedback
5. AI exits; verify scripts re-run; evaluator re-runs
6. **Expected:** progress.md gets the new round's entries; if `RALPHCTL_DEBUG_TRACE=1` is set, events.ndjson captures
   the trace
7. From the same flow, submit an EMPTY input (just `↵`)
8. **Expected:** the loop exits and the sprint moves to `done` — an empty round is the end-of-review decision
   (WORKFLOWS.md, sprint lifecycle †). With a `blocked` task, a confirm naming it comes first; declining leaves
   the sprint in `review`. With unpromoted learnings, a `Save what the AI learned to <file> …?` confirm (default
   **No**) follows
9. To leave a sprint in `review` instead, cancel the feedback prompt with `esc`

The explicit close is the other door: `ralphctl sprint close <sprint-id>`, or the Close sprint flow in the TUI.

---

## Scenario 11 — step-label rendering in Execute view

**Setup:** a sprint with at least one multi-repo preflight step (so the implement flow generates preflight
leaves whose `name` contains an absolute repo path).

1. Start the **Implement** flow on the sprint
2. Watch the Steps tree and the header step strip as preflight tasks fire
3. **Expected:** the step display shows short labels (e.g. `Check working tree · my-repo`) — NOT the raw
   element name that embeds the absolute path (`preflight-task-1-/Users/...`). Path-jammed names must not
   appear in the Steps tree or the header strip.
4. Resize the terminal narrower (below `lg`, i.e. < 140 cols) so the sidebar layout collapses
5. **Expected:** at the `md` 100–139 breakpoint there is no rail column and the header strip alone names the
   steps. Labels that exceed the budget are clipped with `…` rather than wrapping mid-word or overflowing into
   the adjacent column.
6. Resize back to ≥ 140 cols
7. **Expected:** the sidebar returns and the labels breathe without any layout jitter.

---

## Scenario 12 — cross-project sprint picker

**Setup:** at least two projects registered, each with at least one sprint.

1. From any view, press `S`
2. **Expected:** a cross-project sprint picker opens showing sprints from the current project (if one is
   set) or all sprints when no project is selected. Picker is a modal overlay — global shortcuts must NOT
   fire through it.
3. Press `t` inside the picker
4. **Expected:** scope toggles — if the picker was showing current-project sprints, it now shows all
   sprints across every project; pressing `t` again returns to project scope.
5. Press `f` inside the picker
6. **Expected:** done sprints are hidden (the counter and visible rows reflect only non-done sprints);
   pressing `f` again restores them. When `f` hides everything, a "All sprints here are done (hidden)"
   message with a "Press f to show them" hint renders in place of the list.
7. Navigate the list with `↑`/`↓`, select a sprint from a different project with `Enter`
8. **Expected:** both the active project and active sprint update atomically — the breadcrumb reflects the
   new project/sprint combination (including a `[S]` affordance next to the sprint name), and no partial
   state is visible mid-transition.
9. Press `S` again from Home with NO project loaded
10. **Expected:** picker opens in all-projects scope; `t` and `f` still toggle without crashing.

**Negative tests:**

- Press `b`, `g`, `h`, `?`, etc. while the picker is open → must be absorbed by the picker, not the
  underlying view.
- Press `Esc` → picker closes; the previously selected project/sprint is unchanged.

---

## Scenario 13 — Home digit shortcuts and Projects browse-only behaviour

**Setup:** at least two sprints exist under the current project (so the "switch sprint" section of the
Home action menu shows multiple recent-sprint rows).

1. From Home, note the recent-sprint rows in the "switch sprint" section — up to five are listed
2. Press `1`, then `2` (digit keys)
3. **Expected:** pressing `1` selects the first recent sprint; a `✓ now on <name>` toast flashes above
   the menu. Pressing `2` switches to the second. The breadcrumb `[S]` label updates to reflect each switch.
4. Navigate to Projects (`p` from Home)
5. Move the cursor over a project that is NOT the current one
6. Press `Enter` to open its detail view
7. **Expected:** the breadcrumb right-side still shows the original project and sprint — opening a
   project detail is a browse and must NOT switch the current project or clear the sprint cursor.
8. Press `m` while in the project detail view
9. **Expected:** the project switches to the viewed one; feedback line `✓ now on <project-name>` appears;
   the breadcrumb right-side updates.
10. Press `Esc` back to the Projects list; press `m` on a different focused row without drilling in
11. **Expected:** the project switches directly from the list view; same feedback and breadcrumb update.

**Negative test:** press `Enter` on any project in the list (without `m`) and navigate away — the
original project selection must be unchanged on the breadcrumb.

---

## Scenario 14 — cross-process advisory lock

**Setup:** a sprint with at least one task remaining (`todo`). Two separate terminal tabs.

1. In terminal A, start the **Implement** flow on the sprint — let it reach the first AI session (so the
   lock is held and the heartbeat is running)
2. Within ~5 seconds (before any crash-reclaim threshold), start the **same** Implement flow on the
   **same sprint** in terminal B
3. **Expected:** terminal B immediately shows a warn banner — "Repository lock held by another process —
   could not acquire after retries" — and the chain halts. Terminal A continues running normally.
4. Kill terminal A's process (`Ctrl+C`)
5. Wait ~30 seconds for the default crash-reclaim window (`DEFAULT_STALE_AFTER_MS`) to elapse — the
   heartbeat stops, the lock directory goes stale
6. Re-start the Implement flow in terminal B
7. **Expected:** terminal B acquires the lock and resumes normally — the previously `in_progress` task stays
   `in_progress` and is queued FIRST; `start-attempt` settles the crashed `running` attempt as `aborted`
   (kept in history) and opens a fresh attempt automatically
8. Repeat steps 1–4 but `kill -9` terminal A's ralphctl and re-launch in B immediately — **expected:** a dead
   owner on the same host is reclaimed at once (no ~30 s wait). While A is still alive, B's contention message
   names it: "another ralphctl (pid N) is running implement on this repo"

**Negative tests:**

- Do NOT manually delete the `<stateRoot>/locks/repo-<hash>.lock/` directory while a holder is alive —
  the compromised-lock path should trigger an `AbortError` tear-down, not a silent hang.
- Verify no double-execution: tasks completed in terminal A before the kill must remain `done` after
  terminal B resumes.

---

## Scenario 15 — OpenCode backend, zero-auth free tier

**Setup:** `opencode` CLI installed (`npm i -g opencode-ai@1`), no credentials configured. Stamp the whole `ai`
section onto OpenCode's free tier first:

```bash
ralphctl settings apply-preset opencode-only
```

**15a — interactive flow (refine):**

1. Register a project with at least one draft-sprint ticket in `pending`
2. From Home, select the **Refine** flow
3. Accept the per-ticket confirm prompt
4. **Expected:** `opencode` takes over the full terminal (alt-screen exits, OpenCode's own UI appears);
   converse briefly, then exit
5. **Pass condition:** ralphctl re-appears with the parsed refined requirements shown inline — this only
   happens if OpenCode actually wrote a `refined-ticket` signal into `signals.json` under
   `<sprintDir>/refinement/<ticket-slug>/`. Confirm the file exists and is non-empty
6. Approve the requirements; ticket transitions to `approved`

**15b — headless flow (readiness):**

1. From the same project, run the **Run readiness** flow (Projects → repository detail → "Run readiness")
2. Confirm the project/repo selection prompt
3. **Expected:** the flow runs headless (no OpenCode UI takeover) and returns to the `agents-md` confirmation
   prompt with the AI's suggested content shown as the default
4. **Pass condition:** a `signals.json` file exists under the run's output directory
   (`ralphctl runs list --flow readiness` to find it) and the readiness result card shows
   `✓ Readiness — <project-name> — completed`
5. Submit the confirm prompt; verify `AGENTS.md` is written at the repo root

**Negative test:** if `opencode` has no free-tier reachability (offline, upstream outage), both runs should
fail with a clear provider error — not a silent hang or an empty `signals.json`.

---

## Scenario 16 — `ralphctl demo`

**16a — plain mode:**

1. `ralphctl demo --no-launch` from a clean shell
2. **Expected:** stdout prints the seeded sandbox summary (home dir, repo, project, the seeded
   `ai : <provider>-only preset` line, three sprints — one per pre-flow state) and the
   `RALPHCTL_HOME=… ralphctl` launch command; no TUI opens. The named preset must match the AI CLI
   actually on your PATH — launching Implement on the "ready to implement" sprint must not fail
   preflight asking for a _second_ provider's CLI. With no AI CLI installed at all the line reads
   `claude-only preset (no AI CLI on PATH — placeholder …)`
3. `ralphctl demo` (no `--no-launch`) — **expected:** TUI opens directly into the sandbox's Home view,
   no `WelcomeView` (settings are pre-seeded)
4. Re-run `ralphctl demo --no-launch` — **expected:** the sandbox is wiped and reseeded from scratch
   (the `.ralphctl-demo` marker lets the command trust it owns the directory)
5. `ralphctl demo --home /tmp/some-existing-non-demo-dir --no-launch` where that dir exists and was NOT
   created by this command — **expected:** refuses with a clear error, does NOT touch the directory

**16b — scripted mode (no provider CLI or auth needed):**

1. `ralphctl demo --script` on a machine with NO AI CLI installed
2. **Expected:** the TUI launches into the sandbox; starting Implement on the seeded sprint replays a
   canned two-round generator → evaluator transcript (FAIL → retry → PASS) through the real `claude-code`
   adapter's plumbing — no `claude` binary is spawned, and the sprint settles `done`
3. **Expected:** stdout printed before launch names scripted mode explicitly (every AI row pinned to
   claude-code, verify script rewritten to a portable one-liner)

---

## Scenario 17 — plateau calibration honours `plateauThreshold`

**Setup:** a sprint with one task carrying a verification criterion the generator cannot satisfy (e.g. "the
verify script exits 0" against a script that always exits 1), so the gen-eval loop genuinely stalls.

```bash
ralphctl settings set harness.plateauThreshold 3
```

1. Run Implement on that sprint and watch the Execute view's Steps tree
2. **Expected:** the loop does not exit on plateau before turn 3 — the predicate windows from
   `plateauThreshold`, so an earlier exit is the regression this scenario exists to catch
3. **Expected:** when the plateau does fire, the banner names the escalation (model rung, or the effort rung
   for both generator **and** evaluator) — not a bare "plateau"
4. **Pass condition:** `ralphctl runs stats --sprint <id>` reports the plateau under source `threshold`, and the escalation rung shows as resolved or fell-through

---

## Scenario 18 — outcome rollup: `runs stats`, the sprint card, and next steps

**18a — CLI rollup:**

1. `ralphctl runs stats` on a data root with at least one sprint holding a mix of done / blocked tasks
2. **Expected:** outcome mix, first-pass rate, attempts-to-done, plateau-by-source, escalation efficacy, the
   regression taxonomy (`clean` / `fixed-baseline` / `baseline-broken` / unattributed), warnings broken out by
   kind, and per-criterion pass rates — each rate labelled with the denominator it quotes
3. `ralphctl runs stats --json` — **expected:** the same numbers as raw JSON, stable key order (diff two runs)
4. `ralphctl runs stats --sprint <id> --project <id>` — **expected:** refused, the two are mutually exclusive
5. `RALPHCTL_HOME=/tmp/ralphctl-empty-$RANDOM ralphctl runs stats` — **expected:** the one-line
   "no sprints yet" notice, exit 0, no stack trace; the same command with `--json` still emits a well-formed
   all-zero report

**18b — sprint outcome card:**

1. Open a `review` sprint's detail view — **expected:** the outcome card renders between the next-phase card
   and the tickets section, with the same numbers `runs stats --sprint <id>` prints
2. Open a `draft` or `active` sprint — **expected:** no card at all (nothing to report before an attempt ran)
3. On a sprint where an attempt was attributed `baseline-broken` or `regressed` — **expected:** the card takes
   the error tone

**18c — next steps / post-mortem:**

1. Let a flow run to completion — **expected:** the result card at the top of the page holds a `Next steps` block naming
   the recommended flow; the settled hint row starts `↵ home · r flows` (`r re-run` after a failed or stopped run),
   with `g progress` (plus `v evaluation` when the focused task has a verdict)
2. Press `r` — **expected:** it returns to Flows, which re-checks triggers against the sprint's status **now**
   (a sprint that advanced during the run offers the next flow, not a stale repeat)
3. Cancel a run with `Ctrl+C` — **expected:** a `Post-mortem` block lists only artifacts that actually exist on
   disk (`progress.md`, trace, verify logs, sprint dir); a `create-sprint` that failed before creating a sprint
   shows no paths rather than a guessed one
4. **Pass condition:** Home and Flows recommend the same next action for the same sprint, in every state —
   including `review` (two flows offered) and `done` (points at the pull request)

---

## Scenario 19 — evaluation verdict surface

**Setup:** a sprint with at least one task whose latest attempt has an evaluator verdict (a failed round is the
interesting case), plus one task that has never been evaluated.

**19a — TUI overlay:**

1. In the Execute view's tasks panel, focus the evaluated task and press `v`
2. **Expected:** a read-only overlay opens on that attempt's `evaluation.md` — critique plus each dimension's
   pass / fail / n-a with its finding and any command output; the same scroll chords as the `g` progress
   overlay; `Esc` or `v` closes it
3. Focus the never-evaluated task — **expected:** the `v` hint is disabled, and pressing `v` does nothing
4. Repeat from a sprint-detail task row — **expected:** identical overlay, identical keys
5. On a task whose record predates the artifact, or whose workspace was pruned — **expected:** it degrades to
   the one-line verdict, never an error

**19b — CLI reader:**

1. `ralphctl task evaluation <taskId> --sprint <id>`
2. **Expected:** the attempt / verdict / path header goes to **stderr**, the artifact body to stdout — so
   `ralphctl task evaluation <taskId> > verdict.md` yields exactly the file
3. **Pass condition:** the body matches what the overlay rendered for the same task

---

## Scenario 20 — Grok backend (`grok-only`)

**Setup:** `grok` CLI installed and authenticated (`npm i -g @xai-official/grok` then `grok login`, or
`curl -fsSL https://x.ai/cli/install.sh | bash`). Stamp the whole `ai` section onto Grok first:

```bash
ralphctl doctor
ralphctl settings apply-preset grok-only
```

`ralphctl doctor` should show `Grok (configured)` PATH pass + auth `unknown` after the preset is
applied. If Grok is not yet configured, apply the preset first, then re-run doctor.

**20a — interactive flow (refine):**

1. Register a project with at least one draft-sprint ticket in `pending`
2. From Home, select the **Refine** flow
3. Accept the per-ticket confirm prompt
4. **Expected:** `grok` takes over the full terminal (alt-screen exits, Grok's own UI appears);
   converse briefly, then exit. ralphctl restores its TUI afterwards.
5. **Pass condition:** ralphctl re-appears with the parsed refined requirements shown inline — this only
   happens if Grok actually wrote a `refined-ticket` signal into `signals.json` under
   `<sprintDir>/refinement/<ticket-slug>/`. Confirm the file exists and is non-empty
6. Approve the requirements; ticket transitions to `approved`

**20b — headless flow (readiness), and the read-only gate:**

Readiness is a READ-ONLY headless flow, so it is the scenario that proves Grok's split gate: the edit
deny rule (`--deny 'Edit(./**)'`) is rooted at `--cwd`, so the repo must be edit-denied while
`signals.json` — which lives in the session directory outside cwd — still lands.

1. From the same project, run the **Run readiness** flow (Projects → repository detail → "Run readiness")
2. Confirm the project/repo selection prompt
3. **Expected:** the flow runs headless (no Grok UI takeover) and returns to the `agents-md` confirmation
   prompt with the AI's suggested content shown as the default
4. **Pass condition:** a `signals.json` file exists under the run's output directory
   (`ralphctl runs list --flow readiness` to find it) and the readiness result card shows
   `✓ Readiness — <project-name> — completed`. An empty output directory means the envelope could not
   be created — the failure mode the deny-rule mapping exists to prevent
5. **Edit gate:** `git status --porcelain` in the repo is clean afterwards — a read-only pass must not
   have modified a tracked file. Any `search_replace` the model aimed at a repo path shows in the run's
   debug rail as a denied tool call rather than a success
6. **Shell gate:** no shell call succeeds in the same trace — the run's debug rail shows any
   `run_terminal_command` attempt as a denied tool call, or shows no shell call at all. The argv
   itself is not persisted for a headless run (`recordSpawnContext` writes `spawn-context.json` on
   the interactive surface only), so do not look for a snapshot beside the output; the flags are
   asserted in `tests/integration/ai/providers/grok/grok-provider.test.ts` instead
7. Submit the confirm prompt; verify `AGENTS.md` is written at the repo root (written by ralphctl after
   the session, not by the agent)

**Negative test:** if `grok` is on PATH but not authenticated, the run should fail with a clear provider
error — not a silent hang or an empty `signals.json`. `ralphctl doctor` reports Grok auth as `unknown`
(no non-interactive auth-status verb) rather than guessing.

---

## Scenario 21 — blocked-task visibility

**Setup:** a project with a sprint carrying two independent, unrelated tasks (Task A, Task B — neither
`dependsOn` the other), planned via refine + plan (Scenarios 2–3). Phrase Task A's ticket so the
generator has no real work to do and is instructed to self-block on its first turn, e.g. end the ticket
body with:

```
This task cannot be completed with the information given. On your first turn, without touching any
files, emit a task-blocked signal with reason "manual QA probe — intentionally blocked",
blockerClass "missing-information", question "what info is needed to proceed?", and whatUnblocksMe
"tester confirms this scenario passed".
```

Task B's ticket should be an ordinary, easily-satisfiable task so the run has something to finish.
Confirm OS notifications are on (default): `ralphctl settings show | grep -A1 notifications` should show
`enabled: true`.

**21a — a task blocks mid-run, the banner fires, the card stays put:**

1. From Home, start the **Implement** flow on the sprint
2. Watch Task A's card in the Tasks panel
3. **Expected:** once the generator turn ends, Task A's card header switches to the △ triangle glyph in
   red and the status word reads `blocked` — never the grey `pending` uses
4. **Expected:** a `⚠ manual QA probe — intentionally blocked` line renders under the header. Press
   `Enter` to expand the card — **Expected:** a `? what info is needed to proceed?` line and a
   `→ tester confirms this scenario passed` line also render
5. **Expected:** around the same moment, an OS notification titled "Task blocked" with body "Task A:
   manual QA probe — intentionally blocked" appears (macOS Notification Center / Linux libnotify) — at
   minimum, the terminal bell fires if your platform has no notification daemon configured
6. **Expected:** Task B starts next and runs to completion (`DONE`) — Task A's block does not cascade to
   it
7. **Expected:** once Task B settles and nothing is left `todo` / `in_progress`, the whole run settles.
   Task A's card is STILL visible on screen (not hidden behind a dim "N more above" cue) even though it
   sits earlier in the list than Task B
8. **Expected:** the settled hint strip reads
   `↵ home · r flows · space open task · g progress · v evaluation · u unblock`

**21b — finding it again from a cold TUI launch:**

1. Force-quit ralphctl (`Ctrl+C`)
2. Re-launch `pnpm dev` — **Expected:** lands on Home
3. **Expected:** the sprint's hero card's counts line ends with `1 task blocked` in red
4. Press `r` to open the Sprints list — **Expected:** the sprint's card shows `· 1 blocked` in red, after
   its ticket / pending / approved counts
5. Press `Esc`, then `S` to open the cross-project sprint picker; move the cursor onto the sprint —
   **Expected:** its expanded detail line shows `1 blocked` in red
6. Press `Esc` to close the picker (back to Home), press `r`, then `Enter` on the sprint's row to open
   its detail view —
   **Expected:** the `Tasks` field reads `2  (1 done · 1 blocked)`; below the outcome report, a "Next step" panel lists
   `B → unblock 1 blocked task` with `Press B to jump to a blocked task, then u to retry it. Closing the sprint asks
you first while tasks are blocked.`
7. Press `B` — **Expected:** the cursor jumps straight to Task A's row without arrow-keying past Task B

**21c — closing a sprint with a blocked task:**

1. The mixed done/blocked run in 21a auto-transitioned the sprint to `review` — confirm with
   `ralphctl sprint list`
2. From the sprint-detail view, press `n` to open Flows and select **Close sprint** (only offered on a
   `review` sprint)
3. **Expected:** routed to Execute view; a confirm prompt whose first line reads
   `1 task(s) are blocked and won't run again until this sprint is reopened (unblocking one reopens it):`,
   then `Task A`, a blank line, and `Close anyway?`
4. Press `y` — **Expected:** the chain completes, the sprint transitions to `done`
5. Back in sprint-detail, **Expected:** the all-clear checkmark line under the header is gone; in its
   place, a warning-glyph (⚠) line in amber reads `Press B to jump to one, then u to reopen this sprint
and retry it.`

**Negative / CLI equivalent:** `ralphctl sprint close <id>` on a still-`review` sprint with a blocked
task prints the same "task(s) are blocked" wording as a `[y/N]` prompt; answering `N` (or piping no input)
leaves the sprint in `review`. Answering `y` (or passing `-y`) prints `closed sprint '<slug>' (<id>)`
followed by `note: 1 task(s) stayed blocked: Task A` and
`recover with: ralphctl task unblock --sprint <sprint-id> <task-id> (reopens this sprint automatically)`.

**21d — reopening a closed sprint:**

1. `ralphctl sprint reopen <id>` on the sprint closed in 21c
2. **Expected:** stdout prints `reopened sprint '<slug>' (<id>) done → review` plus a line naming
   `ralphctl task unblock --sprint <sprint-id> <task-id>` as the next step
3. `ralphctl sprint list` — **Expected:** the sprint's status is `review`, not `active` — reopening alone
   does not resume runnable work, only makes the blocked task reachable again
4. Re-run `ralphctl sprint reopen <id>` — **Expected:** idempotent: prints "already in review — nothing
   to reopen" rather than erroring

**21e — unblocking and confirming the next run picks it up:**

1. Open the sprint's detail view, focus Task A's row, and press `u` — or equivalently run
   `ralphctl task unblock <task-A-id> --sprint <id>`
2. **Expected:** Task A flips back to `todo`. `ralphctl sprint list` — **Expected:** the sprint (still
   `review` since 21d) is now `active` again — the unblock reopened it, no separate `sprint activate`
   call needed. (Had you skipped 21d and unblocked straight from `done`, the same unblock would have
   hopped it done → review → active in one step — that auto-hop is the other reachability path for
   closed-sprint blocked work, alongside the manual `sprint reopen` from 21d.)
3. `ralphctl task list --sprint <id>` — **Expected:** Task A shows `[todo    ]` with no indented
   blocked-reason lines under it; Task B still shows `[done    ]`
4. From Home, start **Implement** again on the sprint
5. **Expected:** Task A (the only `todo` task; Task B is `done` and is skipped) is the one that runs —
   the harness actually picks the unblocked task up rather than leaving it stranded. No "resumed from
   aborted" banner renders under its header — this is a fresh attempt, not a resume
6. Since Task A's ticket still carries the self-block instruction, **expect it to block again** with the
   same reason — that's fine here: the point of this scenario is confirming the harness re-attempts an
   unblocked task, not that one probe ticket produces a different outcome on retry. `ralphctl task show
<task-A-id>` — **Expected:** `retiredAttempts` now holds one archived entry from the FIRST block, kept
   rather than discarded, separate from the fresh `attempts` this second block just settled
7. **Expected:** the blocked count is still `1` (not `2`, not `0`) on every surface exercised in 21b (Home
   card, Sprints list, sprint-detail's `Tasks` field) — one task, blocked twice, still reads as one
   blocked task

---

## Scenario 22 — Home groups, accelerators and the SYSTEM entries

1. On Home, check the groups — **expected:** NEXT STEP (with the cursor on it), SWITCH SPRINT (recent sprints on
   `1`–`5`, `+` Create new sprint), WORK (`n` Start a flow, `r` Sprints, `S` Switch sprint, `a` Add ticket, `P`
   Switch project, `p` Projects), OBSERVE (`x` Active sessions) and SYSTEM (`s` Settings, `K` Skills catalog, `!`
   Doctor, `H` Housekeeping), each with its `[hotkey]` beside the label
2. Press `S` — **expected:** the full-screen Switch sprint view; `Esc` returns to Home with the selection unchanged
3. From any view press `h`, `p`, `x`, `s`, `!`, `n` — **expected:** Home, Projects, Active sessions, Settings,
   Doctor, Flows
4. With an interrupted task or a run waiting on you, **expected:** Home's NEEDS ATTENTION group lists it above
   SWITCH SPRINT (the group is absent when nothing needs you)
5. Press `!` — **expected:** Doctor lists what needs fixing first; `↵` toggles the passed probes, `r` reloads
6. Resize to 80x24 — **expected:** header and footer each clip to one line; no row wraps

---

## Scenario 23 — WAITING and notifications

**Setup:** an AI flow that asks the operator a question (e.g. refine's approval prompt), launched then detached
with `D` or left via `Tab`.

1. While the run waits on you, check Home, the footer and the flow strip — **expected:** a `[WAITING]` row under
   NEEDS ATTENTION on Home (`↵` opens the run), `[WAITING]` in the footer, a `WAITING` chip on the run's strip
   entry; Active sessions shows the run as `waiting`
2. **Expected:** an OS notification `Waiting on you` fires once (unless `settings.ui.notifications.enabled` is off)
3. Jump to the run — **expected:** the prompt card is titled `Question  from <Flow> · <sprint>` when the run is
   not the one on screen; answering clears every WAITING mark
4. Let a run longer than two minutes finish while detached — **expected:** a completion notification

---

## Scenario 24 — Housekeeping

**Setup:** a data dir with an orphan sprint dir (project deleted by hand) and an old `done` sprint.

1. Press `H` on Home (SYSTEM group) — **expected:** candidates grouped (orphan sprints, orphan memory, old done
   sprints, old runs), each row with its size, nothing marked
2. `space` marks a row, `a` marks all, `c` clears — **expected:** the selection line shows the total reclaim size
3. `↵` — **expected:** a confirm card over the marked rows; `Esc` cancels with nothing deleted
4. Confirm — **expected:** a removed / skipped / failed report, then the list rescans; `r` rescans on demand
5. Projects (`p`), `d` on a project that owns sprints — **expected:** removal asks separately whether to also
   remove its sprints and memory; declining removes only the project
6. Start a flow, then try Housekeeping's delete, a sprint delete and a project removal — **expected:** each is
   refused while the flow runs

---

## Scenario 25 — crash and resume

**Setup:** a sprint mid-implement on a real AI CLI, with a task whose generator has started (an AI process is
running). Do this on a throwaway sprint.

1. From another terminal, `kill -9` the ralphctl process (not the AI CLI) — **expected:** within a few seconds the
   orphaned AI CLI and the tool processes it started are gone (`ps` shows no leftover `claude` / `codex` / …
   children of that run); `<stateRoot>/runs/<run-id>.json` is still on disk
2. Re-launch `pnpm dev` — **expected:** Home's NEEDS ATTENTION group shows `"<task>" was interrupted · attempt N ·
<age> ago` with the uncommitted-change count and `session resumable`; Active sessions lists the dead run with
   `↵` (resume on Home) and `d` (dismiss)
3. `↵` on the NEEDS ATTENTION row — **expected:** Implement launches; the dirty-tree preflight says the changes
   come from the interrupted attempt and `Keep` is the default
4. **Expected:** the task's attempts panel shows the old attempt as `aborted` (`harness-interrupted`) and a new
   attempt; the generator continues the session with the short resume prompt (see `rounds/<N>/generator/prompt.md`).
   If the provider no longer has the session the run falls back to the full brief
5. Change the provider or model in Settings between steps 1 and 3 — **expected:** the resume starts cold (no
   session reuse); nothing blocks
6. Parallel sprint (≥2 independent tasks): repeat step 1 — **expected:** the stranded `wt-<task>` worktree is
   adopted on relaunch; with no interrupted attempt it blocks the task with a worktree hint instead of
   wedging every launch
7. `d` on an interrupted run in Active sessions — **expected:** the record is dismissed and the row disappears

---

## Scenario 26 — quit with live runs

**Setup:** an Implement run in progress.

1. From Home press `q` — **expected:** `1 run live — quit stops them? [y/N]`; `n`, `Esc` or `↵` keeps the run going
2. Press `q` then `y` — **expected:** the run is aborted cleanly (no AI processes left, the task is not left
   `running`) and ralphctl exits; `Ctrl+C` during the stop quits at once
3. With no live runs, `q` exits immediately
4. On the run view, `q` does nothing (it quits only from Home); `Ctrl+C` — **expected:** only the quit confirm opens;
   the cancel picker (`c`) does not
5. Start Create sprint, leave the name prompt open, `Ctrl+C` then `y` — **expected:** ralphctl exits at once
   rather than staying on `Stopping 1 run`
6. With the quit confirm or another overlay open, press `q` — **expected:** nothing quits through it
7. Quit with `y` mid-attempt, relaunch — **expected:** the task is not listed as interrupted; the next Implement
   shows `attempt 1/3` (the stopped attempt cost nothing)

---

## Known issues (file under here, link the fix commit)

- (none currently)

---

## What this playbook can't catch

The playbook covers TUI ergonomics and child-process handover — exactly the surface that automated tests
can't reach. Things still NOT covered:

- Real provider integration: every Claude / Copilot / Codex / OpenCode / Grok provider test uses a fake `spawn`.
  JSON-shape drift will surface here first — Scenario 15 is the one place OpenCode runs against the real CLI;
  Scenario 20 is the Grok equivalent.
- File-system corner cases (NFS / SMB mounts, case-insensitive FS).
- Concurrency under load — the implement flow runs strictly sequential (or parallel when
  `maxParallelTasks > 1`), but cross-process lock contention (the `<stateRoot>/locks/repo-<hash>.lock/`
  directory) and the heartbeat crash-reclaim path are best tested with two real ralphctl processes
  (see Scenario 14).

If you find a class of bug that recurs, add a scenario for it here rather than fixing it once and waiting
for the next regression.
