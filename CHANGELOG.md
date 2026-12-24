# Changelog

All notable changes to RalphCTL will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres
to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- The first Implement run asks where the work should go and preselects a new `ralphctl/<sprint>-<id>` branch. You can
  still stay on your current branch or type a name.
- `ralphctl doctor` now exits 1 when no AI CLI is installed, and ends with a Ready or Not ready line.
- Pressing `p` on a ticket asks before it creates an issue or posts a comment, and names the target.
- A new sprint takes you straight back to Home, ready for its first ticket.
- Create PR, in the TUI and in `ralphctl create-pr` without `--base`, opens against the default branch of origin instead
  of always `main`. Pass `--base main` to the command to keep the old target.
- The RALPHCTL wordmark and its quote are back on Home from 80 columns by 40 rows. Before, you needed 100 by 56.
- Home opens with your next step framed and under the cursor, and `↵` does it. On first run, one key sets up the
  repository you started ralphctl in.
- A finished run opens on its result, figures and next steps, with the tasks collapsed below: `space` opens one, `↵`
  goes Home. Blocked tasks show a warning instead of a green check.
- Add ticket opens with one field: type what you want built, or paste an issue link. The description is optional.
- Settings opens on an overview of the tool and model per step. Presets explain themselves, mark the one in use and
  list what will change.
- Review and Close sprint ask about saving what the AI learned at the end, and only when there's something to save.
- In project detail, detect skills moved from `S` to `t`. Detecting scripts or skills asks before it starts.
- When a commit hook refuses a task's work, the next attempt is told what the hook said. If the attempts run out, only
  that task is blocked and its changes stay in the git stash.
- Sprint phases, next steps and page titles read the same on every screen, without raw ids. Harness settings are
  explained in plain words. `ralphctl --help` starts with where to begin.
- The reviewer no longer rejects work because the task's wording was unclear. If the change fits one reasonable reading,
  it passes and the open question shows up as a `[spec-ambiguity]` note. Clear violations still fail.
- The AI now runs the changed behaviour whenever it can be run and finds the start command in the project's files.
  Before, it only did so when a start command was listed, which was almost never the case.

### Fixed

- A parallel run that stops early (a rejected commit, a usage limit, a cancel) no longer loses unfinished work. All of
  it, commits included, is kept in the git stash for the next launch.
- Work you declined with Start fresh is never applied again, and Unblock no longer promises to restore it when the git
  stash can't be read.
- Unfinished edits from an AI process that died are no longer committed. The retry starts clean, or from the restored
  work if the attempt was continuing from it.
- A bugfix's reproduction test survives a retry, so the reviewer no longer reports tampering that didn't happen.
- After a refused commit or a crash, the next task measures its own baseline instead of trusting a green check of work
  that was set aside.
- A retried task's reviewer also checks what earlier attempts committed.
- With several verify gates, a gate your task breaks is caught even when another one was already failing, and work
  elsewhere isn't credited with repairing it.
- A parallel run with a failed task now ends as failed and names the task.
- A question from the AI reaches you even if its half-done edits fail verify, and the task waits for your answer.
- A usage limit or crash while the AI repairs a broken `signals.json` is reported as that.
- Create PR works when the sprint stayed on your current branch. It never pushes to a base branch, whatever it's called,
  and tells you which command to run instead.
- With several repositories, Create PR in the TUI uses the one your tasks are in, or asks. `ralphctl create-pr` refuses
  a repository none of the tasks are in and names the right one.
- A sprint that already has a pull request shows it in Create PR and no longer suggests opening one.
- A branch name that can't be used shows the reason, and one git refuses isn't saved with the sprint.
- Add ticket keeps what you typed when a fetch or a save fails or you press `esc`, and a double `↵` adds it once.
- `esc` works in the first-run wizard and in runs started from Home.
- Going back in the create-project wizard keeps what you typed, and changing the folder checks for git again.
- Home says when another ralphctl is working on the sprint instead of offering Implement.
- Unblock on Home opens the sprint on the first blocked task.
- On small terminals the selected row stays visible and help fits the window. While a prompt is open, the footer only
  shows keys that work.
- `ralphctl help` works, mistyped commands get a suggestion and errors show their hint. Sprint commands accept a slug or
  a unique id prefix, and printed unblock commands include `--sprint`.
- A failed or interrupted `ralphctl demo` no longer blocks the next one, and `demo --script --no-launch` prints a
  command that stays scripted.
- On first run, `doctor` no longer asks for CLIs you never chose, and a repository without a remote no longer warns.
- `ralphctl runs stats --since` accepts only real ISO dates and date-times (`2026-06-01`, `2026-06-01T09:00:00Z`,
  `2026-06-01T09:00+02:00`). Non-ISO values and impossible dates and times such as `2026-02-30` or
  `2026-06-01T25:00Z` now exit 1 instead of being read as a neighbouring day. A date-only value is midnight UTC;
  an offset-less date-time is local time.

## [0.31.0] - 2026-12-22

### Added

- Claude Code gains `claude-opus-5-6` and `claude-sonnet-5-6`. Both need Claude Code 2.1.354 or later and cost
  the same per token as their 5.5 versions.
- Codex gains `gpt-6.3-astra`. Its `persistent` effort level, a mode that can run for hours, isn't offered: it
  would run into ralphctl's own turn and idle limits.
- Copilot gains `gpt-6.3-astra`, `kimi-k3.1-pro`, `gemini-4-neon` and `gemini-helium`. None of the four was
  available on the account used for checking, so their effort levels are unverified. The `gemini-helium` id is
  derived from GitHub's model name and could be wrong.

### Changed

- Claude presets, the new-install defaults and the Claude escalation ladder now use Opus 5.6 and Sonnet 5.6.
  Efforts are unchanged. Settings you already saved stay as they are until you apply a preset again.
- Opus 5.6 requires 30-day data retention, and Enterprise organisations have to allow it first. If yours has zero data
  retention, set the Opus rows to `claude-opus-5-5` and the generator to `claude-opus-5-5` or
  `claude-sonnet-5-5` after applying a preset. Rows on an older Sonnet or Opus never escalate to Opus 5.6; they
  stop at Opus 5.5.
- `codex-frontier` and `mixed-frontier` move from `gpt-6.2-astra` to `gpt-6.3-astra`. If your Codex CLI doesn't
  list it, applying the preset falls back to 6.2.
- Codex tasks on any GPT-5.6 model now escalate straight to `gpt-6.2-sol`. Codex switches `gpt-5.6-sol` and
  `gpt-5.6-terra` to newer models from 23 December 2026; until then you can still select both.
- Older retired Copilot ids now land on current models too: `raptor-mini` and `mai-code-1-flash` on
  `mai-code-2-flash`, `kimi-k2.7-code` on `kimi-k3.1-pro`, and `claude-opus-4.6-fast` on `claude-opus-5.5`.
- OpenCode's free-tier list is refreshed against opencode-ai 1.19.6. It adds `flint-v1.1-free`,
  `muse-ember-1.1-free` and `subq-savant-1.4-free`. Saved rows on `flint-40b-free` move to `flint-v1.1-free`.

### Removed

- Seven Copilot models that GitHub retired between 30 November and 18 December 2026. Saved rows move to the
  successor: `claude-opus-4.8-fast` to `claude-opus-5.5`, `claude-fable-5` to `claude-fable-5.2`,
  `claude-haiku-4.5` to `claude-haiku-5.5`, `gemini-3.8-flash` to `gemini-4-hydrogen`, `grok-4.6` to `grok-4.7`,
  `kimi-k3` to `kimi-k3.1-pro` and `mai-code-1.1-flash` to `mai-code-2-flash`. GitHub still serves Haiku 4.5 to
  individual annual plans, but ralphctl no longer lists it for Copilot. `claude-fable-5` still works on Claude
  Code, and `grok-4.6` on Grok.
- The OpenCode free-tier models `beam-free` and `longcat-2.5-free`, which OpenCode no longer offers. Saved rows on
  them are kept as written, so the OpenCode CLI rejects them when it runs.

## [0.30.0] - 2026-12-02

### Added

- **Ambition skill (opt-in).** `ralphctl-ambition` is a new bundled skill, off by default and suggested in the
  Skills catalog for ideate, refine and plan. It asks what the ticket is really for and what a top expert would
  do, so the requirements or plan aim past the first reading of the request. It is distilled from Felix
  Rieseberg's article on being more ambitious with models. It is never suggested for implement, where the
  evaluator would grade against criteria nobody asked for.
- **Skills can be folders.** A bundled skill, or one you drop into `~/.ralphctl/skills/`, can carry
  `references/`, `scripts/` and `assets/` next to its `SKILL.md`; ralphctl installs them with the skill and
  copies them in full when you enable it from the Skills catalog. The code-review, security and
  test-driven-development skills now keep their checklists there and load them on demand instead of in every
  session.
- **Skill frontmatter is real YAML.** Folded (`>`) and literal (`|`) values, nested blocks such as `metadata`
  and extra keys now work, and the installed copy keeps them. A duplicate key or a syntax error skips the skill
  and says why. The contract check now also flags `{{PLACEHOLDER}}`-style template syntax and scans every
  Markdown file in a skill folder.

### Changed

- **Skills now load only where they help.** Defaults are now: plan gets `ralphctl-ponytail`; implement gets
  `ralphctl-ponytail`, code review, security, test-driven development and debugging; ideate gets
  `ralphctl-idea-refinement`; readiness gets `ralphctl-writing-for-agents`; refine and create-pr get none.
  `ralphctl-karpathy-guidelines` and `ralphctl-domain-driven-design` are now opt-in (they loaded in plan, and in
  refine and plan, before). The Skills catalog suggestions were re-checked against each flow and trimmed
  accordingly: `ralphctl-humanizer` is suggested for create-pr only, and the code-oriented skills are no longer
  suggested for readiness or create-pr.
- **Bundled skills no longer contradict the prompts they run under.** Questions are no longer batched against
  refine's one-at-a-time rule, plan no longer picks repositories, one-shot and autonomous sessions no longer wait
  for an agreement nobody can give, and the plateau, check-gate and test rules in the skills now match the
  harness. Plan also puts the least certain independent task first. Skills resynced from their upstream sources
  at pinned commits, and the evaluator grades every finding by the same rule whichever skill raised it.
- **`pnpm skills:update` pins upstream commits.** It records the commit it fetched in
  `scripts/vendor/skills/skills-lock.json` and also syncs each skill's extra reference files.

### Removed

- **Six bundled skills are gone.** `ralphctl-alignment`, `ralphctl-iterative-review`,
  `ralphctl-abstraction-first`, `ralphctl-minimal-scaffolding` and `ralphctl-cherny-workflow` are deleted: each
  loaded in flows where it contradicted the prompt or repeated what the harness already does.
  `ralphctl-surgical-simplicity` is merged into `ralphctl-karpathy-guidelines`. A saved selection
  (`settings.ai.skills`) or a flow-folder copy that names a removed skill is ignored; nothing needs migrating.
  Twenty bundled skills remain.

## [0.29.0] - 2026-11-22

### Added

- **Refine asks what the ticket should change.** Before the usual scope questions, refine asks up to three
  short questions about the outcome: who does what differently once this ships, what would show it, and what
  has to be true for that to work. It skips any the ticket already answers. The approved requirements now carry
  `## Outcome` and `## Assumptions` sections, and each assumption names how or with whom it can be checked.
  Anything you can't answer yet stays as an `Open question:` in the requirements; it doesn't block approval.
  Plan reads both sections as context and does not turn them into tasks.
- **New models.** Claude Code gains `claude-fable-5-2` (needs Claude Code 2.1.321 or later). Codex gains
  `gpt-6.2-sol` and `gpt-6.2-astra` (both need Codex CLI 0.166.0 or later) and `gpt-6.1-terra`. Copilot gains
  `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.2-astra`, `gemini-4-hydrogen`, `claude-fable-5.2`, `gemini-4-carbon`,
  `mai-code-2` and `mai-code-2-flash`. Only `gpt-6.1-terra` has been confirmed against a live account. The
  others come from GitHub's documentation or from the Copilot CLI itself (`mai-code-2` and `mai-code-2-flash`
  only from strings in its binary, so they are the least certain), and their effort levels aren't checked.
  OpenAI notes that in two of its tests the 6.2 models were more likely to omit mentioning obstacles that
  blocked their work, so read a 6.2 generator's final report with that in mind.
- **`ralphctl runs stats` explains "unknown".** When criteria show up as unknown, a line under the criteria row
  says no verdict was recorded: the task was never graded, which is always the case before v0.14.0.

### Changed

- **Codex presets run on GPT-6.2.** `gpt-6.2-sol` is now the Codex flagship, the Codex provider default and the
  default implement evaluator, and `codex-frontier` and `mixed-frontier` use `gpt-6.2-astra`. A Codex CLI too
  old to list the 6.2 ids gets the model that row used in 0.28.0 (`gpt-6.1-sol` or `gpt-6-astra`) when you apply a preset. The default escalation ladder
  for Codex now tops out on `gpt-6.2-sol`.
- **Claude frontier presets run on Fable 5.2.** `claude-frontier` and `mixed-frontier` move from
  `claude-fable-5-1`, which stays selectable. Fable 5.2 defaults to `medium` effort in Claude Code, which the
  harness already accounts for.
- **Presets stamp different efforts and models than 0.28.0.** Several preset rows were carried over from
  earlier models. They now follow each vendor's current guidance for the model on that row. Applying a preset
  stamps these values; presets are not remembered, so settings you already saved don't change until you apply
  one again. Only the rows below moved. Rows not listed are unchanged, and so are the Opus 5.5 evaluator rows outside `copilot-frontier`.
  - **Claude Code.** `claude-only`: `plan` and the generator on Opus 5.5 go from `xhigh` to `high`.
    `claude-economic`: Haiku 5.5 `refine` and `readiness` go from `low` to `medium`. `claude-strong-gate`:
    `plan` goes from `xhigh` to `high`, and Sonnet 5.5 `readiness` from `low` to `medium`. `claude-frontier`:
    the global effort and the Fable 5.2 `plan`, generator and evaluator rows go from `max` to `high`.
  - **Mixed.** `mixed`: `plan` and the Opus generator go from `xhigh` to `high`. `mixed-strong-gate`: `plan`
    goes from `xhigh` to `high`, and the Codex Luna `refine` row from `medium` to `high`. `mixed-frontier`:
    the global effort and the Fable 5.2 `plan` and generator rows go from `max` to `high`; the `gpt-6.2-astra`
    evaluator stays at `max`.
  - **Copilot.** `copilot-only`: `plan` and the Opus 5.5 generator go from `xhigh` to `high`.
    `copilot-strong-gate`: `plan` goes from `xhigh` to `high`. `copilot-frontier`: the global effort and the
    Opus 5.5 `plan`, generator and evaluator rows go from `max` to `xhigh`.
  - **Codex.** `codex-only`: Luna `readiness` goes from `medium` to `high`. `codex-strong-gate`: Luna
    `refine` and `readiness` go from `medium` to `high`. OpenAI suggests starting Luna at `high`.
  - **Grok.** Every Grok preset row now runs `grok-4.7`, with efforts unchanged, and so do the `xai-grok`
    provider defaults. Before, lighter rows used `grok-4.5` or `grok-4.6`, which cost the same per token.
    `grok-economic` now saves through lower effort, `grok-strong-gate` splits author (`high`) and judge
    (`xhigh`) by effort, and `grok-fast` runs `grok-4.7` at `low`. `grok-4.5` and `grok-4.6` stay selectable.
    These are the vendors' starting points. They haven't been tuned on ralphctl's own runs.
- **OpenCode's light flows move to a zero-retention free model.** `opencode-only` and the OpenCode provider defaults now
  run refine, readiness and create-pr on `deepseek-v4.1-flash-free` instead of `nemotron-3.5-lightning-free`.
  OpenCode lists the Nemotron free endpoints as trial use only and not for personal or confidential data,
  and those flows send repository content. DeepSeek V4.1 Flash Free's provider doesn't retain data or train on
  it. Plan, implement and ideate stay on `big-pickle`, whose provider may use your data to improve the model during its free period. The free tier rotates, so the model can still disappear upstream.
- **Older Codex ids map to `gpt-6.1-sol`.** Saved rows on `gpt-5.5`, `gpt-5.2`, `gpt-5.3-codex` and
  `gpt-5.3-codex-spark` now move to `gpt-6.1-sol`, OpenAI's named replacement, instead of `gpt-5.6-sol`.
- **Copilot remaps follow GitHub's retirements.** Rows on the retired `claude-opus-4.8` and `claude-opus-5` move
  to `claude-opus-5.5`, `gpt-5.6-terra` moves to `gpt-6.1-terra`, `grok-4.5` moves to `grok-4.7`, and the
  retired Gemini ids move to `gemini-4-hydrogen`. Copilot's `gpt-6.1-sol` no longer lists the `none` effort
  level. GitHub schedules `claude-fable-5`, `claude-haiku-4.5`, `gemini-3.8-flash`, `grok-4.6` and `kimi-k3` to
  retire on 2026-12-14 and `mai-code-1.1-flash` on 2026-12-18; they stay listed until then.
- **Claude Code context windows.** `claude-opus-4-8` and `claude-fable-5` now count as 1M-token models, as
  Claude Code runs them. The `[1m]` ids still work.
- **The `manual` criterion is described correctly.** The id is unchanged. A `manual` criterion has no fixed
  command: the evaluator checks it itself, running the changed behaviour when it can and otherwise citing the
  code location. Nobody is asked to check it. The implement prompt used to say the evaluator only inspects
  the code, which was wrong.
- **OpenCode's free-tier list is refreshed** (verified on opencode-ai 1.18.35). Saved rows on
  `deepseek-v4-flash-free` and `longcat-2.5-preview-free` move to `deepseek-v4.1-flash-free` and
  `longcat-2.5-free`. The OpenCode docs link points at the 1.x reference.

### Removed

- **Retired Copilot models.** `claude-opus-4.8`, `claude-opus-5` and `gpt-5.6-terra` left the Copilot list,
  along with their escalation steps. The same ids still work on Claude Code and Codex.
- **OpenCode free-tier models that dropped out:** `exo-free`, `ling-3.0-flash-fin-free`, `ling-3.1-flash-free`,
  `muse-spark-1.3-contributor-free`, `nemotron-3-ultra-free`, `space-bunny-free` and `step-5-preview-free`
  (plus `longcat-2.5-preview-free`, which maps to `longcat-2.5-free`). Saved rows on `ling-3.0-tiny-free` or
  `muse-spark-1.2-contributor-free` are kept as written, so the OpenCode CLI rejects them when it runs.

## [0.28.0] - 2026-11-11

### Added

- **Guide for plugging in your own skills.** [`docs/custom-skills.md`](./docs/custom-skills.md) is a two-minute
  read: where a skill can live, what its `SKILL.md` needs, the gotchas, and how to switch it off.

### Fixed

- **Codex sessions can reach the network.** Codex blocks network access from shell commands by default, so a
  Codex generator could not install declared dependencies or run checks that need the network. Headless Codex
  sessions that may run shell commands and use the network (implement, apply-feedback) now get network access
  and live web search. Read-only sessions (refine, plan, ideate, readiness, detect) keep shell commands offline
  and use cached web search; PR drafting has both turned off.
- **Claude Code effort settings now always take effect.** A `CLAUDE_CODE_EFFORT_LEVEL` exported in your shell used
  to override every effort ralphctl picked — per-flow rows, presets and the escalation ladder — without any sign.
  Headless sessions now set it to the same level they pass as `--effort`. Interactive sessions (refine, plan,
  ideate) leave it alone, so `/effort` and the `/model` picker keep working there.
- **The evaluator no longer sees the generator's vendor memory.** Claude Code auto memory, Codex memories and
  Grok memory carry notes from one session into the next, so notes from the generator could reach the evaluator
  grading it. Evaluator sessions and the best-of-N judge now run with that memory turned off; the generator keeps
  yours.

### Changed

- **Readiness keeps your `AGENTS.md` rules working under Claude Code.** In a repository with an `AGENTS.md` and no
  `CLAUDE.md`, the proposed `CLAUDE.md` now starts with an `@AGENTS.md` import and adds only Claude-specific
  sections. Before, it copied the whole `AGENTS.md` body, and the two files drifted apart. Claude Code stops
  reading `AGENTS.md` once a `CLAUDE.md` exists, so the import is what keeps those rules loaded.
- **Readiness knows which context files each CLI reads.** Codex skips `CLAUDE.md` unless configured to read it, and OpenCode ignores it
  once an `AGENTS.md` exists, so readiness for those tools now carries the rules from your `CLAUDE.md` into the
  proposed `AGENTS.md` instead of leaving them out. For Copilot and Grok, which read every file, it still avoids
  repeating them.
- **Leaner implement diffs and grounded convention critiques.** The generator is now told not to add error
  handling for states the code already rules out, or comments and type annotations to code it did not change.
  When the evaluator fails work on a project convention, it now cites the context file and line that states it,
  and it no longer fails work on a convention no file or criterion states.
- **Retries after a red verify can reuse the rejected work.** When a task's verify script fails after an attempt and
  the task retries, ralphctl sets that attempt's changes aside so the retry starts from the last commit. It now
  also saves them as a patch under the sprint's `logs/rejected-diff/` folder and tells the retry where it is, as
  an unverified lead it can check and apply, or ignore. Before, the retry had to redo the work from scratch, and
  its prompt wrongly suggested the earlier changes were still in the working tree. Nothing is applied for it.
- **Retries see the first error in a failing verify log.** The verify and reproduction output inlined into the
  generator prompt keeps the start and the end of the last 256 KiB of the log, with the middle cut, instead of only the end. A
  compiler or type checker usually prints the root-cause error first, which the old end-only excerpt dropped.
- **CLI commands start about twice as fast.** `ralphctl --version`, `sprint list`, `settings show` and the other
  one-shot commands no longer load the TUI (Ink and React), taking roughly 0.25 s instead of 0.55 s. Bare
  `ralphctl` is unchanged.
- **`ralphctl doctor` runs its checks concurrently**, roughly halving its run time. The report order is unchanged.
- **Fewer needless reproduction runs.** Implement decides whether a task is a bug fix from its name first, and reads
  the description only when the name gives no hint. Before, a feature task whose description merely mentioned
  "fix" or "broken" got an extra AI session that tried to write a failing test before any work started.
- **A reproduction test that hangs no longer counts.** For bugfix tasks, ralphctl re-runs the reproduction test
  the AI wrote before it accepts it. A re-run that ralphctl had to kill, because it timed out or printed runaway
  output, used to count as a reproduction, and the evaluator then re-ran it every round. It is now discarded, its test
  file moves to the git stash so it can't hang the next verify run, and the task goes on without a reproduction. The reproduce prompt also asks the AI to put a timeout inside a test
  for a hang, to assert the behaviour the report asks for rather than only "not today's wrong output", and not to
  assert details the report never mentions.

## [0.27.0] - 2026-10-25

### Breaking

- **OpenCode 2 is refused.** Reinstall OpenCode 1 (see Added).
- **Saved settings are rewritten on load.** Grok `none` / `minimal` effort loads as `low`, and Copilot Opus 4.5, 4.6
  and 4.7 rows load as Opus 5.5.

### Added

- **Claude Haiku 5.5.** Claude Code gains `claude-haiku-5-5` (needs Claude Code 2.1.293 or later): $0.10/$0.50 per
  MTok ($0.50/$2.50 for prompts over 100K tokens), a 1M context window and all five effort levels. `claude-fast` and `claude-economic` now run refine,
  readiness and PR drafting on it at `low`; plan, implement and ideate stay on Sonnet 5.5. It is also the new
  bottom step of the Claude Code escalation ladder (Haiku 5.5 → Sonnet 5.5 → Opus 5.5). An older Claude Code CLI
  fails the spawn on it — upgrade, or set those rows to Sonnet 5.5. Haiku 4.5 still works for saved settings.
- **Claude Haiku 5.5 on Copilot.** `claude-haiku-5.5` is selectable for Copilot rows (needs Copilot CLI 1.0.94 or
  later) and escalates to Sonnet 5.5. No preset uses it.
- **OpenCode 2 is detected at launch.** OpenCode 2 installs as the same `opencode` command but changed the flags
  ralphctl uses, so a flow on OpenCode 2 now stops before it starts and says how to get OpenCode 1 back:
  `brew install sst/tap/opencode` (Homebrew's own `opencode` formula is now 2.x), the install script, or
  `npm install -g opencode-ai@1`. Install suggestions for OpenCode now pin the 1.x line.
- **Security skill for implement.** The new bundled `ralphctl-security-and-hardening` skill loads by default for
  implement: threat-model first, validate untrusted input, keep secrets out of code and logs, check authorization,
  guard destructive file operations, review new dependencies and treat model output as untrusted. Sensitive changes
  the task didn't ask for (auth, permissions, new kinds of personal data) are escalated rather than made silently —
  the implementing AI blocks the task with a question, and the reviewer flags it. The Skills catalog also suggests
  it for plan and PR drafting.
- **Spec-driven development skill (opt-in).** `ralphctl-spec-driven-development` is available in the Skills catalog
  for refine and ideate. It helps turn a vague ticket or idea into sharper requirements — a clear objective, explicit
  scope, testable criteria and named open questions — without adding files or approval steps of its own. It is off
  by default.
- **Ten more bundled skills.** API and interface design, performance optimisation, frontend UI engineering,
  deprecation and migration, code simplification, source-driven development, observability, codebase design,
  writing for agents, and a humanizer for PR descriptions and requirements prose. Each is a Skills catalog
  suggestion for the phases where it fits and stays off until you enable it, except `ralphctl-writing-for-agents`,
  which loads by default for readiness because every later AI session reads the context file readiness drafts.
  Several existing skills also picked up upstream improvements: debugging builds a fast reproduction loop and ranks
  hypotheses before fixing, test-driven development warns about tests that recompute their own expected value, and
  code review asks every bug finding to name a concrete failing case.
- **The README opens with a recording of the loop.** A ~10-second capture shows one task going through it: the
  evaluator fails round 1 with a critique, the generator applies it, and round 2 passes and commits.
  `ralphctl demo --script` replays the same run with no AI CLI and no tokens.

### Changed

- **Copilot presets use Opus 5.5.** GitHub gives Opus 4.8, 5 and 5.5 to the same Copilot plans, so the Copilot
  presets, the Copilot defaults and the top of the Copilot escalation ladder move from `claude-opus-4.8` to the
  cheaper `claude-opus-5.5` ($4/$20 vs $5/$25 per MTok). Saved settings on Opus 4.8 or Opus 5 keep working and now
  escalate to 5.5. Applying a preset on an account without 5.5 falls back to Sonnet 5.5.
- **Copilot gets ready for the 2026-11-16 retirements.** GitHub retires `claude-opus-4.8`, `claude-opus-5` and
  `gpt-5.6-terra` on Copilot on 2026-11-16. They stay selectable until then, but ralphctl no longer steers anything
  onto them: escalation from `gpt-5.6-luna` goes straight to `gpt-5.6-sol`, and saved settings on the older retired
  Opus ids (4.5, 4.6, 4.7) now load as `claude-opus-5.5` instead of 4.8.
- **Claude Code runs without fork subagents.** Claude Code 2.1.302 turned fork subagents on by default for
  headless runs. ralphctl turns them off for the sessions it starts, which keeps a run's cost the same as before
  and keeps read-only sessions from handing work to a copy whose tool limits aren't confirmed.
- **OpenCode free models refreshed.** The free tier now lists `exo-free`, `ling-3.1-flash-free`,
  `longcat-2.5-preview-free`, `mimo-v2.6-flash-free`, `muse-spark-1.3-contributor-free`, `space-bunny-free` and
  `step-5-preview-free`. `hy3-free`, `mimo-v2.5-free` and `muse-spark-1.2-contributor-free` are gone; saved
  settings on the last two switch to `mimo-v2.6-flash-free` and `muse-spark-1.3-contributor-free`.
- **`ralphctl-karpathy-guidelines` now loads by default for plan only.** On implement it overlapped the
  `ralphctl-surgical-simplicity` and `ralphctl-ponytail` skills that already load there, so it moves to a Skills
  catalog suggestion for implement. Enable it from the catalog to keep the old behaviour.

### Fixed

- **Grok effort stays within what each model accepts.** `grok-4.5` takes effort up to `high` and `grok-4.6` /
  `grok-4.7` up to `xhigh`; none takes `max`. ralphctl now lowers a higher level to the model's highest, the same way
  it already does for Copilot and Codex, so a saved `max` runs at `xhigh` on `grok-4.7` instead of risking a rejected
  spawn. `grok-frontier` now uses `xhigh` on plan, implement and ideate, and `xhigh` as its global effort. When
  escalating effort on `grok-4.5`, ralphctl now raises it to `high` instead of `xhigh`. The Grok CLI also refuses
  `none` and `minimal`, so they are no longer offered; saved Grok rows using them load as `low`. When the Grok CLI
  does reject an effort, the task stops once with a message naming the setting to change instead of retrying.

**Data safety**

- **Legacy sprint folders are no longer split or deleted at launch.** Existing bare-id sprint directories are merged
  into their slugged folder before any side file is written, and a reconcile never deletes one. A failed rename keeps
  the sprint's data together, and git worktree links are repaired after a sprint folder moves.
- **Migration is harder to block and safer to run.** Orphan memory dirs no longer stop the gate, unreadable ledgers
  and rotated files are kept in the memory merge, a stale `learnings.md` in a drained legacy dir is dropped, a failed
  backup removes its partial copy, and symlinks are backed up as links with worktrees skipped. The gate copy no
  longer promises a full backup.
- **A journal that can't be read is never overwritten.** `progress.md` is not regenerated over an unreadable
  journal, and the quarantine breadcrumb is written under the journal lock.
- **Concurrent edits survive.** `tasks.json` writes carry a lock owner, `plan` / `ideate` keep another session's plan
  when they commit and refuse when the sprint changed mid-session, and long sessions no longer clobber ticket edits.

**Implement runs**

- **Parallel runs record only what landed.** A task is marked done after its branch is folded, a landed fold keeps
  its done when a later step fails, attempts survive an abort, and what failed branches persisted is kept.
- **Dependents are no longer stranded** when a prerequisite is unsettled.
- **A resume that would exhaust its budget** is blocked before the task body runs and no longer stops a serial run.
- **Locking.** Manual unblock, close-sprint and sprint updates take the sprint lock, and unblock waits out a live run.
  Done transitions apply to the sprint as it is on disk, and unblock keys on the sprint's current directory.

**Git**

- **Long hooks are no longer killed at 30 seconds.** Hook-running git verbs are bounded separately from network
  verbs, a cancel reaches them, their processes are reaped when ralphctl exits, and git never prompts for
  credentials inside the TUI. The credential hint appears only for SSH key rejections.
- **PR and MR bodies go over stdin** instead of argv, and the repo path is shell-quoted in the create-pr commands.
  The PR body closes only issues whose tasks all landed done.

**Providers**

- **Final error records are no longer lost.** Headless spawns settle on `close`, so the last stdout records land;
  setup and verify scripts settle on exit, a CLI's process group is reaped when it exits cleanly, and a recycled pid
  no longer keeps a stale skill install alive.
- **Codex session resume works again.**
- **Claude Code effort follows the model.** The level is narrowed to what the chosen model accepts.

**Settings and domain**

- Verify-gate prefixes match a leading `./` or `/`; an empty plan is rejected instead of stranding a planned sprint;
  absolute paths containing `~` or `$` are accepted; applying a preset keeps skill opt-outs and agent bindings.
- Empty values for numeric settings keys are rejected, `settings set` refuses a retired effort or model, an
  unexpanded `RALPHCTL_HOME` is refused, and an invalid `settings.json` gets a repair hint.
- Pre-release users are told when the stable release ships.

**TUI**

- The Execute tasks panel no longer freezes when its buffer slides and shows attempt, commit and ETA chips. Esc
  collapses the narrow layout before popping, and leaves the create-project error step.
- Ink owns bracketed paste, so the terminal's paste mode is restored on every exit.
- `runs prune` rejects an empty or non-decimal `--keep-last`; the create-project wizard rejects duplicate slugs.

**Prompts**

- The prompt contract outranks skills and context files, with a tighter stop list for autonomous runs. One-shot
  sessions keep going until the signals file is written. The evaluator records pre-existing defects instead of
  failing a round for them and names recurring patterns. Implement sizes its tests, records assumptions and edits
  surgically. PR descriptions ask for literal prose. Inventory also reads Grok and Claude rules directories, and the
  bundled generator takes the most directly supported reading of an ambiguous requirement. The plan approval
  question may fall back to a numbered list when the AI CLI has no structured question tool, and prompts drop length
  caps nothing enforced (an 80-line PR body, ~500-character decisions) along with planning preambles.

### Removed

- **Retired Codex and Copilot models.** Codex retired `gpt-5.5` on 2026-10-14 and Copilot retired `gpt-5.5`, `gpt-5.4`,
  `gpt-5.4-mini`, `gpt-5-mini`, `gemini-3.7-flash` and `grok-4.5` on 2026-10-19, so ralphctl no longer lists them.
  Saved settings that use them still load and switch to the replacement models: `gpt-5.6-sol` for `gpt-5.5` and
  Copilot's `gpt-5.4`, `gpt-5.6-luna` for `gpt-5.4-mini` and `gpt-5-mini`, `gemini-3.8-flash` and `grok-4.6`. Codex
  rows on `gpt-5.2` or `gpt-5.3-codex` now switch to `gpt-5.6-sol` too. `grok-4.5` stays available on the Grok
  provider.
- **Copilot prompt inlining.** A Copilot attempt no longer falls back to inlining the prompt when its file can't be
  written; it fails with the reason.

## [0.26.0] - 2026-10-08

### Added

- **Unblock asks what to do with a rejected diff.** When a blocked or interrupted task left its rejected work in
  `git stash`, unblocking (`u` in the Tasks panel and Sprint detail, bulk `u` on the Sprints list) asks whether the
  next attempt continues from it or starts fresh, suggesting one from why the task stopped. The CLI gets
  `ralphctl task unblock <id> --prior-work continue|fresh`. Task cards show the stash, its size and what the next
  attempt will do, and whether an attempt restored it or left it in the stash and why.
- **Restoring earlier work is recorded.** Each attempt notes whether the rejected diff was restored, kept by choice or
  left in the stash, in the task, `progress.md` and the card. Resetting an interrupted run warns when the working
  tree holds the only copy of restored work. When an attempt continues from restored work, the AI is told what it
  is and why it was rejected, instead of mistaking it for an unexplained dirty tree.
- **Clearer step display while a flow runs.** A one-line strip in the header names the main steps (e.g.
  `Prepare → Run tasks → Finish`) and which one is running, for every flow. The steps list shows main steps with the
  active one expanded and finished groups collapsed to a summary; each task card shows its own Prepare / Attempt /
  Round / Verify / Commit steps with a pass/fail verdict per review round. Bookkeeping steps stay hidden unless they
  fail, and failures stay pinned in view.

### Changed

- **`ralphctl task unblock` no longer always restores the diff.** With no flag it now picks by cause: continue after a
  self-block, a cancel or an interrupted run, start fresh after a failed review. It prints the choice and the flag to
  flip it. Tasks unblocked before this release keep restoring automatically.
- A blocked task's `blockedReason` no longer ends with the stash line; the stash is shown from its own field.
- **Review rounds check the tree first.** Before each review round, ralphctl stops (before the editor or the AI
  session) when the tree has uncommitted changes, lists the changed files and shows the previous round's commit
  error. The feedback prompt no longer carries its own dirty-tree rule.
- **Plan review shows task-specific evaluator dimensions** before you approve a plan.
- **Evaluator prompts follow one set of grading rules.** Verdict, blocked-check and critique format live in a single
  shared partial; the continuation evaluator also sees a task's extra dimensions. Critique lines carry a dimension
  tag and a location.
- **Generator prompts match what the harness does.** Uncommitted work from the reproduction test or an earlier
  attempt is expected rather than flagged; `git stash` and other destructive git shortcuts are off limits; a check
  that failed to start no longer counts as verification.
- **No round counts in the generator's view.** The plateau notice asks for a fundamentally different fix without
  showing the round number or the stall limit.
- **More inputs are marked as data, not instructions:** reproduction output, summaries of earlier attempts,
  candidate summaries, recorded learnings and the ticket summary.
- **Pull-request prompt:** every `git -C` command carries the repository path, and the concealment rules are gone.
- **Readiness** reports a note-only result with the note text instead of a generic failure; **distill-learnings**
  treats an empty result as a no-op; **ideate** rejects a blocked result and an empty task list; **plan**,
  **ideate** and **refine** validate the draft before presenting it.

### Fixed

- **Parallel worktree ref collision.** Worktree branches now live under `ralphctl-wt/<sprint>/<task>` instead of
  nesting under the auto-named sprint branch, which made worktree creation fail while that branch existed.
- **Unlanded worktree commits are rescued, not deleted.** A leftover worktree ref holding commits the sprint branch
  lacks is moved to `ralphctl-rescue/<sprint>/<task>-<timestamp>` and noted in `progress.md`.
- **Parallel tasks no longer break each other's worktree setup.** Concurrent `git worktree` bookkeeping in one
  repository could fail with `failed to read .git/worktrees/…/commondir` and leave a task unstarted; those git
  commands now run one at a time per repository.
- **The steps list no longer freezes during a run**, and steps skipped after a failure show as skipped instead of
  pending forever.
- **Planned `auto` criteria no longer make a task impossible to pass.** The planner now scopes test criteria to the
  task's own tests, sees each repository's verify gate, and the plan check warns when a criterion repeats it. A whole
  suite that was already red, or that depends on the environment, used to leave tasks that could never pass.
- **A flaky verify gate no longer burns an attempt.** A post-task gate that fails once and passes on an immediate
  re-run on the same tree is recorded as flaky in the progress journal instead of being blamed on the task. A gate that
  fails both times is still treated as a regression.

## [0.25.0] - 2026-10-04

### Added

- **Housekeeping, from Home's SYSTEM group (`H`).** A dry-run scan lists orphaned sprints and memory, old done
  sprints and old runs with their sizes (KiB / MiB / GiB); select what to delete and confirm. Removing a project asks
  separately whether to remove its sprints and memory too.
- **Doctor shows what to fix first.** `!` groups failing probes ahead of the passing ones, which `↵` reveals.
- **Crash recovery.** If ralphctl dies mid-run (crash, `kill -9`, power loss), an interrupted task shows in
  Home's NEEDS ATTENTION group with its attempt, age and uncommitted changes; `↵` resumes Implement. Active sessions
  lists the dead run (`d` dismisses it). On a best-effort basis the generator continues its previous provider
  session when provider, model and working directory are unchanged, and starts from the full brief otherwise. An
  interruption does not use up a task attempt (up to three in a row).
- **Quit asks first.** `q` on Home / `ctrl+c` with runs live asks `[y/N]` (default No) and stops them cleanly on yes,
  even when a run is waiting on your answer. A run that does not stop within 5s is force-stopped. Stopping a run
  yourself does not use up a task attempt either, and the attempt counter shows `· resumed` after a free restart.
- **Waiting runs say so.** A run blocked on your answer shows `[WAITING]` in NEEDS ATTENTION, the footer and the run
  view, and fires an OS notification (honouring `ui.notifications`). Runs that finish after two minutes notify too.

- **Presets fit your account.** Applying a preset (Settings, `ralphctl settings apply-preset`, first-run setup)
  now checks which models your account can actually use and swaps in a close stand-in for any it can't — e.g. a
  Copilot plan without `gpt-6-luna` gets `gpt-5.6-luna` — and says which rows changed. Copilot now asks the Copilot
  CLI for your account's models, so the Settings model picker lists only those too.

### Changed

- **New models, and the presets use them.** Codex and Copilot gain `gpt-6.1-sol`, which replaces `gpt-6-sol` as the
  Codex flagship in the Codex presets, the Codex defaults, the default implement evaluator and the top of the Codex
  escalation ladder (same token price). Copilot gains `claude-sonnet-5.5`, which replaces Sonnet 5 in the Copilot
  presets and its escalation ladder (Haiku → Sonnet 5.5 → Opus 4.8). Copilot's light flows move from `gpt-5.6-luna`
  to `gpt-6-luna` (half the price). On Copilot, `gpt-6.1-sol` is Pro+ only, so no Copilot preset uses it.
- **Copilot models GitHub retired on 2026-10-02 are gone.** `gemini-3.5-flash` / `gemini-3.6-flash` →
  `gemini-3.8-flash`, `kimi-k2.7-code` → `kimi-k3`, `claude-opus-4.7` → `claude-opus-4.8`; a saved setting on one of
  them is moved over on load. The models Copilot retires on 2026-10-19 (`gpt-5.5`, `gpt-5.4`, `gpt-5.4-mini`,
  `gpt-5-mini`, `gemini-3.7-flash`, `grok-4.5`) still work until then, but no preset or escalation step uses them.
- **No more orphaned AI processes.** AI CLIs run in their own process group; abort and the idle watchdog stop the
  whole group, and a helper cleans up what a dead ralphctl left behind (on POSIX; on Windows the next launch
  does it). Session ids are saved as soon as the CLI reports them.
- **Stale locks recover faster.** A repository lock records its owner; a dead owner on the same machine is reclaimed
  at once, and a held lock names the process that holds it.
- **Overlays outrank prompts.** An open overlay stays closable while a prompt is queued, and `q` never quits through
  one. The header and footer clip to one line at narrow widths.

### Fixed

- **Create sprint checks the name as you type.** An empty, punctuation-only or too-long name (its slug may not
  exceed 64 characters) stays at the prompt with an inline error instead of failing the run.
- **Project slugs are unique.** Creating a project whose slug another project already uses is refused, and the
  wizard says so at the slug step.
- **Review's distill question defaults to No**, matching its `[y/N]` label (close sprint's too). `esc` on the
  feedback prompt now leaves the sprint in review without journaling a close; an empty submission still closes it.
- **Detect scripts, Detect skills and Review check the AI CLI is on PATH** before starting, like the other AI
  flows, instead of failing on a spawn error.
- **progress.md's `State:` line follows the sprint** to active, review and done.
- **Refine's unavailable reason** no longer says "add at least one ticket" when every ticket is already approved.
- **Create PR checks the sprint first.** An ineligible sprint is refused before anything is pushed, and if any AI
  authoring step fails the PR opens with the template text instead of failing.
- **A PR without a URL is an error.** When `gh` / `glab` exits 0 without printing a URL, create PR now reports it
  instead of storing the last line of output as the PR URL.
- **Context-file writes never overwrite blind.** Readiness and distill refuse to replace an existing file they
  can't read for a backup.
- **Cancelling a task settles its attempt.** The running attempt is marked `aborted` instead of staying running.
- **Parallel implement stops after a failed setup.** It no longer runs the closing steps when the prologue failed.
- **Sprint delete respects running flows.** `ralphctl sprint remove` is refused while a flow runs, including a
  flow in another process that holds no lock.
- **A blank task description is rejected** instead of silently clearing the field.
- **`ralphctl task evaluation`** prints an error to stderr and exits 1 when the artifact can't be read.
- **Effort follows the model, not just the provider.** Copilot `claude-haiku-4.5` gets no effort flag (its CLI
  rejects any level), and Copilot / Codex models that support fewer levels get the closest one they accept — e.g.
  `max` becomes `high` on Copilot `gpt-5-mini` and `xhigh` on Codex `gpt-5.5`. A global `max` now reaches the Codex
  models that accept it instead of always flooring to `xhigh`.
- **A rejected effort or model blocks the task once, with the reason.** When the AI CLI refuses the configured
  effort or model, the task blocks after one attempt and names the setting to change (e.g.
  `ai.implement.generator.effort`), instead of retrying until "AI process repeatedly crashed". Codex errors that it
  reports only on stdout are now read too.

### Removed

- **`scm.postRefinementComment` setting.** It had no effect; existing settings files still load and drop it.

## [0.24.0] - 2026-09-30

### Added

- **Claude Sonnet 5.5.** `claude-sonnet-5-5` joins the Claude Code catalog (1M context, effort
  `low`..`max`, CLI default `medium`), and the Claude presets move to it. The Claude escalation
  ladder is now Haiku → Sonnet 5.5 → Opus 5.5. `claude-sonnet-5` stays in the catalog and still
  escalates, so existing settings load unchanged. Copilot stays on `claude-sonnet-5` — 5.5 isn't
  offered there.
- **Full plan review in the TUI.** The plan review screen now renders each task's repository,
  dependencies, steps and every acceptance criterion, in a scroll window sized to the terminal.
  Ideate runs the same plan check and review gate as plan before importing tasks; rejecting
  restores the sprint.
- **Bounded reproduce exit.** Implement's reproduce step may report that a failure can't be
  reproduced, with a reason, after two revisions instead of looping.

### Changed

- **Every approval gate shows the full document.** Refine, ideate and plan put the checklist
  first, the full document verbatim every round, and the question last; the pinned header keeps
  findings and the question visible.
- **Context-file updates emit only the delta.** Distill and readiness have the model write just
  the section it owns or new sections; ralphctl splices them into the file. Duplicate headings
  fail safe, and the confirm gate still shows the full resulting file.
- **Candidate judge runs both orders.** The pairwise judge scores each pair in both orders; a
  disagreement counts as a tie.
- **Untrusted inputs are marked as data.** Ticket text, issue-tracker content, idea text, the
  existing project context file and the generator's output are prefixed with a
  data-not-instructions line in the prompts that consume them.
- **Implement guardrails.** The baseline rule no longer blocks the failure a task exists to fix
  or an operator-accepted red baseline; implement prompts add reversibility, no test
  special-casing, scratch cleanup, scope and stop-when-green rules. Harness context is sent only
  to implement, evaluate and their continuations.

### Fixed

- A stale `--resume` session respawns with the full original prompt instead of a bare
  continuation, across all five providers.
- Distill writes its proposal to the harness output file and clears a stale one first, so the
  confirm gate and `.bak` backup are no longer bypassed.
- The evaluator no longer emits a placeholder verdict that parsed as a real FAIL; evaluate and
  its continuation share one set of grading rules.
- Detector and helper prompts drop contradictory rules and placeholder timestamps.
- Scrollable messages re-clamp their scroll offset when the terminal grows.

### Removed

- The entropy and loop-diversity plateau detectors (no preset enabled them). The calibrated
  predicate is the only plateau exit; the `entropyPlateauDetector` setting is ignored and old
  settings files and records still load.

## [0.23.0] - 2026-09-22

### Added

- **GitHub/GitLab issue tracker integration.** ralphctl can create a GitHub or GitLab issue from a
  local ticket and post approved requirements as a comment on a linked issue — both opt-in, and
  neither rewrites the issue body. The TUI add-ticket wizard asks whether to create a tracker issue
  (default No) when the new ticket has no link and the project's first configured repository
  resolves to GitHub or GitLab; `ralphctl ticket add` saves locally without asking. Refine's
  approval menu offers **Post as comment** for a linked ticket (default No, Approve stays the
  default choice; repeating the same approved text does not double-post). Retry with publish
  (`ralphctl ticket publish <ticketId>` or sprint-detail `p`) runs the same write with no second
  prompt — create when the ticket has no link, comment when it already does.

### Changed

- **Grok models.** The catalog is `grok-4.7` (flagship), `grok-4.7-build-fast` (same model,
  twice the token price; not a preset pick), `grok-4.6`, and `grok-4.5`. Grok now has a preset
  in every family: `grok-only`, `grok-economic`, `grok-strong-gate`, `grok-fast`, and
  `grok-frontier`. Plateau escalation climbs `grok-4.5` → `grok-4.6` → `grok-4.7`. Probed with
  `grok models` on Grok Build CLI 1.0.40 (2026-09-22). Mixed presets stay on the Claude author /
  Codex critic split.
- **Opus 5.5 / Fable 5.1 / GPT-6 model refresh.** Claude Code's Opus 5.5 is the new default Opus
  and top of the Claude escalation ladder — cheaper than Opus 5 ($4/$20 vs $5/$25 per MTok),
  natively 1M context, no `[1m]` variant (requires Claude Code >= 2.1.280). Fable 5.1 succeeds
  Fable 5 as the frontier tier above Opus, used only by the frontier presets' deep flows. Codex
  adds the GPT-6 family (`gpt-6-sol` flagship, `gpt-6-luna` cheap tier, `gpt-6-astra`
  frontier-only premium) and drops `gpt-5.4` / `gpt-5.4-mini` (retired from Codex 2026-08-31;
  persisted rows remap to their GPT-6 successors). Copilot's curated default Sonnet moves from
  the deprecated `claude-sonnet-4.6` to `claude-sonnet-5`, adds `claude-opus-5.5` /
  `claude-fable-5.1` / `gpt-6-*` / `gemini-3.8-flash` / `grok-4.7` to its catalog, and drops six
  models GitHub deprecated on 2026-09-01 (`claude-opus-4.5`/`4.6`, `claude-sonnet-4.5`/`4.6`,
  `gemini-3.1-pro`, `raptor-mini`) with remaps to live successors. The same remaps apply to a
  task escalated before the upgrade (its stored escalated model resumes on the successor) and to
  `harness.escalationMap` targets — an ambiguous target (retired on one backend, live on another,
  like `gpt-5.4`) is left as written and logged as a warning at startup. OpenCode's free-tier picks
  refresh to opencode-ai 1.18.32 (`nemotron-3.5-lightning-free` replaces the retired
  `deepseek-v4-flash-free` as the mini pick).
- **Escalation ladder is now provider-scoped.** `DEFAULT_ESCALATION_LADDERS` replaces the flat
  `DEFAULT_ESCALATION_MAP` — a shared model slug like `claude-sonnet-5` now climbs differently on
  Claude Code (→ Opus 5.5) than on Copilot (→ Opus 4.8), instead of one value winning for both.
  `settings.harness.escalationMap` is unchanged in shape (still flat, still user-overridable) and
  now merges over whichever provider the generator runs on.
- **Every preset pins an explicit effort on every row** — no row inherits the global preset
  effort or a provider CLI default anymore. Routing changes alongside the new model ids:
  - `mixed` runs `plan` on Claude Code Opus 5.5 at `xhigh` (was Copilot Sonnet 4.6), and its
    `refine` moves from `gpt-5.6-terra` to `gpt-6-luna` at `high`.
  - `mixed-economic`'s implement critic is now Codex `gpt-6-luna` at `xhigh` — a cross-provider
    gate (was Claude Sonnet at `high`).
  - The frontier family puts the vendor's top model on the deep flows at `max`: `claude-frontier`
    and `mixed-frontier` run `plan` / `implement` / `ideate` on Fable 5.1, `codex-frontier` on
    `gpt-6-astra`, and `mixed-frontier`'s critic moves to `gpt-6-astra`. Light flows no longer
    inherit `max`: `refine` / `readiness` / `ideate` run at `high` and `createPr` at `medium`
    in every frontier preset.
  - `codex-economic` drops from `gpt-5.6-terra` at `high` to `gpt-6-luna` at `xhigh`, and
    `codex-strong-gate`'s generator follows (the gate stays on the flagship, now `gpt-6-sol`).
  - The per-provider new-install defaults change for two backends: Copilot moves from GPT
    (`gpt-5-mini` / `gpt-5.4`) to Claude Sonnet 5 on `refine`, Opus 4.8 on
    `plan` / `implement` / `ideate`, and `gpt-5.6-luna` on `readiness` / `createPr`; Codex moves
    to `gpt-6-luna` on the light flows and `gpt-6-sol` on the deep ones.
- **Dependency maintenance.** Routine dev-tooling and lockfile bumps (`zod`, `@types/node`,
  `eslint-plugin-sonarjs`, and others); TypeScript stays held at the 6.x line.

### Fixed

- **Effort is now resolved explicitly for every flow, never left to the AI CLI's own default.**
  Claude Code silently runs Opus 5.5 at `medium` effort when no `--effort` is passed — a
  regression from every earlier Opus, which defaulted to `high` — so ralphctl no longer relies on
  any provider's CLI default for an effort-capable row. `create-pr --ai` and `review` previously
  dropped their configured effort silently; both now thread it through to the AI session like
  every other flow.

## [0.22.0] - 2026-09-17

### Added

- **Grok Build CLI (`xai-grok`) as a fifth backend**, joining Claude Code, GitHub Copilot,
  OpenAI Codex, and OpenCode. Install the `grok` binary, sign in with `grok login`, then
  `ralphctl settings apply-preset grok-only` (or pick `xai-grok` per flow). Catalog models
  are `grok-4.6` (flagship) and `grok-4.5`. Doctor cannot check Grok login (no auth-status
  command). Readiness writes the shared `AGENTS.md` (same file as Codex and OpenCode; later
  writes keep a `.bak.<timestamp>` copy). Skills/agents live under `.grok/`. No
  grok-economic / fast / frontier / strong-gate presets; mixed was not rerouted onto Grok.

  Read-only flows deny edit and shell, while creating a file stays possible so `signals.json`
  can land. Grok has no `write` tool — `Write` and `Edit` are aliases of `search_replace`, the
  only tool that can create a file — so the edit gate is the permission rule `--deny 'Edit(./**)'`,
  rooted at `--cwd`: the repo (or per-task worktree) is edit-denied while the session
  directory outside it, where `grok-prompt.md` and `signals.json` live, stays writable. Shell
  is gated twice, by removing both tool spellings (`run_terminal_command,run_terminal_cmd`)
  and by `--deny 'Bash(*)'`, so a renamed tool id cannot slip through. A no-network session
  also removes `web_search` / `web_fetch`, and any closed gate adds `--no-subagents`. Grok has
  no `--add-dir` — extra roots stay a named over-grant (`--sandbox off` is forced so operator
  config cannot re-enable a workspace sandbox, and the edit rule is cwd-rooted, so an extra
  root stays writable even in a read-only flow). Because that edit rule is rooted at `--cwd`, a
  `RALPHCTL_HOME` pointed inside the repo would put `signals.json` under it; the adapter detects
  that topology, drops the rule rather than blocking the envelope, and logs the over-grant — a
  read-only flow there runs edit-capable. Both Grok surfaces now pass `--trust`:
  without it Grok skips the `AGENTS.md` and `.grok/skills` that ralphctl itself writes. Grok's
  folder trust is one grant, though — it also enables a checkout's own project permission
  rules, hooks and repo-local MCP/LSP servers, exactly as opening that repo in Grok yourself
  would, and Grok persists the decision in its trust store per folder (the repo and every
  per-task worktree path a run uses). Run ralphctl on Grok only against checkouts you would
  trust in Grok. Grok's flag surface and permission semantics are verified against
  Grok Build CLI 1.0.30's shipped CLI reference (2026-09-15); the minimum supported version is
  1.0.13, where the interactive `-s` lands.

  One thing an interactive Grok session leaves on disk is worth knowing about: it writes
  `grok-debug.log` beside the session's other artifacts — a `stdio: 'inherit'` child hands
  the terminal over and the harness can observe nothing about it, so when a session
  misbehaves that log is the only account of what happened, and it is pruned with the rest
  of the unit.

- **`ralphctl sprint reopen <id>`** — the deliberate exit from an otherwise-terminal `done`
  sprint. Lands it back in `review` (idempotent — an already-`review` sprint passes through
  unchanged) and enforces the same single-active-per-project invariant as `sprint activate`, so
  a reopen can't collide with a sprint already live on the project. `sprint close` also gained
  `-y/--yes` to skip its new confirmation (see Changed) non-interactively.

- **Blocked work is now visible everywhere an operator looks, not just the task it happened to.**
  Home's status card, the sprints list, the cross-project sprint picker, sprint-detail's header,
  the settled-run summary, and the `Next steps` block all now show a blocked count — including
  once a sprint is `done`, since unblocking there reopens it (see Changed) rather than leaving the
  count meaningless. Sprint-detail gets a `B` chord that cycles the cursor to the next blocked
  item; `u` (unblock) is now reachable from the Execute view's own tasks panel, not only
  sprint-detail and the sprints list, and once a run settles with a task left blocked the Execute
  view's hint strip names that chord instead of leaving it discoverable only through the `?`
  overlay; and a blocked card can no longer be windowed off-screen. The Flows menu stops
  disagreeing with every other surface about an all-blocked sprint: where it used to advise
  running Plan for a sprint that already has a full task list — a flow the menu doesn't even offer
  at `planned`/`active` — it now says that every remaining task is blocked and unblocking one
  makes it runnable again. On the CLI, `sprint progress` groups blocked tasks by root cause
  instead of listing a whole cascade as equal-weight rows — an upstream-blocked chain collapses
  under the task that's actually broken, each with its reason and a `ralphctl task unblock <id>`
  hint — and `task list` prints a blocked task's reason plus a recovery hint the same way.

- **The generator can say what, specifically, it's stuck on.** The `task-blocked` signal gains
  optional `blockerClass` (`missing-information` / `ambiguous-request` /
  `contradictory-information`), `question` (the one thing that, answered, unblocks it), and
  `whatUnblocksMe`. When the generator supplies them they're persisted on the task and shown
  alongside the reason in both `ralphctl task list` and the TUI, instead of free-form reason
  prose being the only clue. All three are optional — a plain reason-only block still works.

- **A block now raises a banner and an OS notification** the moment a task is saved as
  `blocked` — whether an attempt settled that way, a parallel task's worktree could not be set up,
  its branch hit a fold conflict, or a resumed run found the task's attempt budget already spent.
  Previously the only signs were the Tasks panel and `progress.md`, which meant an unattended run's
  most common failure mode was also its quietest.

### Changed

- **Both doors to `done` now confirm before closing over blocked work, naming the tasks.**
  Closing a sprint has always been able to proceed with blocked tasks left in it — that's still
  true, this is a confirm, not a refusal — but neither path used to say so. `sprint close` (the
  TUI launcher and the CLI command) and the review flow's auto-done transition (an empty or
  repeated feedback round) both now load the sprint's tasks and, if any are blocked, ask first. In
  the TUI the pre-flight confirm folds in a blocked/todo count and the in-chain gate names each
  one; on the CLI, `sprint close` prompts with the same names (`-y`/`--yes` skips it) and, once
  the close proceeds either way, prints which tasks stayed blocked and how to recover them.

- **Unblocking a task now archives its history instead of erasing it.** A clean restart still
  resets the attempt budget and drops the block classification and escalation stamps, exactly as
  before, but the cleared attempts, per-criterion verdicts, and escalation stamps are now packaged
  into one entry on the task's new `retiredAttempts` list rather than discarded — so
  `ralphctl runs stats` and the TUI's outcome card keep counting a task's full attempt history
  after an operator intervenes, not just what happened since the last unblock. The archive survives the
  revived task passing, and `runs stats` folds those runs into everything it reports: a task that
  failed three times, was unblocked and then passed counts as a four-attempt task, not a first-pass
  one, and a retired attempt's model and effort rungs count as granted and fell-through, so the
  attempt totals, the first-pass rate and the escalation rows no longer disagree about a task that
  was unblocked. Existing `tasks.json` files load unchanged; nothing
  needs migrating.

- **Unblocking a task on a `done` sprint reopens it** (`done` → `review` → `active`) instead of
  reviving a task with nowhere to run — closing a sprint with blocked work is a legitimate
  descoping call, but it shouldn't make that work permanently unreachable if someone later
  supplies what it needed. The reopen obeys the same single-active-per-project invariant
  `sprint reopen` does, rather than walking around it: when another sprint of the project is
  already `active` or in `review`, the task is still revived but the sprint stays `done`, and the
  operator is told so: the CLI prints a note naming the peer that holds the project and the
  `ralphctl sprint close` that releases it, sprint-detail's `u` appends the same reason to its
  toast, and the Sprints list's bulk `u` counts how many sprints stayed closed instead of
  reporting N/N. Whenever an unblock does reopen a sprint, the CLI and the TUI toast say so
  (`done → active`). A reopen that fails for any other reason (the sprint can't be read or saved)
  fails the unblock and leaves the task blocked, so a plain retry works. Unblocking a task that is
  already `todo` never reopens a closed sprint — nothing is revived, so the close stands. Two sprints of one project can never both hold the working tree — their repo locks
  key on the sprint directory, not the project, so they would not mutually exclude.

- **Prompt templates reworked against Anthropic's prompt-engineering guidance.** New shared
  partials — instructing autonomous operation (decide and proceed instead of asking a question
  nobody is there to answer; a turn that ends on a plan instead of the tool calls that execute it
  is indistinguishable from a turn that did nothing), batching independent tool calls in one turn,
  bounding how much command output gets quoted versus written to a file, an evaluator
  failure-modes checklist (resist being talked out of a finding, rubber-stamping a green verify
  script, and inventing a defect with no evidence), and a mid-run evaluation-checkpoint shape —
  now back `implement`, `implement-continuation`, `evaluate`, `evaluate-continuation`, and
  `reproduce`; task-field and task-sizing guidance is likewise shared between `plan` and `ideate`
  instead of duplicated. A generator or evaluator session should read as noticeably less prone to
  stalling on a question, and more exacting about evidence.

- **The nine bundled skills that documented signals via `<note>` / `<decision>` angle-bracket
  tags now teach the actual contract: typed objects in `signals.json`.** The tags were never
  parsed by the harness — a skill following that guidance produced a tag nothing read. The
  skill-contract checker gained a rule (S7) that flags the old tag syntax in any SKILL.md, bundled
  or operator-authored, so the mistake can't ship silently again. S7 matches only the tag syntax
  it's after: generic type parameters like `Array<Change>`, `Set<Note>` or `Promise<Evaluation>`
  in a TypeScript- or Java-oriented operator skill no longer raise a spurious "skill contract
  violation" warning.

### Fixed

- **A dirty working tree asks instead of killing the launch.** Implement ran two dirty-tree checks:
  a hard gate before the setup script that aborted the run outright, and the interactive keep /
  stash / reset / cancel menu after it. The hard gate waived only one narrow case — a task still
  `in_progress` with a running attempt — so a tree left dirty by a cancelled run, or by a task an
  operator unblocked (which archives the very attempts that waiver keyed on), failed the launch
  before the menu that would have resolved it ever appeared. The hard gate is gone and the menu now
  runs before the setup script, right after branch resolution: every question the run has for you is
  asked up front, and the multi-minute setup script runs against a tree you already settled. If the
  setup script itself changes the tree (a rewritten lockfile, generated files that aren't ignored),
  the same menu comes back for those changes, naming the script — otherwise they would have been
  swept into the first task's commit. A setup script that leaves the tree alone adds no prompt, and
  changes you already chose to keep aren't asked about again.

- **Sprint detail's lower half is reachable again on a normal-height terminal.** The view hands
  ↑/↓ to its own card cursor, which left the page itself with no keyboard scroll at all — so on
  any terminal where the banner and header cards already fill the viewport, the whole Tasks
  section sat below the fold, the cursor walked through rows nobody could see, and the new
  `B` jump-to-next-blocked chord looked like it did nothing. The page now follows the focused
  card: whichever card holds the cursor registers itself with the scroll region, which scrolls
  exactly as far as it takes to bring it into view and no further, so a deliberate mouse-wheel
  scroll is never fought. Pressing `b` for the compact banner is no longer a prerequisite for
  seeing your own tasks.

- **Action results on sprint detail are pinned instead of scrolling away.** `✓ unblocked "…"` was
  rendered inside the page body, at the tail of the Tickets pane — which on an overflowing view
  is below the fold, so unblocking a task appeared to do nothing at all. The message now sits in
  the shell's pinned status row next to the banner stack. This matters most for the case it was
  added for: unblocking a task on a closed sprint whose reopen the single-active-per-project
  check refuses reports that the task was revived but its sprint stayed closed, and that note was
  exactly the one nobody could see. It also now leads with `⚠` rather than `✓`, because a tick in
  front of "cannot reopen sprint" reads as "all done" when the operator still has work to do.

- **The breadcrumb's sprint status chip no longer goes stale on sprint detail.** Home and Flows
  both re-stamp the cached status from every snapshot they load; sprint detail did not — and it
  is the one view that transitions the sprint under you, since unblocking a task on a `review`
  sprint reopens it to `active`. The header card read ACTIVE while the breadcrumb still claimed
  REVIEW.

- **The Baseline card no longer reports a negative age.** `✓ Pre verify -95ms ago` showed up right
  after a verify ran, because the elapsed helper subtracted a just-written timestamp from a
  coarser 1 Hz clock reading and never clamped the result.

- **The footer no longer runs its two hint groups together.** The view's own hints and the global
  tail were joined by a bare space, so `u unblock (3) esc back` read as one hint whose key was
  `(3)`. They are separated by the same `·` both groups already use internally.

- **Home stops offering to create your first project when you already have several.** The
  get-started row gated on whether a project was _selected_ rather than whether any exist, so
  browsing without a current pick contradicted the card beside it reading "3 projects in storage".
  The same card also now says "1 ticket" rather than "1 tickets".

- **A blocked task's rejected diff is no longer destroyed on the parallel implement path.** The
  serial path already quarantined a self-block's rejected diff to `git stash` so the shared
  worktree stayed clean for the next task; the parallel path's per-task worktree had no such
  step, so a worktree that ended up blocked was force-removed with its uncommitted diff still in
  it — verified, committed-then-unlandable work included, since a fold conflict re-blocks an
  already-`done` task after its commits landed. Both paths now stash the rejected diff before the
  tree is touched again, keyed on sprint + task and located by its own message rather than by a
  caller-remembered index, with every push / list / pop in the run serialised through one
  in-process queue; a stash pushed by another process mid-run stays out of scope. The parallel
  path also keeps the task's worktree branch ref alive instead of deleting it whenever the task
  ends blocked or the branch never completed its fold — a Ctrl-C landing between a task settling
  `done` and its fold used to delete the very ref holding that task's unfolded, already-verified
  commits. That holds even when Ctrl-C lands after the block is saved but before the task's chain
  has finished: the teardown checks the task's saved state before removing the worktree, and leaves
  the worktree on disk when that state can't be read. The kept ref is a recovery window, not permanence: the next launch of that task
  force-deletes it. Past that point a blocked task's commit SHA is still in `tasks.json` (an
  unblock archives it into `retiredAttempts`) and on `progress.md`'s `- Commit:` line; an
  interrupted fold's SHA survives on `progress.md` only, because the run's epilogue resets that
  task to its pre-wave copy — either one feeds a manual `git cherry-pick` until gc prunes the
  object.

- **A crash inside a parallel task's chain no longer strands its worktree.** An error thrown
  (rather than returned) anywhere in a task's per-task chain was swallowed and replaced by an
  unrelated `TypeError`, and the worktree teardown was skipped entirely — so the task's
  `wt-<task>` directory and branch ref survived on disk and every later launch of that task failed
  while creating its worktree, until someone removed them by hand. The teardown now runs on that
  path too, and the original error surfaces unchanged.

- **Restoring a quarantined diff can no longer leave conflict markers behind.** When the stashed
  diff from a blocked attempt could not be re-applied cleanly, git had already written the
  conflicted, marker-laden merge into the working tree while the harness logged that the retry
  would start from a clean tree and carried on — so the next verify read the markers as a broken
  baseline and the following commit could contain them. The diff is now only restored onto a clean
  tree, and a restore that fails is undone back to that clean state; the diff stays in the stash,
  recoverable under the same message. On a tree that already has changes (kept at the dirty-tree
  prompt, say) the diff is left in its stash with a warning naming it, rather than risk an undo that
  would wipe those changes too.

- **Resuming a parallel implement run no longer silently does nothing.** A dependent task whose
  prerequisite had already settled `done` in an earlier session read as a dangling dependency once
  the resumed run narrowed its graph to just the remaining tasks — the schedule failed closed, and
  that failure was swallowed into an empty wave list, so the run reported `completed` having run
  nothing. Resuming now tells the scheduler which ids outside the queue are already satisfied, and
  a task graph that's genuinely unschedulable (a real cycle or dangling id) is reported to the
  operator as a launch failure instead of a quiet no-op.

- **`ralphctl sprint close` on a sprint that isn't in `review` fails immediately** with the
  invalid-state error, instead of first prompting `N task(s) are blocked … Close anyway?` for a
  close that was never valid — and, in a script, instead of exiting with a confirmation-missing
  error that named the wrong problem.

- **Model-authored task text can no longer drive the operator's terminal.** A `task-blocked`
  signal's reason, question and "what unblocks me" come off a generator that has just read an
  attacker-controllable repository, and a task's name comes off the planner, so all of them are
  now stripped of terminal control characters and length-clamped before they reach the CLI, the
  Tasks panel or an OS notification — a prompt-injected name or answer can't emit ANSI/OSC escapes
  into the terminal or flood a list row with a multi-megabyte field. `task list`, `task unblock`,
  `sprint progress` and `sprint close` neuter every name they echo. The same normalisation runs
  when the signal is read, and it never rejects one: an over-long field is truncated, not refused,
  so a single bad field can't sink a whole run.

- **A bundled skill can no longer talk a phase — or a turn — into an invalid signal.** The
  cross-phase iterative-review skill hardcoded `task-blocked`, and the TDD and debugging skills
  named `task-complete` and `decision`, in prose that is also loaded into `plan`, `ideate` and
  `readiness` — phases whose contract accepts none of them — and, inside `implement`, into the
  evaluator turn, which is installed with the same file and has no schema for either. One stray
  signal fails validation for the whole `signals.json`, so a fully approved plan, ideate,
  readiness or evaluation session was silently discarded. The iterative-review skill now points
  at whichever blocked/note signal the flow it was loaded into actually accepts, and all three
  qualify `task-complete` and `decision` as generator-role kinds. Skills that suggested writing a
  `note` now do so only when the active output contract accepts one — the best-of-N judge turn,
  which runs with the same skills mounted, accepts only its verdict, and a coached `note` there
  silently discarded the judge's choice. A compatibility test now checks
  every bundled skill's signal mentions against the contract of every flow and turn it mounts in.
  The evaluator-checkpoint and decisions prompt partials now show a real ISO-8601 timestamp
  instead of a `<ISO-8601 timestamp>` placeholder, so a model copying the block verbatim writes a
  file that validates.

- **Interactive sessions no longer hang on a black screen after the TUI hands over the terminal.**
  Seen with Grok but provider-agnostic: an interactive CLI queries the terminal for its capabilities
  on startup and blocks until the reply arrives, and ralphctl — whose stdin handle was still reading
  after Ink unmounted — swallowed that reply about half the time (every time through the production
  host). The TUI now releases `process.stdin` before spawning the child and restores it afterwards.
  Measured in a real iTerm window through the real host: 0 of 8 launches reached Grok's pager before,
  8 of 8 after. Every interactive spawn also drops a `spawn-context.json` beside the session's other
  artifacts recording the stdin state it was handed, so a future hang can be diagnosed from disk.
  Full writeup in `.claude/docs/INTERACTIVE-HANDOFF-HANG.md`.

- **A parallel task that hits its attempt budget while resuming now stays blocked**, instead of quietly
  coming back `in_progress` and re-blocking (and re-notifying) on every relaunch. The same fix closes a
  worse sibling bug: a task that failed or was interrupted mid-wave could reset an unrelated, already
  finished task in that same wave back to `todo`, discarding a completed and folded result. Merging a
  wave's results now only ever updates the one task each part of the wave actually settled, and a block
  already saved to disk right before an error or an abort is recovered rather than overwritten.

- **A relaunched task with quarantined work no longer loses it.** Two related fixes: a baseline check
  that blocks the very first thing an attempt does no longer restores that quarantined work first and
  then leaves it stranded, and a Ctrl-C or crash landing in a parallel run right after that work was
  restored — but before it was committed or blocked again — now puts it back where it can be recovered,
  instead of removing the task's worktree with it still inside, even when an earlier failed restore had
  already left an older, unrelated quarantined entry for that same task sitting in the stash. The
  quarantined work also no longer counts toward the baseline check itself, which previously could let it
  be committed once the operator chose to proceed past a check it had turned red.

- **Relaunching a bugfix task after it's unblocked now continues from the failing test it already wrote**,
  instead of silently writing and validating a second one on top of the same quarantined work. If the
  restored work brought back a change to that test too — a weakened assertion from the attempt that
  blocked, say — the test is kept rather than discarded, so the evaluator re-checks it and reports the
  tampering instead of the retry looking like it validated a fresh, untouched test; it's dropped only when
  the test genuinely isn't in the tree.

- **A parallel task's isolated worktree now checks what its setup script changes there against what the
  operator already saw in the main checkout**, instead of letting it ride along unremarked. A change the
  operator already dealt with (kept, stashed, or reset) is discarded from the worktree right after setup —
  logged with the paths and a remedy, since a red verify in that worktree can trace back to it — before
  the task's commit; a change they never saw blocks the task — or is kept with a warning, under the
  "continue" dirty-tree setting — naming the script. The answer is remembered past 200 seen paths too,
  collapsing into the directories that cover the most of them rather than losing paths off the end, and it
  no longer trusts a stale success: a later run for that repo that actually failed or errored now forces
  setup to run again on the next launch instead of skipping it. A sprint started before this shipped runs
  setup once more on its next launch either way, to record an answer for the first time.

- **A working tree with only new, untracked files is no longer treated as clean.** A repository or global
  git setting that hides untracked files from `git status` (`status.showUntrackedFiles=no`) could make
  ralphctl's dirty-tree checks, its commit step, and its quarantine stash all miss brand-new files —
  silently skipping a commit of the AI's own work.

- **A dependent task that's only blocked because it's waiting on another blocked task no longer stays
  shown as blocked in the Execute view once that other task is unblocked.** It now correctly renders as
  runnable again, matching what already happens for a task unblocked directly.

- **A task left behind by a sprint reopen that didn't fully complete is reachable again.** If unblocking
  one task revived it but couldn't finish reopening its closed sprint, that task used to look like
  ordinary, un-flagged `todo` work — and a retry that failed the same way a second time still reported
  success. Sprint-detail's `u` and the Sprints list's bulk unblock both now recognize this case, lead with
  a warning instead of a success tick while it's still stuck, and spell out the fix: run
  `ralphctl sprint reopen <id>`, reload — sprint-detail gains the same `r` chord the Sprints list already
  had, since this view never polls for changes made outside it — then unblock again.

- **A skill folder left behind by a run that was killed or crashed mid-launch no longer permanently
  shadows a newer bundled skill.** ralphctl now marks every skill folder it installs with the run that
  created it, so a later run can tell an abandoned leftover from a project's own copy and refresh it,
  instead of treating it as a deliberate override forever.

## [0.21.0] - 2026-08-24

### Changed

- **Curated Claude presets no longer default to Haiku 4.5.** Haiku 4.5 faces an Anthropic retirement
  horizon with no Haiku 5 successor, so every cheap-flow row that pinned it — `refine`, `readiness`,
  `createPr` (and `ideate` where it applied) across `claude-economic`, `claude-strong-gate`,
  `claude-fast`, and `mixed-fast` — now runs Sonnet 5 pinned at `low` effort, Claude Code's designated
  cheap tier. The effort is pinned explicitly rather than inherited, so the light rows keep the saving
  they exist for. Haiku stays fully selectable as a model; what changed is the curated preset defaults.
  Existing `settings.ai` files are untouched — only newly applied presets pick up the new rows.

## [0.20.0] - 2026-08-21

### Added

- **`ralphctl runs stats` — the harness outcome rollup.** A read-only report over the sprint data
  ralphctl already persists, answering what used to be unanswerable: the done / done-with-warning /
  blocked mix, first-pass rate, attempts-to-done distribution, plateau rate by source, which
  escalation rung resolved each stall versus fell through, the failed-dimension histogram, and
  per-criterion pass rates. It also reports the **regression taxonomy**: how many attempts broke a
  green baseline (split `clean` / `fixed-baseline` / `baseline-broken` / unattributed), the full
  warning breakdown by kind instead of one collapsed "done with warning" counter, and abort causes,
  so an operator Ctrl-C is distinguishable from rate-limit exhaustion. Task-based and attempt-based
  rates sit in one report, each labelled with the denominator it is quoting. Scope with
  `--sprint <id>`, `--project <id>`, or `--since <date>`; `--json` emits the raw rollup for machine
  diffing, so a prompt or settings change can be measured before/after on the same task population.
- **Sprint outcome card in the TUI.** Once a sprint reaches review or done, its detail view shows a
  compact outcome report — task mix, regressions, warnings by kind, aborts (when any), first-pass
  rate, plateaus, escalation rungs that fired, and criteria pass rate — from the same rollup, so the
  TUI and `runs stats` can never report different numbers. A sprint with a regression takes the
  card's error tone.
- **Attempts now record what they cost.** Each settled attempt persists the provider-reported
  `inputTokens` / `outputTokens` and the AI-spawn wall-clock `durationMs` (absent — not zero — when a
  provider reports no usage; older records load unchanged).
- **Deterministic plan-critic check.** A new zero-token pass runs between the AI's proposed task list
  and the human approval gate, catching task-graph faults, an unknown repository, missing verification
  criteria, missing `auto` commands, placeholder/prose/multi-line commands, and duplicate criterion
  ids. Findings are advisory — they're shown above the "Approve plan?" prompt and never block the
  chain; the operator still decides.
- **Doctor now probes provider authentication for all four AI CLIs**, not just Codex. Claude Code and
  Codex answer via their own `auth status` / `login status` verbs; OpenCode reports whether it has a
  saved credential (its free tier needs none); GitHub Copilot exposes no non-interactive auth-status
  verb, so its row reports the new `unknown` status — never a guess, never a failure.
- **`ralphctl demo`** — seeds a throwaway sandbox project (three sprints, one per pre-flow state) and
  launches straight into the TUI, no provider CLI or auth required to look around. `--no-launch` seeds
  only; `--home <dir>` relocates the sandbox; `--script` replays a canned generator → evaluator
  transcript through the real Claude adapter instead of spawning a real CLI, for a fully reproducible
  first-run recording.
- **You can finally read the evaluator's verdict.** Every evaluator round has always written an
  operator-readable `evaluation.md` next to the task's round artifacts — the critique, and each
  dimension's pass / fail / n-a with its finding and any command output — and nothing in the TUI or
  the CLI ever opened it. A failed attempt read `eval failed · attempt 2` and stopped there. Press
  `v` on the focused task, in the Execute tasks panel or on a sprint-detail task row, and the file
  opens in a read-only overlay you can scroll (same chords as the `g` progress overlay; `Esc` or `v`
  closes). `ralphctl task evaluation <taskId>` prints the same file for scripts and pipes, with the
  attempt / verdict / path header on stderr so `> verdict.md` yields exactly the artifact.
  Older sprints stay readable: a task whose record predates the artifact, or whose workspace has been
  pruned, degrades to the one-line verdict it shows today — never an error.
- **`ralphctl prompts list`** — renders every bundled prompt template through the real runtime
  resolver and reports what loaded, so a broken bundle is visible before it breaks a run. CI now
  runs it against the built package on every push, and the release workflow packs and installs the
  tarball and smokes the binary before anything is published.

### Changed

- **Preset matrices refreshed ahead of the `gpt-5.4-mini` retirement (2026-08-31).** Every curated
  cheap-tier row on `openai-codex` and `github-copilot` — including the older `gpt-5-mini` rows —
  now points at `gpt-5.6-luna`, so no shipped preset stamps a model that stops answering on a known
  date. Two role-fit corrections ride along: `mixed` and `mixed-frontier` now grade their Claude
  Opus generator with an independent `gpt-5.6-sol` evaluator, matching the cross-provider implement
  split the shipped defaults already use, and `claude-only` moves readiness off Haiku onto Sonnet 5.
  `mixed` also drops refine to `gpt-5.6-terra`; the frontier family stays flagship-everywhere.
  Presets are one-shot snapshots, so this only affects an apply from here on — a stamped config on
  disk is untouched.
- **A finished run now tells you what to do next.** The settled outcome card ends with a `Next steps`
  block — the recommended flow for the sprint's current state, with the key that launches it — and a
  failed or cancelled run adds a `Post-mortem` block listing the artifacts it actually left on disk
  (`progress.md`, the trace, verify logs, the sprint directory). Every path is existence-checked
  before it is printed, and a run with no sprint of its own — a `create-sprint` that failed before
  creating one — shows no paths rather than a guessed one. The settled key set grows to
  `↵ home · r re-run · g progress`; `r` returns to Flows, which re-checks every launch trigger
  against the sprint's status as it stands now, so a sprint that moved on during the run offers the
  flow that follows rather than a stale repeat.
- **Home and Flows now give the same recommendation, checked against the flow menu's own rules.** The
  two screens derived their "next action" separately and disagreed on four of seven sprint states.
  Home's advice at `review` pointed at `create-pr`, a flow the Flows menu hides in that state, and it
  said nothing at all once a sprint was `done`; Flows recommended `implement` where no task was left
  to run. Both now read one table, `review` offers the two flows that are genuinely available there,
  and `done` points at the pull request.
- **Provider port conformance suite.** Every headless and interactive AI adapter is now driven over a
  scripted, in-process child process and checked against the same contract table, catching port
  regressions (a dropped root, a prompt inlined into argv, a missing kill rung) at `pnpm test` instead
  of in a live session. `InteractiveProviderSpec.buildEnv` now receives the engine's fully-resolved
  session context (the same mounted-root list `buildArgs` sees) and returns a `Result` — a refused
  grant spawns nothing and logs nothing, rather than silently mounting less than the caller asked for.
- **Releases are gated harder before they reach npm.** The packaged-install smoke now boots real
  subcommands (`skills list`, `agents list`) under a throwaway home instead of only `--version`, which
  answered before the bundled prompt/skill/agent assets were ever checked — the exact blind spot that
  let the 0.15.0 fresh-install break ship. The release pipeline also validates the changelog section
  for the version _before_ publishing (a missing or empty heading now fails the release instead of
  silently substituting a git log), and runs the same coverage floors and dead-code check as CI —
  floors that now cover the TUI, previously excluded from measurement entirely.
- **Welcome view holds on the zero-CLI warning.** When first-run setup detects no AI CLI on `PATH`, the
  view used to auto-route away in the same tick the warning rendered, so it was never actually
  readable. It now waits for `↵` / space / `Esc` before continuing.
- **A stuck task now samples two candidates before giving up.** `settings.harness.bestOfNCandidates`
  ships enabled at `2` (was `0`, off): when a task has already exhausted the model ladder and the
  same-model change-of-approach nudge, it gets one more attempt that samples two candidate solutions
  instead of one and keeps the better — selected by verification first, then by judging — rather than
  settling done-with-warning right away. The rung fires at most once per task and only for tasks that
  got that far, so the extra spend is bounded to one doubled attempt. To turn it off, set
  `harness.bestOfNCandidates` to `0` (TUI Harness settings or
  `ralphctl settings set harness.bestOfNCandidates 0`); the four `*-economic` presets now pin it to
  `0` for you, so cost-sensitive setups keep the previous behaviour by applying one of them.

- **The two in-loop plateau detectors now follow your `harness.plateauThreshold`.** The
  fingerprint-repetition and action-entropy checks that run right after each evaluator turn used to
  use a hardcoded three-turn window (entropy: a single turn) and ignored the exemptions the main
  plateau predicate applies, so they could end a loop earlier than you asked for — and precisely
  where the calibrated predicate had judged the run to be making progress. Both now window from
  `harness.plateauThreshold` and only speak when the work-product fingerprint is unchanged and the
  evaluator's critique has not shifted across that window: an AI that keeps editing the tree, or an
  evaluator raising genuinely new complaints, is no longer cut short. The trade is deliberate — a
  loop that is stuck in a way only these detectors can see may now run on to its turn budget instead
  of wrongly burning an escalation rung plus a whole attempt; a genuinely stalled loop still exits at
  your `plateauThreshold`, now attributed to the main predicate rather than to a detector. Existing
  sprint journals and attempt records naming the old detectors keep loading and rendering unchanged.
- **The action-entropy plateau detector is now opt-in** — `harness.entropyPlateauDetector`, default
  off (TUI Harness settings, or `ralphctl settings set harness.entropyPlateauDetector true`).
  Existing runs are no longer subject to entropy-driven exits at all. The signal is a proxy for a
  proxy — the harness never sees the AI's raw tool use, only the spread of the signal kinds it
  reports — and the count-based `plateauThreshold` predicate already covers the same ground.
- **GitHub Copilot catalog reconciled to the 2026-08-18 supported-models doc** (28 → 31 models).
  Added `gemini-3.7-flash`, `mai-code-1.1-flash`, `kimi-k3`, and the first xAI entries `grok-4.5` /
  `grok-4.6`. Two preview graduations changed their display name and so their slug:
  `gemini-3.1-pro-preview` → `gemini-3.1-pro` and `raptor-mini-preview` → `raptor-mini`. GitHub
  delisted `gemini-2.5-pro` and `gemini-3-flash`, which are dropped from the catalog. All four
  retired slugs remap automatically on load — pinned settings land on `gemini-3.1-pro`,
  `raptor-mini`, `gemini-3.1-pro`, and `gemini-3.5-flash` respectively — so no config edit is
  needed. Every new and renamed slug is convention-derived from the doc's display names and could
  not be validated against the live CLI: the Copilot CLI still cannot enumerate its catalog
  non-interactively (github/copilot-cli#700).

### Fixed

- **Aborted attempts now say WHY they aborted** (#289). The abort-cause taxonomy had exactly one
  writer, so `runs stats`' abort table and the TUI task card could only ever print "process crash"
  or "unknown" — every blocked task landed in the same anonymous bucket. A task block now records
  the new `self-blocked` cause (nothing was killed: a `<task-blocked>` signal, a signals-contract
  failure, or a red harness verify gate), and a block driven by a dead AI child records
  `watchdog-killed` / `process-crash` plus the signal or exit code it died with — the idle-stdout
  watchdog marks its own kills at the spawn site, so a wedged session is no longer indistinguishable
  from an external SIGTERM. Ctrl-C and rate-limit exhaustion still tear the run down before any
  settle observes them and are unchanged (they resume as `process-crash` on the next launch).
- **Parallel runs can no longer silently drop learning-ledger rows** (#288). Every branch appends to
  the shared `learnings.ndjson`, but the size-bounding compaction was an unguarded read-modify-write:
  a sibling's learning landing mid-compaction was clobbered without a trace. The append and the
  bound now run as one critical section behind a per-run mutex, the same guard `progress.md`
  already had.
- **A CRLF stream no longer blinds the Claude and Copilot adapters** (#290). Their JSONL guards
  required the raw line to end with `}`, so a single trailing `\r` made every record fall through as
  plain text: no session id (every round cold-started instead of resuming), an empty body, no token
  usage, and stdout rate-limit detection disarmed — all while the run still reported success. Line
  endings are now stripped centrally and `JSON.parse` is the only judge of what is JSON.
- **The attempt card's `v to open` hint now appears only on the attempt `v` actually opens** (#291).
  Every attempt row used to advertise the chord while it always opened the latest recorded
  evaluation — reading attempt 1's card and pressing `v` showed attempt 3's verdict.
- **The Execute page no longer scroll-fights its own task cursor** (#292). Arrow keys belong to the
  Tasks panel alone now (as on every other cursor-owning view), opening and closing an overlay no
  longer silently jumps the page back to the top, and the settled result card is row-capped so the
  footer stays reachable.
- **An evaluator quoting markdown can no longer truncate its own verdict** (#294). A `## ` line
  inside a dimension's fenced evidence ended the Dimensions section, silently dropping every
  dimension after it from the TUI overlay and `ralphctl task evaluation`. Section splitting is now
  fence-aware, matching the dimension splitter one level down.
- **`roundsApplied` counts only review rounds that actually committed** (#295). A round whose
  commit failed or found a clean tree still reported "applied", inflating the sprint's applied-round
  count in the journal and PR copy.
- **The help overlay fits the terminal again** (#296). Section-title margins were never charged to
  the row budget, so on a small terminal the card's bottom border and footer were pushed off-screen
  while the `lines X–Y of N` counter claimed rows you could not see. One help row is now exactly one
  terminal row, and the counter matches what is visible.
- **"Add ticket" is now a real row in the Flows view** (#298). The flow was registered but invisible
  in every state — and had it ever surfaced, selecting it would have failed with "Unknown flow". It
  now appears for draft sprints (the same gate as every other add-ticket entry point), and a new
  registry fence test fails the suite if a future flow lands unroutable.
- **A big command line on macOS/Linux is no longer misdiagnosed as a Windows argv overflow** (#299).
  Any spawn failure with a ≥32 KiB command line was reported as the Windows limit and made
  non-retryable — pointing the operator at the wrong problem when the real cause was a missing CLI
  on PATH. The size heuristic now applies on Windows only.
- **The OpenCode model picker no longer loses your paid models in silence** (#300). When the
  `opencode models` probe failed — binary missing, not authenticated, timeout — the picker fell back
  to the eight free-tier ids with nothing logged anywhere. Every fallback now records why at warn
  level, and the probe budget was raised from 5 s to 15 s.
- **The npm tagline caught up with 0.19.0** (#301): the package description and keywords now name
  OpenCode alongside the other three backends, so the fourth backend is searchable.
- **Two same-millisecond writers can no longer splice an atomic write** (#302). The temp-file name
  was unique per process but not per call; a per-call counter closes the nanoscale window in the
  no-torn-file guarantee the persistence layer leans on.
- **A single turn could no longer end a task's attempt on an entropy "plateau".** The action-entropy
  detector scored ONE turn's signal-kind mix: a turn that reported only `change` signals scored zero
  diversity and exited the gen-eval loop, burning an escalation rung and a whole attempt on a run
  that was working normally. Entropy is now pooled across the whole plateau window (so a generator
  alternating kinds across turns reads as varied, which it is), and the detector must additionally
  agree with the calibrated plateau predicate before it can exit.
- **OpenCode interactive sessions could silently lose access to extra repositories** (#278). The
  adapter used to grant only the prompt file's directory; a caller-supplied `additionalRoots` (every
  multi-repo `plan` / `refine` session) was mounted nowhere, so OpenCode would refuse to read the
  other repos with no error surfaced. It now grants every root the engine resolved, and a root that
  can't be expressed as a permission pattern (glob metacharacters in the path) fails the session with
  a named error instead of starting one that can't see what it was asked to.
- **Aborting a parallel run now actually stops it.** Answering "abort" at an in-run prompt used to be
  swallowed by the wave scheduler — in-flight sibling tasks kept running and every later wave still
  launched fresh AI sessions. The abort now stops new launches, cancels in-flight siblings, and
  surfaces the operator's abort reason verbatim in the rail and chain log.
- **A turn that merely _talked about_ rate limits no longer costs you half an hour.** Rate-limit
  detection scanned the assistant's own prose, so a non-zero exit on a task about throttling could
  match "429" in conversation, discard a fully landed `signals.json`, and sleep the backoff (~36
  minutes at the deepest rung). Stdout now only matches real throttle markers, and a landed signals
  envelope counts as proof the turn worked — it is recovered instead of thrown away.
- **An unreachable OpenCode `provider/model` id fails fast.** It used to classify as a retryable
  crash and burn the whole attempt budget on a config typo; it now stops immediately and names the
  id and the catalog that rejected it.
- **Worktree runs no longer commit the bundled skills.** The `ralphctl-*` exclude line was written to
  a per-worktree path git never reads; it now resolves the common git dir, so installed skills stay
  out of your commits.
- **AI-suggested skill names can no longer escape the skills directory.** `skill-suggestions` names
  are validated to a safe slug shape at the contract boundary — separators, `..`, and absolute paths
  are dropped before any filesystem path is built from them.
- **An evaluator process crash retries instead of terminally blocking the task.** A watchdog kill or
  spawn crash during the evaluator turn now consumes an attempt and retries within `maxAttempts`,
  matching how the generator side has handled the same failures since 0.14.
- **A diff-scoped verify pass no longer masquerades as a full-tree green baseline.** Passing gates
  scoped to the task's diff was recorded as whole-tree evidence, so a pre-existing red gate elsewhere
  later blocked the next task as a false `regressed`. Baseline provenance now records what the run
  actually covered.
- **Unblocking a task gives it a genuinely clean restart** — the transient best-of-N grant no longer
  rides along, so the first retry attempt runs one generator session, not N.
- **TUI truthfulness fixes.** A dependency-blocked task no longer renders as the active running task
  for the rest of the run; parallel runs now show live token usage and context-window state (nested
  runners had re-scoped the session id the meter was keyed on); and on a first-run session `h`/`D`
  no longer bounce back to the Welcome screen and silently re-stamp the AI preset.
- **Overlay and key-handling fixes.** The evaluation overlay windows by rendered row, so a critique
  with long wrapped lines scrolls instead of overflowing the viewport; the Welcome error state's
  `esc` hint now works; and the status banner's `d` dismiss no longer fires while a prompt owns the
  keyboard.
- **Copilot loads every installed ralphctl skill again.** The bundled `ralphctl-alignment` skill's
  frontmatter description contained an unquoted `: `, which Copilot's strict YAML parser rejects
  ("mapping values are not allowed in this context") — the skill failed to load in Copilot sessions.
  The description is fixed, the installer now quotes any frontmatter value a strict YAML parser
  would reject unquoted (round-tripping cleanly through ralphctl's own reader), and a test gate
  checks every bundled skill against the strict rules so this class of break cannot ship again.
- **CLI errors are one line, not a stack.** A malformed `settings.json` (or any unexpected failure)
  prints `ralphctl: <message>` with a debug-env hint instead of dumping a raw Node stack from the
  minified bundle.

### Removed

- **`settings.developer.showEvaluatorFailureUI`.** The flag gated a per-dimension evaluator panel that
  no production code path ever rendered, and it was unreachable anyway — absent from the Settings view
  and from `ralphctl settings set`, so hand-editing `settings.json` was the only way to set it. The
  panel it gated now reads the attempt's own `evaluation.md` and renders inside the new evaluation
  overlay, which removed the flag's reason to exist. Nothing changes for anyone: an existing
  `settings.json` still loads clean and the key is dropped on the next save.

## [0.19.0] - 2026-08-10

### Added

- **New provider backend: OpenCode** (`opencode`), joining Claude Code, GitHub Copilot and OpenAI Codex —
  and with it, effectively any model you can reach. OpenCode is vendor-neutral: it fronts 75+ model providers
  (Anthropic, OpenAI, Google, Bedrock, Azure, OpenRouter, Groq, DeepSeek, Mistral, …) plus local runtimes
  (Ollama, LM Studio, llama.cpp) on a bring-your-own-key model, so the harness is no longer limited to the
  three vendors it ships adapters for.
  Set it per flow (`ralphctl settings set ai.<flow>.provider opencode`) or stamp every flow at once with the
  new `opencode-only` preset. Two things make it different from the other three:
  - **It runs with no credentials, if you want.** Alongside your own keys, OpenCode ships a free tier, so a
    fresh install can drive a real ralphctl session without signing in to anything — useful for a first look
    and for CI jobs without secrets.
  - **It aggregates other providers.** Model ids are namespaced as `<provider>/<model>` (e.g.
    `opencode/big-pickle` on the free tier), and the reachable set depends on which upstream providers you
    have authenticated via `opencode providers login`. The model picker asks the CLI (`opencode models`) instead
    of reading a fixed list, so authenticating a provider makes its models selectable with no ralphctl
    upgrade.

  Sessions resume across gen-eval rounds, and a stale session id falls back to a cold spawn rather than
  failing the task. Skills install to `.opencode/skills/`, agent definitions to `.opencode/agents/`, and
  readiness writes the shared `AGENTS.md`. Limitations worth knowing: `opencode run` has no read-only mode, so
  a `READ_ONLY` flow is not sandboxed by the CLI (path topology is the boundary, as it already is for OpenAI
  Codex); it has no multi-root flag, so on the headless path external-directory access is auto-approved
  wholesale rather than mounted per root, and on the interactive path a multi-root project's extra roots are
  not mounted at all (tracked in #278); effort is forwarded only on the headless `run` path (`--variant`), never on the interactive
  TUI path; and plateau escalation skips the effort rung for OpenCode, since the accepted `--variant` levels
  belong to the upstream vendor behind your model id.

- **`create-pr`'s AI-authored PR content now leaves the same `meta.json` attribution sidecar every other
  AI-authoring flow (`refine` / `plan` / `ideate` / `readiness`) already writes** — a provider/model/effort
  record next to the round's `prompt.md`, so a `create-pr` run is no longer the one flow with no
  attributable trace of which provider and model authored the PR content.
- Implement retries now include a summary of the task's best prior attempts, selected and ranked
  automatically.
- Progress journal entries now include an auto-derived "Continuation state" block (verify outcomes,
  attribution, resumed-after breadcrumb).
- Implement now runs a reproduction-first step for bug-fix tasks: before the generator's first turn, a
  harness-verified failing test demonstrating the reported defect is written and handed to both the
  generator and evaluator, along with the existing tests judged relevant to the issue.
- **New opt-in `settings.harness.bestOfNCandidates` (`2`-`4`, default off)** grants one best-of-N
  candidate-sampling attempt at the top of the plateau escalation ladder — sampling N candidates on the
  unchanged model and selecting among them by verification then judging.
- Evaluator reasoning effort now escalates in lockstep with every generator model-rung climb, not only the
  same-model effort nudge.

### Fixed

- **AI sessions no longer die with `spawn ENAMETOOLONG` on Windows.** The rendered prompt was passed to the
  CLI as a command-line argument, and Windows caps a command line at 32,767 characters — which a plan or
  refine prompt reaches on its own once a sprint has some history behind it. The session failed before the
  CLI had started, with nothing in the error pointing at the cause. The prompt now stays in the file the
  harness already writes and the CLI is pointed at it, so command-line size no longer tracks prompt size.
  Affected every interactive flow (`plan`, `refine`, `ideate`, learning-distill) on all four providers, plus
  headless GitHub Copilot. Two related failures were fixed alongside it: a spawn that failed synchronously —
  which is how Windows reports this — escaped as an unhandled exception instead of failing the round, and an
  oversized command line was retried until the attempt budget ran out even though every retry rebuilt the
  same command. OpenCode needed one extra step, since it has no `--add-dir` and refuses paths outside its
  project directory: it is now granted read access to the prompt file's directory alone, layered onto your
  own OpenCode config rather than replacing it. Copilot in headless mode gets the same treatment, since it
  is the one CLI that cannot take a prompt on stdin.
- **The OpenCode free-tier default no longer points at a model that refuses every request.**
  `opencode/north-mini-code-free` returns an upstream `401` while its free-tier siblings serve normally, and
  it was the shipped light-tier default in both the per-provider defaults and the `opencode-only` preset — so
  a first run on OpenCode's free tier failed on every flow. The default is now
  `opencode/deepseek-v4-flash-free`. Note that `opencode models` still lists ids that no longer serve, so
  enumeration is not a health check; if a free-tier model starts failing, pick another from that list.
- **Interactive AI sessions now honor the configured reasoning effort.** `refine`, `plan`, `ideate`, and
  the learning-distill step all hand the terminal over to an interactive AI session, and that path
  silently dropped `effort` for all three provider CLIs — a `high` or `xhigh` setting had no effect once
  the session started. Effort now reaches Claude Code, GitHub Copilot, and Codex alike.
- **`sprint close` from the CLI now produces the same on-disk state as the TUI.** The CLI command
  previously transitioned the sprint directly, skipping the memory-mirror refresh, the opt-in
  learning-distill step, and the `progress.md` closed-separator line the TUI's close-sprint flow runs —
  closing a sprint from the CLI silently forfeited all three.
- **OpenAI Codex's stdout parse buffer is now capped like every other provider's.** An unterminated
  oversized NDJSON line (a large tool-result embedded in Codex's stream) could grow the in-flight
  line-parse accumulator without bound — the same OOM-class issue fixed for Claude and Copilot in 0.18.0,
  which Codex had not picked up. It now reuses the shared capped line-feed the other three adapters use,
  so all four providers behave alike.
- **A gen-eval attempt's action-kind tally no longer leaks into the next attempt.** The per-attempt context
  reset is now type-enforced, so the entropy plateau check always starts from a clean count on a fresh
  attempt instead of occasionally inheriting the previous attempt's tally.

### Changed

- Provider membership checks (`settings set ai.<flow>.provider`, the `--implement-<role>-provider` CLI flags,
  the TUI Settings view, the per-launch customize picker) now read one domain-owned list derived from the
  settings schema instead of four hard-coded copies. The copies still type-checked as `readonly AiProvider[]`
  after a provider joined the union, so nothing caught the drift; a liveness suite now asserts every provider
  in the union is settable and offered.
- Large internal refactor with no user-facing behavior change: ESLint's layering fences now compose
  instead of silently overriding one another, the three interactive provider adapters share one session
  engine and the three headless adapters share one stream-debug emitter, and the CLI's error reporting,
  the task-scheduling rule tables, the TUI's view routing and provider dispatch, and the windowing logic
  behind every scrollable list were each consolidated onto a single shared implementation.
- Prior-learnings injection now scores relevance to the current task and abstains when nothing qualifies,
  instead of injecting on repo/kind match alone.
- Learning ledger now merges near-duplicate entries (with `supersedes` provenance) instead of growing
  unbounded.
- Implement / plan / evaluate prompts sharpened: reproduce-before-fixing check, periodic phase recitation,
  plan-quality gate, contrastive learning capture, evaluator execution-evidence requirement, structured
  spec shape in planning.

## [0.18.0] - 2026-08-02

### Fixed

- **Corrective retry no longer burns resumed spawns on a harness-side I/O failure.** A read failure on an
  already-written `signals.json` (e.g. a permission error) was misclassified as "the AI forgot to write the
  file" and retried up to `harness.correctiveRetries` times with a misleading nudge before self-blocking with
  the same error. Only genuinely re-promptable failures (missing file, invalid JSON, schema mismatch) are
  retried now; a harness-side I/O fault self-blocks immediately.
- **Sprint picker cursor no longer jumps away from a manually navigated row.** Toggling "hide done" (`f`)
  could reshuffle the row list and snap the cursor back onto the currently-selected sprint instead of
  staying on the row the user had navigated to.
- **Plateau early-warning line no longer under-reports the longest stall streak** on tasks with more than 8
  concurrently-failing grading dimensions — the generator's "K stalled round(s)" nudge could previously miss
  a dimension that had actually stalled the longest.
- **Interactive refine / plan / ideate / readiness sessions now honor a suspended model**, matching the
  headless implement / evaluate guard. Dormant today (no models are currently suspended) but closes the gap
  for the next incident — previously an interactive session on a suspended model would spawn and fail with an
  opaque CLI error instead of a clear one.

### Changed

- **`plan` and `ideate` now default to `high` reasoning effort.** Both flows shape everything downstream of
  them, so they get the deeper default out of the box. It ranks below `settings.ai.effort` and below a
  per-flow effort — an operator who has set either keeps exactly what they chose — and clamps to the
  provider's ceiling where `high` isn't available. Every other flow resolves as before.
- **A plateau now raises the evaluator's reasoning effort in lockstep with the generator's.** When the
  same-model effort rung fires, the evaluator's own ladder is consulted independently — against its own
  provider, model, and current effort, never copied from the generator's target — and bumped if it has
  headroom, so grading rigor keeps pace with a strengthening generator instead of falling behind it. The
  evaluator's model is never escalated, only its effort, and the plateau banner names both bumps.
- **Sprint and project listing reads every entity file concurrently** instead of one at a time, speeding up
  TUI and CLI startup for installations with many historical sprints or projects.
- **Tightened the implement prompt's project-context-file rule** — secrets and credentials are now an
  unconditional "never" with no exception; the existing declared-step exception still applies to slash
  commands, hooks, MCP server config, and IDE settings.

## [0.17.1] - 2026-07-28

### Fixed

- **Planning no longer fails when the AI names a narrative signal field `body`.** 0.17.0 added an "optional
  signals" block to the plan and ideate prompts inviting `note` / `learning` / `decision` — but their
  rendered `signals.json` example only showed the required payload, and the prose said "body capped at 500
  chars". Models followed the prose and wrote `body` where the schema wants `text`. Because contract
  validation is all-or-nothing, one wrong field on a throwaway commentary signal discarded the entire
  file — including a complete, user-approved task plan — leaving the sprint in `draft` with no tasks and
  no retry path. The plan and ideate contracts now demonstrate every narrative signal they accept (refine,
  readiness, and the implement generator / evaluator gained their missing examples too), the misleading
  prose is gone, and the validator rewrites `body` → `text` on those three kinds so a near-miss can never
  sink a round again. Scoped to the narrative kinds: `body` stays untouched on `refined-ticket`,
  `pr-content`, and `commit-message`, where it is a real field.

## [0.17.0] - 2026-07-27

### Added

- **Claude Opus 5** (`claude-opus-5`) — the Opus 4.8 successor at the same price, natively 1M context (no
  `[1m]` variant, same as Sonnet 5). It's now the default Opus across `DEFAULT_SETTINGS`, every curated
  preset, and the built-in escalation ladder; `claude-opus-4-8` stays in the catalog for pinned configs
  and now carries a live ladder rung up to Opus 5.
- **GPT-5.6 family for Codex and Copilot** — `gpt-5.6-sol` (flagship), `gpt-5.6-terra` (balanced), and
  `gpt-5.6-luna` (most cost-efficient), verified against the codex CLI 0.145.0 model cache. New ladder
  rungs: `gpt-5.5 → gpt-5.6-sol` and `gpt-5.6-luna → gpt-5.6-terra → gpt-5.6-sol`. Requires codex CLI ≥
  ~0.145; older CLIs reject the new models with a clear error.
- **New Codex effort levels `xhigh` / `max` / `ultra`.** The Codex effort vocabulary is no longer floored
  to `high` — `xhigh` is valid on every catalog model, `max` on the 5.6 family, and `ultra` (plan-gated) on
  Sol/Terra. `minimal` is retired; persisted rows silently migrate to `low`.
- **Copilot catalog additions**: `claude-opus-4.8-fast`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`,
  `gemini-3.6-flash`, `kimi-k2.7-code`, and `claude-opus-5` (catalog + pin-only — plan-gated on Copilot, so
  curated presets and the default ladder stay on `claude-opus-4.8`). `gpt-5.6-sol` is CLI-verified;
  `claude-opus-4.8-fast`, `gemini-3.6-flash`, and `kimi-k2.7-code` are convention-derived from GitHub's
  docs and could not be validated on the reference account.

### Changed

- **Prompt-layer research audit** — every research source behind the prompt templates was verified against
  the live originals and the templates hardened with evidence-backed techniques: the evaluator now audits
  diffs for verification tampering (weakened/deleted tests, hardcoded expectations) and needs concrete
  evidence for FAIL verdicts too; command output in signals is bounded (~50 lines, overflow to a cited log
  file); failed rounds distill their dead ends into a `note` for the next fresh session; plateau nudges name
  the specific stall mode; generators recite goal/criteria before coding, trust the repo over stale prior
  learnings, and discover nested context files in monorepos. Fixed contract contradictions in
  `ideate`/`detect-scripts`/`detect-skills`/`create-pr` that could produce invalid `signals.json`, and
  genericized provider-biased example commands out of five signal contracts. New
  `.claude/docs/RESEARCH-REFERENCES.md` maps every source → claim → usage, including evaluated-but-rejected
  techniques.
- Implement evaluator default → `openai-codex` / `gpt-5.6-sol` (was `gpt-5.5`).
- Codex presets re-tiered onto the GPT-5.6 family (`gpt-5.5` → `gpt-5.6-sol`, `gpt-5.4` → `gpt-5.6-terra`
  across the affected rows); `codex-economic`'s ideate row moves off its former mini/full-tier gap onto
  `gpt-5.6-terra`. `codex-frontier` now genuinely stamps `max` effort instead of being floored to `high`.
- Codex plateau effort-escalation target rises from `high` to `xhigh` (`high` was permanently dead for
  every codex preset, which stamps implement at `high` already).
- **Fable 5's export-control suspension is lifted** — `claude-fable-5` is pickable again. It remains
  opt-in only (no preset row, no default escalation rung): at 2× the Opus price, adding it is an operator
  spend decision, not something ralphctl steers a task into automatically.

### Removed

- Codex `gpt-5.2`, `gpt-5.3-codex`, `gpt-5.3-codex-spark` — gone from the codex CLI's model cache; pinned
  rows silently remap to `gpt-5.5` on load (`gpt-5.3-codex` is unaffected on the **Copilot** catalog, where
  GitHub still lists it).
- Copilot `claude-opus-4.6-fast` — delisted by GitHub; pinned rows remap to `claude-opus-4.8-fast`.
- Codex effort `minimal` — no longer a valid reasoning-effort level; persisted rows remap to `low`.

## [0.16.0] - 2026-07-18

### Added

- **Portable, authorable agent definitions, ported automatically to each provider's native format.**
  Author a sub-agent persona once (Markdown + YAML frontmatter) and it renders to `.claude/agents/*.md`
  (Claude Code), `.github/agents/*.agent.md` (GitHub Copilot), or `.codex/agents/*.toml` (OpenAI Codex)
  — whichever the launch provider expects. Bundled `ralphctl-generator` / `ralphctl-evaluator`
  definitions ship out of the box, and operator drop-ins under `<appRoot>/agents/` are reusable across
  every project. Bind one to the implement generator or evaluator role with
  `ralphctl settings set ai.implement.agents.<role> <name>`; `ralphctl agents list` shows what's
  available and which role each is currently bound to.
- **`ralphctl skills list`.** CLI counterpart to the TUI skills catalog: each skill's tier, the flows
  it is enabled for (saved opt-outs applied), and its provenance (in sync / update available / locally
  modified) — for scripting and quick inspection outside the TUI.
- **Skills in the Create PR flow.** The PR-drafting session now mounts the same curated skills as the
  other flows. Its output contract keeps only the authored PR title/body and quietly drops any stray
  narrative signal (`note` / `decision` / `learning`) a mounted skill might coach, so a skill can't
  derail PR authoring by nudging the model off-contract. The code-review skill is offered as a
  recommended opt-in there rather than a default.
- **Clear a saved skill opt-out from the catalog.** Press `c` on a skill in the catalog (hotkey `K`)
  to clear a remembered per-flow opt-out — previously only possible by re-answering the remember
  prompt on a later run.
- **Startup install-integrity check.** A broken or half-upgraded global install (missing bundled
  prompt/skill assets, or a `dist/` built for a different version) is now caught at launch with a
  one-line "reinstall ralphctl" hint, instead of failing mid-flow with a generic storage error — the
  failure class behind the 0.15.1 patch release.
- **Plateau exits name their detector.** `progress.md` and escalation events now record which plateau
  detector fired (threshold / diversity / entropy), so a long run's exit behaviour can be audited from
  the journal instead of guessed at.
- **Corrective-nudge visibility.** When a session produces an invalid `signals.json` and the harness
  re-prompts it, the per-task journal outcome now reports how many corrective nudges were spent (they
  remain exempt from the turn/attempt budget).
- **Sessions are told what tooling they have.** Implement generator and evaluator prompts now name the
  bound sub-agent persona and the skills installed for the run, instead of always rendering
  "(none detected)".

### Fixed

- **Long-sprint context was silently truncated.** A fixed 4,000-character substitution backstop chopped
  the carefully capped progress journal and prior learnings down to their last 4K characters —
  discarding the sprint state header, pinned lifecycle breadcrumbs, and earlier-attempt history that
  the prompts explicitly tell the model to honor. The backstop now only fires on true overflow, and a
  fence test ties its ceiling to the largest supported context window.
- **Esc in the wide Implement layout.** With a task card expanded, Esc now collapses the card first; a
  second Esc leaves the view as before.

### Changed

- **The bundled minimal-scaffolding skill speaks downstream language.** Internal orchestrator
  vocabulary was removed from its body; the discipline it teaches — question every component, remove
  one at a time, measure, default to subtraction — is unchanged.

## [0.15.1] - 2026-07-06

### Fixed

- **Freshly installed 0.15.0 could not find prompt templates or bundled skills.** Enabling tsup
  code-splitting moved every module into a hashed `cli-<hash>.mjs` chunk, so the asset-path resolver
  — which recognized only a literal `cli.mjs` filename — fell back to the source-tree layout and
  looked for templates and `SKILL.md` folders at the wrong paths. Every flow failed on install with
  `template not found` / `bundled skill not readable`. The resolver now detects the built layout by
  probing for the co-located `prompts/` / `skills/` directory rather than sniffing the artifact
  filename, so it survives chunk hashing and any output extension.

## [0.15.0] - 2026-07-03

### Added

- **`harness.correctiveRetries` setting (1–5, default 2).** When a generator or evaluator AI turn
  exits without a valid `signals.json` (never written, invalid JSON, or wrong shape), the harness
  now issues up to this many corrective nudges — each a full resumed spawn re-prompted with the
  concrete fix — before the task self-blocks, up from a single hardcoded nudge. Applies to both
  the generator and evaluator; consumes no turn or attempt budget. Tune it under Settings → Harness.
- **A fifth evaluator floor: Robustness.** Alongside the four existing floors, the evaluator now
  also grades robustness — error-path handling, graceful degradation, and recovery — on every
  implement attempt. A floor that genuinely doesn't apply to the change is graded N/A instead of
  being forced into a fabricated pass or fail, and an N/A floor never counts toward a plateau. Each
  floor's rationale is now stated before its pass/fail verdict.
- **A same-model effort rung before the change-of-approach nudge.** When the gen-eval loop
  plateaus at the top of the model escalation ladder, the harness now first raises the generator's
  reasoning effort on the same model — provider-aware, climbing Claude up to its maximum effort —
  before falling back to nudging a different approach. Previously a shipped default effort could
  never escalate, leaving this rung inert.
- **Plan and ideate prompts now read prior learnings.** Earlier sprints' recorded learnings are
  woven into the plan and ideate prompts, weighted by relevance (same repo, then task kind, then
  recency), so planning no longer starts blind to facts the project already earned.
- **Fresh generator and evaluator attempts see prior per-criterion history.** A compact pass/fail
  record for each acceptance criterion from earlier attempts is now included in the prompt, framed
  as material to re-verify rather than re-derive from scratch.
- **Destructive CLI removes require confirmation.** The `sprint`, `project`, and `ticket` remove
  commands now prompt for confirmation on a TTY and refuse to proceed on a non-TTY unless
  `-y`/`--yes` is passed, matching the existing `runs prune` behavior.
- **Opt-in skills per flow, with a browsable catalog and a customize-picker step (#216).** Beyond
  the bundled defaults, dropping a skill into `<appRoot>/skills/<flow>/<name>/` now makes it load
  for that flow only — provider-agnostic and independent of the existing per-provider drop-in
  folders. The new "Skills catalog" view (Home menu, hotkey `K`) browses every bundled skill, shows
  where each is currently enabled and whether that copy is in sync with the bundle, and lets you
  enable / disable / update it — or update every out-of-date copy at once — without leaving the
  TUI. The pre-launch customize picker gained a matching skills step: pick what loads for this run
  only, or save the choice as the flow's new default. Five new curated skills ship with the
  catalog: `ralphctl-ponytail` (anti-over-engineering), `ralphctl-domain-driven-design`,
  `ralphctl-idea-refinement`, `ralphctl-karpathy-guidelines`, and `ralphctl-cherny-workflow`.

### Fixed

- **The task panel and header now show the real attempt number when an earlier attempt ended
  early.** After an attempt crashed part-way through (for example, a watchdog kill after the first
  round), the next attempt's first round was mislabelled — it displayed as "attempt 1 · round 2"
  instead of "attempt 2 · round 1" — because the counter was derived by assuming every prior
  attempt used its full round budget. It now uses the authoritative attempt number from the round
  event.
- **TUI cancel reliably aborts interactive AI sessions.** Cancelling from the TUI now propagates
  through refine, plan, ideate, distill, and create-PR sessions and kills the underlying child
  process — previously an interactive session could keep running after cancel, and a cancelled
  create-PR run could still open a real pull request.
- **Evaluator no longer treats N/A dimensions as failures.** A floor graded not-applicable was
  previously folded into the synthesized critique as a fake failure (skewing plateau detection)
  and rendered as FAIL in `outcome.md`; both now honor the N/A verdict.
- **Shipped binary and dev runs use a production React build.** The development build's
  per-commit `performance.measure()` retention could exhaust memory on long TUI sessions; the
  built binary and the `dev`/`start` scripts now force a production build.
- **CLI output no longer truncates when piped.** Commands now set the process exit code instead
  of calling `process.exit()` directly, so pending stdout/stderr writes are flushed before the
  process exits.
- **git and gh spawns escalate SIGTERM → SIGKILL on timeout.** A wedged git or gh child process is
  now force-killed after a grace period instead of potentially holding the repository lock
  forever.

### Changed

- **Parallel-run signals group under the right task reliably.** Harness signals from parallel
  worktree branches now carry the originating task's id end-to-end, so the execute view's
  per-task panels group them exactly instead of guessing by timestamp windows (which could
  orphan or misfile signals from overlapping tasks). Internally the three overlapping signal
  channels collapsed into one typed event stream.
- **A generator/evaluator turn that omits `signals.json` gets more than one chance to fix it.**
  Previously a single corrective nudge that also failed blocked the task even with attempt budget
  remaining; the retry is now a bounded loop (see `harness.correctiveRetries` above). Each spawn
  also mirrors the raw AI response to `body.txt` / `body-corrective-<n>.txt` under the round
  directory for post-mortem diagnosis (Claude and Codex; the Copilot adapter does not capture a
  body).
- **`outcome.md` no longer claims a retry that never happens.** A round that failed terminally
  (self-blocked, or done-with-warning at the budget cap) previously still wrote "critique
  persisted, round N+1 will retry"; terminal rounds now say the harness will not start another
  round.
- **Crash-interrupted saves can no longer resurface stale project or sprint data.** When a legacy
  bare-id file and its renamed `<id>--<slug>` sibling transiently coexist after a crash, listings
  now explicitly prefer the canonical (slugged) entry — previously the alphabetical scan order let
  the stale file win.
- **Skill files no longer grow an extra blank line on every write.** Parsing a `SKILL.md` with the
  standard blank line after its frontmatter fence left a leading newline in the body, so repeated
  parse → write cycles kept adding blank lines below the frontmatter.
- **The flows menu and home overview refresh when a flow finishes.** Returning from a completed
  flow previously kept showing launch-time state — for example "refine tickets (N pending)" after
  every ticket had just been refined — until the manual reload key was pressed. Both views now
  reload the moment a flow reaches a terminal status, matching the sprint-detail view's behaviour.
- **Selection follows the focused run.** Focusing a session whose pinned sprint differs from the
  current selection now converges the project and sprint to match it — with a confirmation toast
  — instead of leaving the selection stale, without persisting the switch to the next launch.
- **Execute-view render hygiene.** The live elapsed-time clock no longer forces the whole execute
  view to re-render every second, reducing flicker and CPU usage during long-running sprints.

## [0.14.1] - 2026-07-01

### Fixed

- **Parallel implement runs no longer lose progress-journal entries.** When a sprint runs its
  tasks in parallel waves, concurrent branches share one `progress.md`; a read-modify-write race
  could let the last writer silently drop a sibling's just-recorded attempt section. The journal's
  read → regenerate → write sequence is now serialized, so every attempt is preserved.
- **A persistently crashing AI process no longer loops forever on legacy tasks.** Tasks planned
  before per-task attempt budgets existed (no `maxAttempts`) now stop and block once the fallback
  budget is exhausted, instead of re-attempting on every relaunch.
- **AI process crashes retry within the attempt budget** instead of terminally blocking the task
  after a single crash — a watchdog kill or spawn failure is treated as a transient, retryable
  attempt rather than a hard failure.
- **Codex crash recovery keeps a recovered result.** A missing or unreadable forensic output
  tempfile is now best-effort (logged, not fatal), so a run that exits non-zero but has already
  written `signals.json` is no longer discarded.
- **Dev-mode TUI memory growth bounded.** The Node performance-hooks timeline that the dev React
  build accumulates per commit is now capped, preventing an out-of-memory crash on long runs.

## [0.14.0] - 2026-06-30

### Added

- **Two earlier-exit plateau signals in the gen-eval loop.** The inner generator-evaluator loop now
  has two additional plateau guard leaves that fire without waiting for the full `plateauThreshold`
  count. `loop-diversity-check` exits with `plateau` when the failed-dimension fingerprint repeats
  for 3 consecutive turns — a more reliable break signal than the turn budget alone. `entropy-check`
  exits when the normalised Shannon entropy over the generator's per-turn signal-kind distribution
  (decision / change / learning / note) collapses below 0.25 — a heuristic proxy for approach
  stagnation. Both guards respect the turn-budget-precedence invariant (they never pre-empt the
  final budgeted turn) and route through the same escalation ladder as the existing plateau signal.

- **Episodic task memory in the implement prompt.** Earlier settled tasks within the same sprint now
  populate `{{PRIOR_EPISODES}}` in the generator prompt. The harness derives these in-memory from
  the settled siblings already in `tasks.json` — no new persistence — and renders them as a compact
  bullet list (up to 5 most recent) so a later task can orient on what an earlier task already
  solved or got blocked on. In-sprint only in this release; cross-sprint persistence is future work.

- **`add-ticket` flow registered in the flow registry.** The add-ticket wizard is now a first-class
  `FlowManifest` entry wired into `flowRegistry`, so it appears in the TUI Flows menu for draft
  sprints. The `a` shortcut (Home / sprint detail) and `ralphctl ticket add` CLI command are
  unchanged.

- **Oversized prior-context section compression.** `PRIOR_PROGRESS`, `PRIOR_LEARNINGS`, and
  `PRIOR_EPISODES` are tail-compressed to at most 4,000 characters each before prompt substitution,
  keeping the most-recent content. A one-line truncation notice is prepended at the boundary so
  the model sees where content was omitted.

- **Structured per-criterion acceptance verdicts.** The evaluator records each acceptance
  criterion's verdict structurally — pass/fail plus a one-line evidence citation — in the
  `evaluation` signal's `criteria` array, and the harness folds these into a per-task
  `criteriaVerdicts` map from the signal itself, never from model prose. A schema refinement rejects
  an overall `passed` verdict that lists a failing criterion. The sprint-state header's pass column
  now shows `k/N` criteria graded passed instead of a coarse attempt-pass proxy. (Supersedes the
  earlier free-text `<criterion_checkpoint>` reasoning protocol, which is removed.)

- **Durable per-project decision memory.** Architectural `decision` signals are now promoted
  alongside `learning` signals into the per-project ledger (a `kind` discriminator on
  `learnings.ndjson`) and read back into the generator's prior-sprint context under a Decisions
  sub-heading, so deliberate choices persist across sprints. Declining a learning at the distill
  gate now durably retires it (a tombstone) so it leaves the prompt for good and survives context
  compaction. Migration-safe — existing ledgers load unchanged.

- **End-to-end self-verification in implement and evaluate.** When the project declares a way to run
  the product (dev server, CLI, API, or e2e suite, surfaced via `{{PROJECT_TOOLING}}`), the
  implementer must exercise the changed behaviour as a user before signalling done, and the
  evaluator verifies by running the product rather than inspecting the diff alone. Modality-agnostic
  (web / CLI / API) with an explicit static-check fallback for libraries and no-runtime downstreams.

- **Restored derived sprint-state header in the progress journal.** The journal again regenerates a
  forgery-safe state header — status, blockers, stale tasks, and a per-task pass-count table — from
  canonical sprint/task JSON in the always-kept header band, while keeping the append-only
  per-attempt journal. The inline read window is now bounded by a token budget scaled to the model's
  context window (replacing the previous fixed section count), and lifecycle / recovery breadcrumbs
  are pinned so they are never dropped from the kept band.

- **Claude Sonnet 5 in the model catalog.** `claude-sonnet-5` is now selectable for the
  `claude-code` provider (and `claude-sonnet-5` for `github-copilot`, where it went GA on
  2026-06-30). It is recorded with a 1M context window: unlike Opus/Fable, Sonnet 5 has no `[1m]`
  long-context variant because on the Anthropic API it always runs at its native 1M window in Claude
  Code. Selecting `claude-sonnet-5` requires Claude Code v2.1.197+. Sonnet 4.6 (`claude-sonnet-4-6` /
  `claude-sonnet-4.6`) stays in the catalog, so configs pinned to it keep working.

### Changed

- **Sonnet 5 is now the default Sonnet for Claude Code.** New-install defaults (`refine` / `readiness`
  / `createPr`), every preset's Claude-Code Sonnet row, and the escalation ladder
  (`claude-haiku-4-5 → claude-sonnet-5 → claude-opus-4-8`) now use `claude-sonnet-5` instead of
  `claude-sonnet-4-6`. The legacy `claude-sonnet-4-6 → claude-opus-4-8` escalation rung is retained so
  pinned 4.6 configs still climb. Copilot's curated presets stay on `claude-sonnet-4.6`: Sonnet 5's
  Copilot slug is the same string as the Claude-Code id, and the flat escalation map can hold only one
  target per key, so the Claude-Code rung wins it.

- **Lint warning ceiling added.** The `lint` script is now `eslint . --max-warnings 342`, capping
  the accepted warning count at the baseline observed after the provider-engine refactor. Any future
  increase above that count fails CI. The `lint:fix` script is left without the flag so local
  autofix is not blocked. Maintainers may lower the ceiling incrementally as existing warnings are
  resolved.

- **Provider-agnostic reasoning scaffolding in prompts.** Prompt templates no longer embed
  `<thinking>`-style reasoning blocks; they use neutral process directives that work across Claude,
  Copilot, and Codex, with reasoning depth deferred to each provider's effort setting. The
  harness-context guidance was reframed toward the durable external record the agent writes through
  (signals, role artifacts, the progress journal, and git) rather than trusting in-session
  compaction.

### Fixed

- **Progress-journal task matching by id.** Current-task journal sections are now matched by task id
  rather than by name, fixing same-name collisions and the orphaning of a task's journal entries
  when the task is renamed mid-sprint.

- **Provider stdout parse-buffer OOM caps.** A single large tool-result line embedded in the AI's
  NDJSON output stream could inflate the in-flight line-parse accumulator to tens of MB before
  a newline cleared it — an OOM-class accumulation on long-running sessions. The Claude and Copilot
  stream parsers now trim the oldest bytes back to 512 KiB when the unterminated line crosses that
  cap. Forensic body mirrors (Copilot's `body.txt`) are bounded to 256 KiB per spawn.

- **AbortSignal kill path wired to all interactive AI sessions.** The three interactive adapters
  (claude / copilot / codex) now share `attachAbortKill`, which hooks the caller's `AbortSignal` to
  a SIGTERM → grace → SIGKILL ladder for `stdio: 'inherit'` children. Previously a TUI cancel had
  no lever against an interactive session once `run()` returned — the child continued until natural
  completion, stranding the repo lock.

- **`AbortError` surfaces as `'aborted'` trace status in the chain leaf.** A thrown `AbortError`
  from inside a leaf's `useCase.execute()` now produces a `TraceEntry` with `status: 'aborted'`
  (and propagates as a chain error) rather than `'failed'`, so the TUI and trace consumers can
  distinguish user-initiated cancellation from genuine failures.

- **Readiness continue-on-error for provider-specific failures.** A readiness probe filesystem
  error or a CLI rate-limit exhaustion for one provider now emits a warn banner and lets the
  remaining providers complete their setup. Domain contract errors, global I/O failures, and
  operator `AbortError` still propagate and fail the run.

- **Review round-cap banner.** When the review loop exhausts its `maxRounds` (50) failsafe without
  a human terminal decision, it now publishes a warn banner explaining why the sprint stayed in
  `review` and how to resume, rather than stopping silently.

- **TUI out-of-memory on long implement runs.** Long sprints (80+ min) could exhaust the V8 heap
  and crash the TUI. A second round of the commit-storm fix coalesces the remaining hot event-bus
  hooks — per-task gen-eval rounds and per-spawn token usage now batch their React updates like the
  log stream already did — and the cancel-scope overlay no longer re-scans the chain event log on
  every one-second clock tick. Child-process stderr is now capped to a bounded tail instead of
  accumulating for the whole spawn, and the heap watchdog sheds finished session records earlier (at
  the 0.80 warning band, non-disruptively) so memory is reclaimed before pressure turns critical.
- **Stale state writes in one-shot views.** The create-PR and export-context/-requirements views no
  longer write state from a superseded or unmounted async run (a selection change or quick back-out
  mid-load could otherwise clobber the view with an outdated result).

## [0.13.1] - 2026-06-23

### Changed

- **Dependency maintenance.** Bumped the all-dependencies group — dev tooling and lockfile
  resolutions, including `@types/node` 25 → 26 and a within-range `ink` 7.0.x → 7.1.0 update. No
  runtime API or behavior changes.

## [0.13.0] - 2026-06-20

### Added

- **Human-readable data layout (`<id>--<slug>` naming).** Project files, sprint directories, and
  per-project memory directories are now written as `<id>--<slug>` (e.g.
  `01j…--my-project.json`) — chronologically sortable yet immediately readable without an
  id-lookup. Resolvers tolerate both the new slugged form and the legacy bare `<id>` form, so existing
  data directories continue to work without manual intervention.

- **Versioned auto-migration with consent splash.** On the first TUI launch after upgrading, a
  one-time consent screen explains what will change, runs a dry-run summary, takes a full backup of
  `data/` before touching anything, performs atomic renames, and writes a version stamp
  (`data/.ralphctl-data-version.json`). The migration is idempotent and crash-safe; a failure or
  rollback screen appears if anything goes wrong. CLI (non-TTY) invocations skip the gate entirely
  — usage is never blocked.

- **`learnings.md` human-readable mirror.** Every `learnings.ndjson` ledger now has a
  `learnings.md` sibling written alongside it on each append and promote. The mirror renders all
  learning records as readable Markdown so the ledger can be browsed without tooling. The `.ndjson`
  file remains the source of truth; the mirror is best-effort and self-heals on the next write. A
  per-append byte-ceiling guard prevents the mirror render from reading a pathologically large
  ledger.

- **Monotonic `uuidv7()` ids.** All newly created entity ids use `uuidv7` (time-ordered UUIDs),
  so same-millisecond ids now sort correctly.

- **`pnpm mock` seed helper.** Development convenience script to seed mock data for the
  `refine` / `plan` / `implement` flows, removing the need to step through the full sprint setup
  manually during UI work.

### Changed

- **Token card split into Usage + Context.** The sidebar token display now shows two cards:
  **Usage** (cumulative API tokens consumed this session) and **Context** (live window occupancy
  from the most recent assistant turn). Previously the single card inflated the context percentage
  by including cumulative cache-reads in the numerator.

- **Header shows generator + evaluator model and effort.** The implement execute view header now
  displays the generator model, evaluator model, and effort level together; the redundant
  standalone model line was removed.

- **Denser baseline card and bordered log card.** The Baseline health card is collapsed to one
  indicator per line. Baseline and Tokens render side-by-side at `xl` width. The recent-signal log
  is wrapped in a bordered card. The redundant bottom "running…" spinner was removed; log height
  scales with terminal height. Signal timestamps now render in local timezone (previously UTC).

- **Implement execute view redesign.** The execute view gained a status band above the tasks
  panel and a focused-task detail area. The sidebar was widened; step entries are force-compact.
  A sticky-sprint reset bug (the Ink host re-rendered a frozen launch-time seed after returning from
  a flow) was fixed via a render-thunk + live seed holder.

## [0.12.1] - 2026-06-14

### Changed

- **Dependency bump.** `ink` 7.0.5 → 7.0.6 — fixes stale frames on Windows when output exactly fills
  the terminal. Dev-tooling bumps (`@types/node`, `eslint`, `prettier`, `typescript-eslint`) ride along.

## [0.12.0] - 2026-06-13

### Added

- **Expanded preset matrix — 20 presets across five families.** Two new families (`fast`, `frontier`)
  and three new strong-gate variants (`mixed-strong-gate`, `copilot-strong-gate`, `codex-strong-gate`)
  join the nine presets from prior releases, for 20 total. Each family ships in `mixed` / `claude-only`
  / `copilot-only` / `codex-only` variants:
  - `fast` — cheapest viable tier at `low` effort; implement uses sonnet/mini (not haiku); `codex-fast`
    uses `minimal` effort for light flows.
  - `frontier` — flagship everywhere at `max` effort (Codex floored to `high`); tops out at opus —
    `claude-fable-5` is excluded while export-control-suspended (one-line swap to restore).
  - `mixed-strong-gate`, `copilot-strong-gate`, `codex-strong-gate` — cheap generator + permanently-
    flagship evaluator gate; mirrors the existing `claude-strong-gate` pattern for the other providers.
    Codex variant is the narrowest gap of the family (`gpt-5.4` gen → `gpt-5.5` gate).

- **`applyPreset` now stamps `harness.escalateOnPlateau`.** Standard / economic / strong-gate / frontier
  presets stamp it `true`; `fast` stamps it `false` — a plateau settles (done-with-warning) rather than
  climbing the escalation ladder, which is what makes the fast family genuinely cheap and predictable.
  The rest of `harness` is preserved verbatim. This also eliminates the old `claude-strong-gate` caveat
  about assuming `escalateOnPlateau` was on — it now guarantees it.

- **`claude-strong-gate` preset.** (Added in this release cycle; documented here for completeness.) All
  `claude-code`: cheap sonnet implement generator behind a permanently-opus evaluator gate — the only
  preset that intentionally splits implement generator and evaluator onto different models.

- **Structured per-module verify gates (`Repository.verifyGates`).** A `VerifyGate[]` — `{ pathPrefix,
command, timeoutMs? }` — supplements the legacy `verifyScript` string and wins when present and non-empty.
  Pre-task verify runs ALL gates (complete attribution baseline); post-task verify runs only the gates whose
  `pathPrefix` matches the attempt's diff footprint (`git diff --name-only HEAD` + untracked), fail-fast. A
  footprint probe failure or an empty footprint falls back to running all gates — a gate is never silently
  skipped. A monorepo task touching one module no longer pays every other module's suite twice per verify
  pass. The legacy single `verifyScript` normalises to one `pathPrefix: ''` catch-all gate — existing repos
  are untouched; no schema-version bump.

- **`detect-scripts` proposes structured verify gates for monorepos.** The `detect-scripts` flow now emits an
  additive `verify-gates` signal — one `{ pathPrefix, command, timeoutMs? }` gate per separable module root
  — alongside the legacy `verify-script` proposal. Single-module repos are unchanged (no gates emitted);
  monorepo proposals carry the chained script as the catch-all fallback the operator sees, while the gates
  persist onto `Repository.verifyGates` for diff-scoped post-verify. The TUI tasks-panel signal rows render
  the new signal.

- **`settings.harness.skipPreVerifyOnFreshSetup` (default `false`).** Opt-in: skip the FIRST pre-task verify
  of a run when this launch's own setup script already built and tested the same tree — eliminating a
  redundant verify the first task of every launch otherwise pays seconds after setup proved the tree green.
  Safe only when the setup script actually verifies (builds + runs the test gate), not merely installs
  dependencies. Default `false` keeps the strict pre/post symmetry for everyone who has not made that
  assertion.

- **Three new prompt placeholders, wired from real data.**
  - `PRE_VERIFY_RESULTS` (implement + continuation): the running attempt's pre-verify command, exit, duration,
    and log tail — so "review the baseline rather than re-running" is actionable.
  - `RETRY_FEEDBACK_SECTION` (implement + continuation): the prior attempt's failing post-verify evidence,
    injected when a `regressed` post-verify grants a retry.
  - `GENERATOR_HINTS_SECTION` (evaluate + continuation): same-round generator signals rendered into the
    evaluator prompt as unverified environment context, so environment quirks aren't re-debugged twice per
    round.

- **TUI picker keep-default effort label names value and source.** The "Keep default" option in the
  customize-for-this-run effort picker now shows the concrete effort value and where it came from (e.g.
  "Keep default (xhigh — saved row)" / "(high — global)"), so keeping a setting is an informed choice
  rather than an invisible carryover.

- **TUI settings harness section gains two new toggles and a fully editable `escalationMap`.**
  `escalateOnPlateau` and `skipPreVerifyOnFreshSetup` are now editable from the settings view (with
  one-line caveats in the hints). The escalation map is a first-class editable group: an add-rung row
  walks a two-step picker (FROM model, then TO model — targets scoped to the catalogs that know the
  from-model, self-loops excluded), each user override is a row of its own with in-place retarget or
  `(remove this override)`, and the card renders the EFFECTIVE ladder (overrides merged over the
  built-in map) as dim chains with customised ones marked. Every route persists through the same
  `harness.escalationMap.<fromModel>` grammar the CLI's `settings set` speaks.

- **CLI commands default to the pinned current sprint.** `ralphctl sprint set-current` (and every TUI
  sprint pick) already persisted the selection; now the CLI reads it back: `sprint show`/`sprint progress`
  and `project show` take an optional `[id]`, and `task list/show/unblock`, `ticket list/show/add/remove`,
  `create-pr`, `export-context`, and `export-requirements` make `--sprint` optional — all falling back to
  the pin with a one-line stderr notice naming the substituted sprint. Missing both exits 1 with
  `set-current` guidance; `sprint remove` / `project remove` clear a matching dangling pin; ticket
  add/remove success lines name the resolved sprint.

- **TUI affordances: breadcrumb `[S]`, Home digit quick-switch, picker hide-done, create-PR retry.**
  The breadcrumb sprint label now carries the `[S]` picker affordance (mirroring `[P]`); Home's
  recent-sprint rows take digit hotkeys 1–5; the sprint picker's `f` hides done sprints (default off —
  closed sprints stay reachable); the create-PR view's error card offers `r` to retry via the confirm
  card instead of dead-ending.

- **Model picker filtered to account-available models.** A per-provider `ModelAvailabilityProbe` (new port
  in `providers/_engine`) narrows the picker and settings-view catalogs to the models the operator's
  account/CLI can actually run, while the static catalogs in `settings-models/` stay the full official
  list. The probe fails open — any error returns the full catalog, so the picker never blocks or shows
  zero models. The Codex adapter reads `~/.codex/models_cache.json`; Claude and Copilot are passthrough
  for now (Copilot's models API needs the CLI OAuth token). `wire()` exposes a memoised
  `availableModelsFor(provider)` consumed by the customize picker and the settings view, with the full
  catalog as the in-flight fallback.

### Changed

- **`claude-fable-5` family guarded as temporarily suspended (2026-06-12 Anthropic export-control
  directive).** Fable 5 / Mythos 5 went down server-side. The catalog entries (`claude-fable-5`,
  `claude-fable-5[1m]`, plus the Anthropic-served Copilot `claude-fable-5`) stay in place so persisted
  configs remain valid — but the Claude / Copilot adapters now reject these models fast at launch with a
  clear message, and the model pickers flag them `(suspended)`. Gated on one reversible list
  (`settings-models/suspended-models.ts`); re-enabling is a one-line revert.

- **Verification division of labor — each gate runs exactly once.** The prompt templates now assign each role
  its own verify gate so the repo-wide script is never executed more than once per round: the generator runs
  each auto verification criterion once (never the full `verifyScript` — the harness post-verify is named as
  the sole authoritative full-gate run, and Phase 2.4 asks for the cheapest relevant check); the evaluator
  runs every auto criterion itself (independence intact) but no longer runs the repo-wide script; the plan
  template no longer emits run-the-checks steps in the good-steps example (verification belongs in
  `verificationCriteria`) and only attaches `extraDimensions` when an acceptance criterion demands a property
  no floor dimension covers.

- **Red post-verify retries within the attempt budget rather than blocking immediately.** A post-task verify
  returning red with attribution `regressed` (evaluator-passed attempt, harness-rejected) now grants a retry
  inside the task's `maxAttempts` budget: the quarantine leaf stashes the rejected diff so the retry starts
  from the last clean commit, and the failing verify command and log tail are carried into the generator
  prompt via `RETRY_FEEDBACK_SECTION`. Budget exhaustion still transitions to `blocked`, and the commit guard
  independently checks the block reason — red work never lands regardless of budget.

- **Copilot model catalog reconciled to GitHub's official supported-models list (2026-06-10).** Adds
  `gpt-5.4-nano`, `claude-fable-5`, and `gemini-3-flash` (GA rename of `gemini-3-flash-preview`); drops the
  de-listed `gpt-5.1`, `gpt-5.2`, `gpt-5.1-codex` / `gpt-5.1-codex-max` / `gpt-5.1-codex-mini`,
  `gpt-5.2-codex`, `gpt-4.1`, `claude-sonnet-4`, and `gemini-3-pro-preview`. The static catalog is now the
  official set rather than retaining superseded entries; the per-session availability probe is the mechanism
  for hiding models a given account can't use.

- **Opening a project to browse no longer switches the selection.** The Projects list and project detail
  are browse-only: opening a different project's detail no longer silently switches the current project
  (which cleared the sprint cursor as a side effect). A new `m — make current` chord on both views is the
  explicit switch, mirroring the sprint-detail opt-in.

### Fixed

- **The project/sprint combo is the user's pick, kept until the next explicit pick.** Startup lands on Home
  with the persisted project/sprint restored; finishing any flow (refine / plan / implement / …) and leaving
  the execute view (`↵`/`esc`) resets to Home — previously sprint-detail — with the same selection still in
  place. Focusing a run (Tab / Ctrl+1..9 / Sessions-open) is a _browse_: the breadcrumb shows the run's own
  pinned context while the view is mounted, but the global selection is never mutated (an earlier iteration
  "converged" the selection onto the focused run and persisted it — peeking at an old session could re-pin
  its sprint as current and the next boot landed on the wrong sprint). Explicit picks are the only switches:
  `P`/`S` pickers, Home's sprint quick-switch, sprint-detail `m`/`n`, and `create-sprint`'s reseat onto the
  new sprint (which never pins the previous sprint onto its run); `close-sprint` refreshes the status chip to
  `done` without yanking a user who switched away mid-run; the chip refreshes from every fresh snapshot load
  and on boot, and a fresh pick can no longer be clobbered by the in-flight boot probe.

- **Project detail's `r — sprints` key works now.** The hint (and header doc) advertised it since the
  view shipped, but no handler existed — the key was a silent no-op. It opens the Sprints list scoped
  to the current selection; `m` then `r` reaches the viewed project's sprints.

- **Home's "✓ now on …" switch toast expires again.** The expiry timer forced a repaint through an
  identity state-updater, which React bails out of — on an idle Home the toast stayed painted forever.

## [0.11.0] - 2026-06-10

This release refreshes the model catalogs, adds four budget-conscious presets, and reworks how the
harness recovers when a task stalls — so most work finishes on a cheaper model and only genuinely
hard tasks climb to the flagship.

### Added

- **Four budget-friendly presets — `mixed-economic`, `claude-economic`, `copilot-economic`,
  `codex-economic`.** Eight presets now ship, all first-class. The economic variants run `implement`
  one model tier below the flagship and only climb to the flagship when a task genuinely stalls — so
  most tasks finish on the cheaper model and you pay top-tier token rates only for the hard ones.
  Planning, readiness, and PR-authoring effort match the standard presets. Apply with
  `ralphctl settings apply-preset <name>` or from the TUI settings view.

- **Refreshed model catalogs.** New models are selectable per row from the TUI picker or via
  `ralphctl settings set`:
  - **Claude** — adds the frontier `claude-fable-5` plus the 1M-context variants
    `claude-opus-4-8[1m]` and `claude-fable-5[1m]`. The 1M variants are **opt-in only**: no preset or
    default points at them and the escalation ladder won't climb to them unless you add a rung to
    `settings.harness.escalationMap` (e.g. `'claude-opus-4-8': 'claude-fable-5'`). They carry a
    1,000,000-token context window, so the TUI budget bar reads correctly on long-context runs.
  - **Copilot** — adds `gpt-5.5`, `claude-opus-4.7`, `claude-opus-4.8`, the Gemini 3.x family
    (`gemini-3-flash-preview`, `gemini-3-pro-preview`, `gemini-3.1-pro-preview`, `gemini-3.5-flash`),
    `mai-code-1-flash`, and `raptor-mini-preview`.
  - **Codex** — adds `gpt-5.3-codex-spark` (text-only research preview, ChatGPT Pro). `gpt-5.2` and
    `gpt-5.3-codex` are now marked deprecated but stay in the allowlist, so configs that pin them
    keep working.
  - Validated against Codex 0.138.0, Copilot 1.0.60, and Claude Code 2.1.169.

- **The attempt cap now actually binds.** `settings.harness.maxAttempts` is stamped onto each task
  when it is planned, so the per-task retry loop and the escalation budget respect it. Previously the
  cap was shown at launch but never enforced — the loop fell through to a 1000-iteration backstop.
  Tasks planned before this release fall back to your current `maxAttempts` setting at run time.

- **"Done with warnings" is now visible everywhere.** A task that finished but never fully passed the
  evaluator used to render as a clean pass. It is now flagged end to end — in the sprint journal, in a
  dedicated "Completed with warnings" section of the PR body (both AI-authored and fallback paths),
  and with a warning glyph on the TUI task card — alongside a plain-language reason (which checks
  failed, the turn budget, the remedy applied).

### Changed

- **Smarter, more patient stall recovery.** When the generator-evaluator loop stops making progress,
  the harness now climbs your model ladder one rung at a time across successive stalls (it used to
  bump the model at most once per task), carrying the specific critique up to each stronger model.
  Only once it reaches the top of the ladder does it inject the "change your approach" directive as a
  last resort. A malformed evaluator response — the evaluator's failure, not the generator's —
  triggers a plain same-model retry without spending an escalation rung. The default patience before a
  stall counts (`settings.harness.plateauThreshold`) is raised from **2 to 3** (range 2–5), giving the
  model one more chance to break through before a rung is spent. A task that still can't pass keeps its
  work (done-with-warning) rather than having it discarded.

- **One switch for all escalation.** `settings.harness.escalateOnPlateau` now turns the entire
  stall-recovery ladder on or off, not just the plateau path — so a single setting disables escalation
  project-wide. (Name kept for backward compatibility.)

- **Config pairs that can't work now self-heal on load.** If `maxTurns` is below `plateauThreshold`
  the stall window can never fill, leaving model escalation permanently unreachable. Configs that
  violate this — valid before this release, e.g. `maxTurns: 2` tuned for fast iteration — now heal at
  load time: the threshold clamps down to the turn budget (`maxTurns: 1` becomes the minimum legal
  pair `2/2`) and the corrected pair is saved on the next write. No bricked TUI or CLI on upgrade.
  Defaults (5 turns / threshold 3) are unaffected.

- **"Add ticket" consolidated to a single flow.** The Flows menu carried two near-identical entries
  for draft sprints — "Add ticket" and "Add tickets." The richer "Add tickets" (multi-ticket loop,
  optional GitHub/GitLab issue prefill, per-ticket confirm, atomic save) is now the only Flows-menu
  entry. The single-ticket wizard still backs the `a` shortcut in the sprint-detail and home views and
  the `ralphctl ticket add` CLI command — only the duplicate menu entry is gone. No data migration.

- **No wasted spawns on blocked tasks.** When a task's pre-run check hard-blocks (e.g. a broken tree),
  the harness now skips the whole generator-evaluator loop and the redundant post-task verify instead
  of spawning the AI against a baseline it can't build on.

- **Cancelling during setup is now immediate.** The worktree setup script honours the cancel signal,
  so aborting mid-setup stops the running script rather than waiting out its timeout.

- **`codex-only` moves `implement` off the deprecated `gpt-5.3-codex` to `gpt-5.5`.** The deprecated
  model stays in the allowlist for anyone who pins it explicitly; the preset no longer targets it.

### Fixed

- **`copilot-only` flagship realigned to `claude-opus-4.8`.** Its `plan`, `implement`, and `ideate`
  rows lagged at `claude-opus-4.6` while the catalog and the escalation ladder moved to 4.8 — so
  `copilot-economic` could escalate past `copilot-only`'s own ceiling. All three rows now point at the
  catalog top, matching the ladder terminus.

- **Resetting the implement row to Codex now seeds `gpt-5.5`.** Switching the implement provider back
  to Codex (`ralphctl settings set ai.implement.<role>.provider openai-codex`, or the TUI equivalent)
  previously seeded the deprecated `gpt-5.3-codex`, which has no escalation rung and is unavailable for
  ChatGPT sign-in. It now seeds `gpt-5.5`, matching the `codex-only` preset.

- **Hardened the new stall-recovery loop.** A branch-wide review surfaced and closed two dozen edge
  cases in the reworked feedback loop. The behaviour you can now rely on: a granted retry takes
  priority over a red post-task verify (the rejected diff is stashed so the retry resumes from the last
  good commit, and the block still fires once the budget runs out); new-file tasks no longer
  false-stall, because the change detector now compares file content against every prior round, not
  just the last; a blocked task's rejected diff is quarantined so it never bleeds into a sibling's
  commit, and its recovery pointer survives an operator unblock; corrective retries re-read the real
  work instead of trusting a stale verdict; and the sprint journal can't be spoofed by AI-authored
  text or misreport which model produced a round.

- **Self-hosted GitLab issues now resolve against the right server.** Issue fetch and comment-back
  threaded only `OWNER/REPO` into `glab --repo`, so `glab` silently defaulted to `gitlab.com` and an
  issue on a self-hosted host (e.g. `gitlab.example.internal`) failed against the wrong server. The
  URL hostname is now carried through as a fully-qualified `HOST/OWNER/REPO`. The `/-/work_items/N`
  URL path is also accepted — since GitLab 16 issues are work items sharing one iid namespace, so it
  resolves to the same issue as `/-/issues/N`.

## [0.10.1] - 2026-06-07

### Changed

- **Dependency refresh.** Bumped `react` to 19.2.7 (runtime) plus dev-tooling patch/minor updates
  (`@types/react`, `@types/node`, `vitest` / `@vitest/coverage-v8`, `typescript-eslint`, `knip`).

## [0.10.0] - 2026-06-03

### Fixed

- **Unblocking a task on a `review` sprint now reopens it so Implement can resume.** A mixed run
  (some tasks `done`, some `blocked`) settles the sprint to `review`. Previously, unblocking the
  blocked tasks left them as `todo` work the Implement gate (`planned` / `active` only) refused to
  pick up — stranding the sprint with only Review / Close available. `unblockTaskUseCase` now reopens
  a `review` sprint to `active` (new `revertSprintToActive` domain transition, `review → active`),
  re-arming Implement so the revived tasks get implemented on the next run. Best-effort and
  idempotent across the single-unblock, bulk-unblock, and `ralphctl task unblock` paths.

### Added

- **Skills subsystem — harness-compatibility contract checker.** A new pure scanner
  (`src/integration/ai/skills/_engine/skill-contract-checker.ts`) validates every bundled `SKILL.md`
  against six harness rules (signal contract, git ownership, one-PR, package-manager agnosticism,
  subagent control, verify gate) and hard-fails the contract test on any violation. Operator skills
  receive a warn-only pass through the same checker — bad advice is logged and skipped, never fatal.

- **Operator drop-in skills.** Maintainers can now author global, provider-specific skills under
  `~/.ralphctl/skills/{claude,copilot,codex}/<name>/SKILL.md`. They are discovered by the new
  `createOperatorSkillSource` and installed into the target repo through the same `ralphctl-` namespace,
  `.git/info/exclude` wildcard, and tracked uninstall path as bundled skills. No per-project operator
  location — the single root is `<appRoot>/skills` (`StoragePaths.operatorSkillsRoot`).

- **Four new bundled skills (count 4 → 8).**
  `ralphctl-debugging-and-error-recovery`, `ralphctl-code-review-and-quality`,
  `ralphctl-test-driven-development` (adapted from addyosmani/agent-skills, MIT, attributed), and
  `ralphctl-surgical-simplicity` (Karpathy-derived anti-overengineering posture, Execute-scoped).

- **`pnpm skills:update` maintainer command.** `scripts/sync-skills.ts` re-vendors upstream `SKILL.md`
  files from remote URLs listed in `scripts/skills-sources.json` into `scripts/vendor/skills/` for
  human review before the adapted copy is committed to `src/…/bundled/<name>/SKILL.md`. Bundled skills
  remain frozen committed source — no runtime download.

- **Windowed-list primitive.** `src/application/ui/tui/components/windowed-list.tsx` — a single,
  id-cursor-based scroll primitive (`computeListWindow` / `useListWindow` / `WindowedList` / `OverflowRow`)
  that replaces `CardList` and `ListView` (pick-sprint's specialised `computeWindow` is retained). Arrows are primary;
  `j`/`k` are global aliases; `PgUp`/`PgDn` page; `Home`/`End` jump. `▴ N more above` / `▾ N more below`
  overflow cues; id-based cursor survives reorder and eviction. `card-list.tsx` and `list-view.tsx` are
  deleted; sprint-detail, sessions, and pick-project off-screen-cursor bugs fixed. `ScrollRegion` gained
  `suppressArrows` so a cursor-owning view is not double-scrolled.

- **Tab / Shift+Tab cycle + Ctrl+1..9 jump between running flows is now wired.** Both chords are live
  in `use-global-keys.ts`, gated off while a prompt or overlay is mounted — fixing the long-standing
  state where the keybindings were advertised but dead. `Ctrl+1..9` requires a kitty-keyboard-protocol
  terminal (iTerm2 / kitty / WezTerm / foot); in other terminals it is an inert no-op and the help
  overlay labels it as such. `Tab` cycling works everywhere.

- **`BlockedTask.blockKind` structural discriminant.** `'upstream' | 'own'` replaces the fragile
  `blockedReason.startsWith('blocked upstream')` text match. Legacy `tasks.json` entries without the
  field are migrated at read time (prefix match infers `'upstream'`, all others `'own'`).

- **Flow-clarity UX.** Execute header names the actual flow (not always "Implement"); sprint-detail
  next-action counts `in_progress` tasks as resumable and surfaces a crash-resume hint; per-attempt
  round counter never exceeds its cap; action-oriented disabled-reasons; a status-aware orientation
  card in the flows view.

- **Affordance-hints refactor.** Footer + per-view hints derive from `keyboard-map.ts`; a gated handler
  auto-hides its hint via the new `ViewHint.enabledWhen` field; status-bar's hand-maintained
  `GLOBAL_HINTS` replaced by `footerGlobalHints` derived from the keyboard map; `q`-quit hint shows
  on Home only; doctor glyph uses a token.

- **Plateau "change your approach" nudge + the model ladder is live by default.** When the
  generator-evaluator loop plateaus (the same checks keep failing with no real progress),
  `escalateOnPlateau` (now defaulting **on**) grants one more attempt: it climbs the model ladder
  when a stronger rung exists AND injects a "you have plateaued — change your approach" directive
  into that attempt's generator turn. For a top-of-ladder generator (e.g. the default Opus) there is
  no higher model, so it keeps the model and relies on the directive to break out of a non-converging
  approach. The directive renders via a new `{{PLATEAU_DIRECTIVE_SECTION}}` in the implement prompt
  and is generator-only (the evaluator's rubric is held constant).

- **Tasks-column windowing in the Execute view.** The middle Tasks column now renders an anchored
  window of cards centred on the active task (`computeAnchoredWindow`) rather than mapping the entire
  task list. With 3+ tasks the unwindowed column overflowed and pushed the Recent-log panel and footer
  off-screen. Dim `▴ N more above` / `▾ N more below` overflow cues replace the clipped tail.

- **Cascade-unblock for upstream-blocked dependents.** Unblocking a task now automatically re-arms
  the whole subtree the dependency gate parked as "blocked upstream". Previously each blocked dependent
  had to be hand-unblocked one at a time. Own-failure blocks (evaluator / verify / budget) are never
  auto-cleared — they need a real fix.

- **Block-reason surfacing in task cards.** Blocked task cards in the Execute view now show _why_ the
  task blocked (`blockedReason` from the entity — own failure vs `blocked upstream — …`) instead of a
  bare status badge.

### Fixed

- **`TaskRepository.saveAll` now holds the per-file lock.** Previously concurrent cascade-unblock
  writes could race each other and clobber `tasks.json`. The lock is acquired per file before each
  write so unblock + settle arriving on the same tick serialise correctly.

- **Setup/verify shell runner honours the chain `AbortSignal`.** A user cancel now terminates any
  in-flight `setupScript` or `verifyScript` child process immediately instead of waiting for it to
  exit on its own.

- **Ideate flow transitions the sprint to `planned`.** The sprint stayed `draft` after ideate,
  blocking the Implement flow trigger. The sprint now moves `draft → planned` after the plan phase
  completes, matching the two-phase planning path.

- **`createPr` provider switch routes through model-rebuild + PATH gate.** Changing the provider for
  create-pr now rebuilds the provider triple and re-checks the CLI binary on PATH — aligning with the
  preflight every other flow performs.

- **`TokenBudgetCard` keys token-usage by chain session id.** The budget card was always blank because
  it matched by an undefined key. Events are now correlated by the session id stamped at chain start.

- **Breadcrumb coalesces project + sprint labels on a single run-focused predicate.** Avoids a stale
  breadcrumb when the selection and the running flow's sprint diverge.

- **SelectPrompt no longer submits on Space.** Space was incorrectly triggering confirm on choice
  prompts; it now only scrolls or marks, matching the `Space → toggle / multi-select` contract.

- **Various UX copy fixes.** Cancel-scope overlay copy is now truthful; `IN PROGRESS` chip renders;
  `Loading…` text replaced by `<Spinner />`.

- **Manual abort now kills the AI child process.** The chain `AbortSignal` is threaded all the way
  into `implementSession()` and from there into the headless provider's SIGTERM→SIGKILL kill ladder,
  abort-aware exit classification, and cancellable rate-limit sleep. Previously the signal was silently
  dropped at the leaf boundary, letting the spawned `claude` / `codex` child run to natural completion
  after a cancel — which stranded the repo lock (heartbeat kept it fresh) and left the
  progress spinner / `[RUNNING]` badge stuck until the child finished on its own. The fix is applied
  uniformly to all headless AI leaves: `implement` generator + evaluator, `review`, `create-pr`,
  `readiness`, `detect-scripts`, and `detect-skills`.

- **Dependent tasks no longer run blindly when their prerequisite is blocked.** A new `dependency-gate`
  leaf at the head of every per-task subchain checks whether all `dependsOn` tasks are `done`; if any
  prerequisite is not done (blocked or still unsettled), the dependent is transitioned to
  `blocked upstream — …` and the rest of the subchain is skipped — no AI spawn wasted. The block is
  transitive by construction (A blocks → B → C). Previously the wave scheduler ran dependents
  regardless of prerequisite outcome, producing a cascade of doomed spawns that self-blocked and looked
  like independent failures.

- **Sprint no longer flips to `review` mid-run.** The `active → review` transition now requires every
  task to be settled (`done` or `blocked`) AND at least one settled `done`. The prior predicate
  (`some(done)`) flipped to review the instant the first task finished, silently shipping a partial
  sprint with remaining tasks still `todo` / `in_progress`. An all-blocked run stays `active` — the
  operator can fix the blocker and re-run implement without first backing the sprint out of review.

- **Codex resume falls back to a cold spawn when the rollout is gone.** After a crash or abort the
  Codex rollout (thread) can vanish; `codex exec resume <id>` then exits with
  `thread/resume failed: no rollout found (code -32600)` and no `signals.json`, blocking the task.
  The codex adapter now detects that exact error and retries once with a full cold spawn (dropping
  `--resume`) before surfacing the failure. The fallback fires at most once per `generate()` call and
  emits a warn-level log entry.

- **`verifyTimeout` is now honoured.** `Repository.verifyTimeout` was threaded as far as the entity
  but dropped between the launcher and `RepoExecConfig`, so a configured verify timeout had zero effect
  and a hung verify burned the full 5-minute default on both the pre-task and post-task calls. The
  value is now copied into `RepoExecConfig` and forwarded to both verify leaves as `timeoutMs`.

- **Resume no longer dead-ends a dependent scheduled ahead of its prerequisite.** The implement launch
  queue now uses a dependency-respecting priority order: a resumed (`in_progress`) task leads only among
  the tasks runnable at each step, never ahead of a `todo` / `in_progress` task it depends on. The prior
  flat in-progress-first sort could place a dependent before its prerequisite in the serial queue, so the
  new `dependency-gate` blocked the dependent `blocked upstream` before its prerequisite ran — stranding
  it for the launch and shipping the sprint to `review` missing work.

- **A task that crashes on its final attempt now lands `blocked` durably.** On resume, settling the
  leftover `running` attempt can push the task over its attempt budget; the `blocked` transition was
  computed but not persisted, so every relaunch re-hit the same error and the task never surfaced as
  blocked (a stuck loop). The blocked state is now written before the error is raised, so the launch
  queue filters it out and the operator can `unblock` it.

### Changed

- **Refine writes back as an issue comment, not a description overwrite.** The refine reviewer's
  write-back options changed: the old "approve & update" (overwrote the issue description) and
  "approve & create" (opened a new issue from `defaultIssueOrigin`) are replaced by a single
  **"Post as comment"** choice that appends the refined requirements as a NEW comment on the ticket's
  linked issue, leaving the human-authored description untouched. When the reviewer edits the AI's
  proposal, the comment carries the edited text (matching what is persisted locally). Non-interactive
  runs opt in via `settings.scm.postRefinementComment` (default `false`). The `IssuePusher` port is now
  comment-only (`comment(url, { body })`, backed by `gh issue comment` / `glab issue comment`); the
  `update` / `create` methods are gone. `Project.defaultIssueOrigin` survives as a persisted field but
  refine no longer consults it, and settings / project files written before this change parse unchanged.

- **A plateau never blocks the task anymore.** `harness.escalateOnPlateau` now defaults to `true`
  (was `false`). When the gen-eval loop plateaus, the harness grants one more attempt (model
  escalation and/or the change-of-approach directive); after that single retry — or when no attempt
  budget remains, or the generator is already at the top of the ladder — the work is preserved
  (done-with-warning), matching the prior opt-out behaviour. The previous "plateau at the top of the
  ladder / after escalation → blocked" paths that discarded the work are gone. Set
  `harness.escalateOnPlateau=false` to keep the legacy done-with-warning-on-first-plateau behaviour.

## [0.9.0] - 2026-06-01

### Added

- **Opt-in parallel task execution via `settings.concurrency.maxParallelTasks` (1–5).** Default `1`
  keeps the existing serial behaviour byte-for-byte. When set to `> 1`, the `runWaves` orchestrator
  (above the chain primitives, not a new primitive) runs each dependency wave's tasks concurrently up
  to the configured cap; waves remain strictly sequential. Each task runs in its own isolated git
  worktree (`<sprintDir>/worktrees/wt-<taskId>`) with a fresh `setupScript` run; commits are folded
  onto the single shared sprint branch (one PR per sprint, same as serial mode). A fold conflict when
  two same-wave tasks edit the same file transitions the second task to `blocked`; relaunching
  re-forks from the advanced branch tip and usually succeeds without conflict.

- **Task-graph validation wired at parse + launch.** `scheduleIntoWaves`
  (Kahn's-by-level over `Task.dependsOn`, sorted by `Task.order` ASC within each level) is now the
  single topological scheduler — called at parse time in `parse-task-list.ts` (removing the
  private Kahn pass) and at implement-launch time in `launch/implement.ts`. A cycle or
  dangling-dependency reference fails fast before any task runs. Launch order is now
  dependency-resolved then `in_progress`-first within the resumable set.

- **Up-to-`maxAttempts` per launch via outer `loop`.** `per-task-subchain.ts`
  wraps the full per-attempt segment in a `loop('task-attempts-<id>', …, { maxIterations:
maxAttempts, shouldStop })` so a single launch runs up to `maxAttempts` rounds per task.
  Escalation fires within the same loop and continues without a relaunch. `maxAttempts === 1`
  is byte-for-byte the prior one-attempt-per-launch behaviour.

- **Skill suggestions acted on.** The `readiness` flow now acts on
  `SkillSuggestionsSignal` via `offerSkillSuggestionsLeaf` (inserted after `write`, before
  `install-readiness-skills`). Bundled skills get an install confirm; unknown skills get a
  scaffold-stub confirm. Human gate mandatory — no auto-install. Accepted suggestions persist on
  `Repository.suggestedSkills`. New `SkillSource.getByName` on the bundled skill source.

- **Procedural memory — learning ledger.** Per-attempt `<learning>` signals are
  appended best-effort (before `progress-journal`) to a project-scoped NDJSON ledger at
  `<dataRoot>/memory/<projectId>/learnings.ndjson`. New `memoryRoot` storage path under
  `dataRoot`. At sprint close (both `close-sprint` and `review` auto-done paths) a human-gated
  distill step (opt-in, defaulting No) promotes curated learnings into each provider's native
  context file via the per-distinct-provider fan-out — one file per provider, no symlinks, no
  retrieval engine (full-file read-back). The distill sub-chain runs while the sprint is still
  `review` so an abort leaves it re-runnable and the ledger un-stamped. New AI prompt flow:
  `distill-learnings`; shared module: `flows/_shared/memory/`; pure classifier:
  `deriveTaskKind` in `business/task/`.

### Fixed

- **Cross-process repo lock no longer goes stale while its holder is alive.** The advisory lock
  (`file-locker.ts`) is now backed by `proper-lockfile` — a directory lock (atomic `mkdir`,
  NFS-safe) kept fresh by a background heartbeat. Previously staleness was judged on age since
  acquisition (30s default) with no heartbeat, so a long-running implement run — which holds the
  lock for its whole duration — became takeover-eligible while still alive, letting a second
  `ralphctl` process race the same sprint branch and break the single-PR guarantee. A live holder
  is now never falsely stolen no matter how long the run lasts; a crashed holder is reclaimed once
  its mtime passes `staleAfterMs` (which now bounds crash-reclaim latency only). The `FileLocker`
  port contract is unchanged. Chosen over OS `flock` because ralphctl is cross-platform (no native
  addon) and may run on NFS.

- **A repo lock lost mid-run now aborts the in-flight run.** `withLock` hands its callback an
  `AbortSignal` that fires when the held lock is compromised (heartbeat could not refresh / a
  takeover occurred); the serial and parallel implement paths merge it with the host abort signal
  (`combineAbortSignals`), so a compromised lock tears the chain down as an `AbortError` instead of
  continuing to mutate a branch another process may now own.

- **The `review` flow now holds the repo lock.** Review commits to the sprint branch and runs
  verify, but previously ran with no cross-process lock. Its chain is now wrapped in `withRepoLock`
  keyed on the sprint directory — the same key the implement flow uses — so an implement run and a
  review run of one sprint mutually exclude. `withRepoLock` is now a ctx-generic helper shared by
  both flows (`flows/_shared/`).

## [0.8.6] - 2026-05-29

### Fixed

- **Process spawning works on Windows across every flow.** All external-CLI spawns
  (`claude` / `codex` / `gh` / `glab` / `git`, headless and interactive) now route through a
  single `cross-spawn`-backed primitive (`integration/io/cross-platform-spawn.ts`). This
  resolves the npm/winget `.cmd` shims that a bare `child_process.spawn` cannot launch on
  Node 24 Windows, and escapes arguments correctly without a shell — so paths containing
  spaces (`C:\Users\First Last\repo`) and prompts containing `& | % "` no longer break the
  spawn. Replaces the earlier interactive-only `shell: true` workaround, which mis-quoted such
  arguments. The `doctor` probes (`run-command`) and the setup/verify-script runner are covered
  by the same fix. Fixes the immediate `refine` crash (`session exited with code 1`) and the
  previously-unreachable `implement` / `create-pr` failures on Windows.
- **Copilot provider probes the correct binary.** `detect-cli` now maps `github-copilot` to the
  standalone GitHub Copilot CLI (`copilot`) — the binary the provider adapter actually spawns —
  instead of `gh` (the separate SCM dependency). The launch fail-fast, fresh-install detection,
  apply-preset warnings, and install guidance (`npm install -g @github/copilot` / `brew install
copilot-cli` / `winget install GitHub.Copilot`) now reference the standalone CLI rather than the
  deprecated `gh-copilot` extension, so a Copilot user with `gh` but not `copilot` is no longer
  passed by the pre-flight check and then failed at spawn. The duplicated `PROVIDER_BINARY` map in
  the `doctor` flow is unified onto the single source of truth in `detect-cli`.

## [0.8.5] - 2026-05-29

### Fixed

- **CLI shim resolution on Windows.** `detect-cli` now resolves `.cmd` and `.ps1` wrapper shims
  so AI flows (`claude`, `gh`, `codex`) launch correctly on Windows (#174).

## [0.8.4] - 2026-05-28

### Added

- **Per-line debug events from the headless AI adapters.** Claude / Codex / Copilot headless
  adapters each publish one `debug`-level log event per recognised stream line — surfacing tool
  calls and intermediate assistant text during a long-running implement turn when
  `RALPHCTL_LOG_LEVEL=debug`. Nothing appears at the default log level; message text is capped at
  120 chars (#153).
- **Per-provider conventions in the readiness flow.** Readiness now selects one of three
  conventions partials by provider — `CLAUDE.md` / `.github/copilot-instructions.md` / `AGENTS.md` —
  and embeds it before the output contract, so the AI matches each target file's tone and structure
  instead of writing every native context file like a `CLAUDE.md` (#170, closes #159).
- **TUI resolves an initial selection at launch.** Defaults to the first project when nothing is
  persisted, validates a persisted sprint against its project (seeding the most-recent sprint when
  the stored one is invalid), and only persists selection changes made after mount — fresh installs
  land on a usable project/sprint instead of an empty selection (#172).

### Fixed

- **`useTaskRoundTracker` memory is now bounded.** The hook caps retention at
  `TASK_ROUND_CAP = 500` via the same delete-then-set-then-evict LRU reducer used by the
  token-usage hook, bringing it in line with the other bounded TUI bus-subscriber hooks so a
  long-running sprint can no longer grow the map without limit (#158).
- **Sprints list now sorts newest-first.** `SprintsView` reverses the ascending-UUIDv7 repository
  order for both the project-scoped and all-sprints branches, matching the home view and the
  cross-project picker (#172).

### Changed

- **Claude catalog moves to Opus 4.8.** `claude-opus-4-7` is replaced by `claude-opus-4-8` as the
  Claude top-tier model — catalog, context-window table, defaults, presets (`mixed` / `claude-only`),
  and the escalation ladder (`claude-sonnet-4-6` → `claude-opus-4-8`) all point at 4.8.
  Existing settings files pinning `claude-opus-4-7` on a `claude-code` row are silently migrated to
  `claude-opus-4-8` at load time (no `schemaVersion` bump; rewritten on next save) — no manual
  action needed.
- **Cross-provider audit and rewrite of every prompt template.** Templates now open with a `<role>`
  block instead of Markdown H1s, use provider-agnostic vocabulary (no `Bash` / `Edit` / `WebFetch` /
  `AskUserQuestion` tool-name leaks), and follow a `<role> → <goal> → <success_criteria> → <inputs>
→ <constraints> → <output_contract>` skeleton. The `evaluate` template gains a pinned dimensional
  rubric plus calibration examples; refine signal-field names, implement `expectedSignals`, and
  review follow-up grading were realigned with the signal contract, with parity tests locking the
  vocabulary. Bundled templates ship the rewrites to downstream consumers (#157).
- **Prompt contract section no longer leaks Claude tool names.** `renderContractSection` drops the
  Claude-specific `Write` tool name and the incorrect cwd claim (wrong for refine / plan / ideate /
  readiness / create-pr), replaced with provider-agnostic absolute-path guidance (#170, closes #160).
- **Flat field cursor in the project-detail view.** The "Edit which field?" modal is replaced with a
  flat ↑/↓-navigable field list (project `displayName`, then each repo's `name` / `setupScript` /
  `verifyScript`); `e` and Enter open the focused field's editor directly, per-repo actions derive
  their target repo from the focused row, and row-level highlighting matches the settings view
  (#161).

## [0.8.3] - 2026-05-28

### Added

- **Planner task order is now topologically sorted at parse time.** `parseTaskList`
  reorders emitted tasks via Kahn's algorithm using each task's `blockedBy` edges,
  and rejects the list if a dependency cycle is detected at parse — surfacing the
  offending cycle ids instead of trusting the planner's emission order silently.
  Implement still launches tasks in `Task.order` (planner-assigned `i + 1`), so the
  net effect is that out-of-order planner output gets straightened before it's
  persisted (#167).
- **`ai.createPr` settings row.** The optional `create-pr --ai` step now has its
  own `{ provider, model, effort? }` settings row instead of borrowing `ai.refine`.
  Settings files written by ralphctl ≤ 0.8.2 are silently promoted on load — the
  missing row is seeded from `ai.refine` and the canonical shape lands on the next
  save. No `schemaVersion` bump and no user-facing notice (#167).

### Fixed

- **`AbortError` now propagates cleanly through every chain primitive.** Locked in
  by tests against `leaf` / `sequential` / `loop` / `guard` so user-initiated
  cancellation (Ctrl+C, the TUI abort hotkey) is never swallowed by a guard or
  fallback wrapper (#167).

### Changed

- **Hardened JSON parsing and atomic-write call sites** across persistence
  adapters — typed schema declarations replace `as unknown as` casts in repository
  serializers, and a single helper centralizes the signal-array Zod brand cast so
  the contract surface stays type-safe at the boundary (#167).
- **Architecture clean-up: god-files split, AI-provider ports moved to `_engine/`.**
  `task` entity, `execute-view`, `sprint-detail-view`, `settings-view`,
  `tasks-panel`, `pick-sprint`, `home`, and `add-ticket` views were each split
  into focused sibling modules; `AiSession.prompt` was tightened and remaining
  `sessionId` TODOs resolved; provider port-shaped interfaces consolidated under
  `src/integration/ai/providers/_engine/` per the sibling-isolation rule. No
  user-visible behaviour change — included for downstream contributors who pin
  internal modules (#167).

## [0.8.2] - 2026-05-26

### Added

- **Per-spawn AI attribution sidecar.** Every AI spawn (refine, plan, implement
  generator + evaluator, readiness, ideate) now writes `meta.json` beside
  `signals.json` capturing `provider` / `model` / `effort` / `timestamp` so
  historical attribution survives later `settings.json` mutation and
  signals-missing crashes. Implement additionally stamps per-round
  `rounds/<N>/<role>/meta.json` with `attempt` / `round` for full
  generator-vs-evaluator provenance. Forward-only — pre-existing sprint dirs
  are not back-filled.
- **Per-launch AI customize picker.** Every AI-driven flow (refine / plan /
  implement / readiness / ideate) now offers a per-launch provider / model /
  effort override, so you can target a different backend for a single run
  without changing saved settings (#151).
- **Per-card expand/collapse in sprint detail.** Ticket and task cards expand
  and collapse individually, keyed by a stable id so the state survives
  re-renders (#149).
- **Scrollable description in the add-ticket Review step** — long ticket bodies
  scroll inside the review pane instead of overflowing the terminal (#150).

### Changed

- **Implement skips pre-task-verify when the carried baseline is green.**
  Post-verify outcome (`cwd` + `success`) is carried on
  `ctx.priorPostVerifyOutcome`; pre-task-verify short-circuits when it matches
  the current `cwd` and `git status` is clean. Cuts `verifyScript` runs from
  2N to N+1 on happy-path sprints (~50% wallclock on 4+ tasks). Dirty trees
  or git probe errors fall through to the real verify path unchanged.
- **Section-tabbed Settings view.** Settings is reorganised into a tabbed
  section strip (`←/→` to switch, `↑/↓` to navigate) with a catalog-only model
  field per flow, keeping each section's cursor path short. Settings labels now
  render in full (no more truncation) and the per-section cards size to their
  widest label (#151).

### Fixed

- **Implement: gen-eval `AiSession` now sets `outputDir`** so codex's
  `workspace-write` sandbox accepts the per-round `signals.json` Write call.
  Without this, the evaluator failed with `signals-missing` on every round.
- **A non-Claude generator/evaluator turn failure no longer aborts the whole
  implement run.** A missing / malformed / schema-invalid `signals.json` now
  blocks just that task (surfaced and re-runnable on the next run) instead of
  tearing down the entire run — most visible with non-Claude evaluators, which
  trip the strict contract more often. `AbortError` / `RateLimitError` still
  propagate. The evaluator's recoverable path routes to a self-block, so an
  ungraded change is never silently marked done (#165).
- **codex session-id capture** — codex-cli 0.130.0 reports the id as
  `thread_id` on its `thread.started` record, not `session_id`; the adapter now
  reads it, restoring cross-round `--resume` continuity and token-usage
  telemetry for codex (#165).
- **Refine no longer loses a refinement to one malformed signal.** A single
  malformed auxiliary signal (e.g. a `decision` emitted with the wrong field)
  used to fail the whole contract and silently discard the refined ticket.
  Refine now drops only the bad auxiliary signal, keeps the valid
  `refined-ticket`, and surfaces an actionable message when the AI session
  exits before writing `signals.json` (#165).
- **Execute view scroll** — `↑/↓` now scrolls the live implement view again;
  the scroll region was reading a stale content height and never engaged on
  dynamically growing content (#165).
- **Plugged a React Hook desync in the execute view** and wired the
  `react-hooks` lint rule to catch the class.

## [0.8.1] - 2026-05-25

### Added

- **Implement gen/eval split.** `settings.ai.implement` is now a nested
  `{ generator, evaluator }` pair — each role carries its own
  `{ provider, model, effort? }` row so the produce-side and the score-side can
  run on different providers / models / effort levels. Default: generator
  `claude-code` / `claude-opus-4-7`, evaluator `openai-codex` / `gpt-5.5`.
  Legacy flat `ai.implement` rows from ≤ 0.8.0 are silently promoted on read
  (no schema bump, no user notice); the next `save()` rewrites in the canonical
  nested shape.
- **Plateau-driven generator-model escalation.** Two new opt-in
  `settings.harness` knobs let the gen-eval loop retry a plateaued task on a
  stronger generator model instead of immediately blocking:
  `escalateOnPlateau` (default `false`) and `escalationMap` (user overrides
  merged over the built-in `DEFAULT_ESCALATION_MAP` covering the common
  in-provider rungs). Escalation is generator-only, fires at most once per
  task, and stamps `Task.escalatedFromModel` / `escalatedToModel` on first use.
- **Broken-baseline operator gate.** When the pre-task verify reveals a
  broken baseline, implement now prompts the operator before launching the AI
  on the task — so a known-bad baseline can be acknowledged, deferred, or
  fixed manually instead of silently being attributed away.
- **Provider availability gating across all four surfaces.** Settings TUI
  picker, settings TUI submission, CLI `settings set ai.<flow>.provider`, and
  launch preflight now uniformly refuse providers whose CLI is missing on
  PATH. The picker labels missing providers as `(not installed)` and surfaces
  the install command in the footer; CLI / flow rejections embed the exact
  dotted-path key and the install command in the error. `PROVIDER_INSTALL_HINT`
  - `renderProviderInstallGuidance` in `detect-cli` are the single source for
    install copy.

### Fixed

- **TUI scroll-bleed in prompts**, plus the inline sprint-detail toggle and
  the active-task collapse toggle no longer redraw outside their region.
- **Providers — `signals.json` recovery on watchdog SIGTERM / code 143.**
  A wedged headless AI child that the idle-stdout watchdog kills now has its
  partial `signals.json` surfaced to the harness instead of being dropped on
  the floor.
- **Runtime — plugged three `runner.subscribe()` leaks** that accumulated
  long-lived listeners across multi-flow TUI navigation.
- **Setup/verify logs no longer contain ANSI colour codes** — the harness
  sets `NO_COLOR=1` on the shell-script-runner spawn env and the
  detect-scripts prompt suggests JVM-specific flags
  (`mvn -B`, `gradle --console=plain`, `sbt -no-colors`) which don't respect
  `NO_COLOR`.

## [0.8.0] - 2026-05-24

### Notes

The 0.7.x line shipped a lot of structural change in a short window — an
on-disk rewrite, a settings-schema refactor, a domain rename, and a
signal-pipeline migration, across four releases in six days. That was a lot to
keep up with, and we're sorry for the churn. Thank you for sticking with
ralphctl through it.

**Upgrading:** install the latest version, re-run `ralphctl settings
apply-preset <name>` (or reconfigure manually), re-register your projects if
needed, and go. We don't try to support multiple versions in parallel —
latest is what's supported. If your old `~/.ralphctl/` data doesn't load
cleanly, back it up (`mv ~/.ralphctl ~/.ralphctl.bak`) and start fresh; the
backup keeps your ticket bodies and plan output around for reference.
Contributions and bug reports very welcome — see
[CONTRIBUTING.md](./CONTRIBUTING.md).

### Breaking

- (none in this section — see _Changed_ for field renames and schema reshapes that load older
  files via best-effort migration on read.)

### Added

- **Per-flow AI settings + four-preset bootstrap (`mixed`, `claude-only`, `copilot-only`, `codex-only`).**
  Apply via `ralphctl settings apply-preset <name>` from the CLI or the TUI settings view. A preset stamps
  the entire `ai` section in one shot; subsequent per-key edits via
  `ralphctl settings set ai.<flow>.<field> <value>` stick.

- **Fail-fast PATH probe on every AI-spawning flow.** The launcher probes for the configured CLI
  (`claude` / `gh` / `codex`) at launch and exits with a clear error naming the binary, the flow, and
  the offending `settings.ai.<flow>.provider` key when the binary is absent. First-run auto-seeds a preset
  based on what's installed.

- **Readiness fan-out across every referenced provider.** One native context file per provider
  (claude-code → `CLAUDE.md`, github-copilot → `.github/copilot-instructions.md`, openai-codex →
  `AGENTS.md`). Single-provider configurations produce exactly one file; mixed configurations produce one
  per distinct provider.

- **`ralphctl snapshot [--sprint <id>]` CLI command.** Writes a single-frame text digest of the active
  sprint's current state to stdout (no Ink mount) — header, status, tasks table, active-task block,
  recent-signals tail. Resolves sprint from `--sprint`, then from the pinned selection; exits 1 with a hint
  when neither is set.

- **`ralphctl sprint regenerate-progress <id>` CLI subcommand.** Rebuilds `progress.md` from disk state
  (`chain.log` + `decisions.log` + `sprint.json` / `tasks.json` / `execution.json`) without running
  implement. Operator escape hatch when `progress.md` is corrupt (e.g. a runaway `<decision>` tag before
  the parser-level defence landed) or entities were edited by hand.

- **Three-column Implement layout with responsive breakpoints.** At ≥180 cols the execute view splits into a
  fixed-width rail (24 cols), a flex Tasks stream, and a fixed context column (28 cols). At 140–179 cols the
  context column drops; below 140 cols the existing single-column stack applies, capped at 4 Flow Steps rows
  below 100 cols. Signal bodies now ellide at actual rendered width instead of hard-coded 60/80-char clips.

- **Tiered StatusBanner replaces single-purpose `RateLimitBanner`.** A `BannerShowEvent` / `BannerClearEvent`
  pair on the AppEvent bus lets any subsystem surface state through one generic strip. Banners stack ordered
  error → warn → info; surplus past 3 collapses to `+N more`; `d` dismisses the topmost. Emitters: rate-limit
  backoff (info), idle-stdout watchdog (warn), setup-script failure (error), red-baseline pre-task check (warn),
  lock-acquisition exhaustion (warn).

- **Banner full ↔ compact toggle on `b`.** A global `b` hotkey flips the banner between full and compact for
  the session. Implement view defaults to compact so long runs preserve vertical real estate.

- **Sprint-level `decisions.log` + prompt-driven decision capture.** A new `_partials/decisions.md` prompt
  section instructs the AI to emit `<decision>` tags for non-obvious architectural choices. A
  `decisions-log-sink` appends one line per decision to `<sprintDir>/decisions.log` (atomic serial drain);
  `projectSprintState` merges decisions-log entries into the `## Decisions` section of `progress.md`.

- **Per-task `#### Changes` / `#### Learnings` / `#### Notes` sub-sections in `progress.md`.** The
  `state-projection.ts` miner reads `harness-signal` entries from `chain.log`, groups them by `taskId`,
  and exposes them as `TaskProjection.{changes, learnings, notes}`. `render-progress-markdown.ts`
  renders these under each `### Task N — <name>` section.

- **`HarnessSignalEvent` AppEvent variant.** A new `harness-signal` event on the `AppEvent` union carries
  `signalKind` (`'change' | 'learning' | 'note'`), optional `taskId`, and `text`. Published by the signal
  adapter whenever the AI emits a `<change>`, `<learning>`, or `<note>` tag during an in-flight task, so
  `<sprintDir>/chain.log` retains a machine-readable record of the per-task narrative that `progress.md`
  can reconstruct on every snapshot regenerate.

- **Machine-readable JSON block at the bottom of `progress.md`.** A `<!-- machine:begin -->` / `<!-- machine:end -->`
  fenced JSON payload (`sprintId`, `status`, task array with `id`, `name`, `status`, `attempts`,
  `blockReason?`, `lastVerdict?`, `commitSha?`) closes every generated `progress.md` for tooling that
  needs to parse sprint state without loading the full entity layer.

- **`progress.md` snapshot renderer replaces streaming sink.** `renderProgressMarkdown` turns the SprintState
  projection into a Markdown bootstrap document targeting a fresh AI session — sections for status, branch/PR,
  tickets, tasks, blockers, stale tasks, dependency cycles, decisions, and recent runs. Empty sections are
  omitted. Snapshot regenerates at three trigger points: sprint start, post-settle, post-review transition.
  Legacy streaming `progress-file-sink` and `flush-progress-sink` leaf removed.

- **SprintState projection as single TUI/progress.md surface.** A pure `projectSprintState` function projects
  Sprint + SprintExecution + Task[] + chain.log entries into a normalised view model used by both the progress
  renderer and TUI panels. Encodes effective-status synthesis (active-but-all-blocked → `'blocked'`), stale-task
  detection (24 h threshold), dependency-cycle detection with orphan synthesis, run-boundary grouping, and median
  attempt-duration for ETA.

- **Global `g` overlay reads `progress.md` from disk.** Pressing `g` (when a sprint is loaded) opens a
  read-only, scrollable Ink overlay mirroring `<sprintDir>/progress.md`. Esc or `g` again dismisses. The file
  is read fresh on each open so it always reflects the last snapshot.

- **Per-round `outcome.md` digest.** After every settle-attempt leaf the chain writes
  `<sprintDir>/implement/<task-id>/rounds/<N>/outcome.md` — verdict, evaluator dimensions, critique (when not
  passed), session IDs, commit SHA, duration, and a one-sentence synthesis paragraph. Crash mid-spawn still
  leaves the file from the triggering round. Best-effort write; failures are logged and swallowed.

- **Per-round generator + evaluator prompts persisted to disk.** `writeRoundPrompt` writes
  `<workspaceRoot>/rounds/<N>/<role>/prompt.md` atomically before each AI spawn, so a crash mid-spawn still
  leaves the prompt that triggered it on disk.

- **Pre/post check-script audit with attribution.** `CheckRun` / `Attribution` types on `Attempt` record
  baseline (pre) and verification (post) check outcomes per round, surviving resume. `preTaskCheckLeaf` captures
  baseline state before the generator; a red baseline stamps `baselineBroken: true` and warns but never blocks.
  `postTaskCheckLeaf` computes attribution from pre+post outcomes and blocks the task on `regressed` (pre-green,
  post-red). `baseline-broken` preserves the AI's verdict.

- **Baseline-health card + chip in context column.** `BaselineHealthCard` surfaces Setup / Check (pre) / Check
  (post) rows plus an attribution count summary (clean / regressed / fixed-baseline / baseline-broken). A
  companion `BaselineHealthChip` shows a single-line status above the active-task header; tier synthesis: red on
  regressions or failed setup, amber on broken-baseline attempts or stale checks, green otherwise.

- **Deterministic setup-script audit with spawn-error attribution.** `SetupRun` now carries `command`,
  `exitCode`, `durationMs`, stdout/stderr tails (capped at 4 KB), and `outcome` (`success | failed |
spawn-error | skipped`). The runner appends every attempt without upsert. Spawn-time errors (ENOENT, permission
  denied) record `exitCode: -1` so operators can distinguish "ran and failed" from "could not run." Legacy
  two-field rows migrate in-place on read.

- **`task-round-started` event + `useTaskRoundTracker` hook.** The generator leaf emits `TaskRoundStartedEvent`
  before the AI call so TUI subscribers see the round boundary immediately. A new monotonic hook reads it;
  the execute-view drops the trace-counting ref hack and survives chain.trace ring eviction without counting
  leaves.

- **Resume-from-aborted context on Attempt.** `AbortCause` discriminated union
  (`user-cancel | sigterm | watchdog-killed | rate-limit-exhausted | process-crash | unknown`) +
  `RecoveryContext { fromAttemptN, cause, abortedAt }` are stamped on the `RunningAttempt`. The TUI surfaces
  `↳ attempt N · resumed from aborted M at HH:MM (CAUSE)` in the active-task header before the first leaf runs.

- **`chain.log` run boundaries.** Each chain run is bracketed by human-readable delimiter lines
  (`=== chain-run <chainId> <flow> started <iso> ===` / `=== chain-run … <outcome> … ===`).
  NDJSON consumers skip lines not starting with `{`; legacy boundary-less logs still parse.

- **`sessionId` file persisted next to `signals.json` per spawn.** All three providers (Claude / Copilot /
  Codex) write `<signals-dir>/sessionId` atomically after a clean-termination spawn, closing the gap between
  the documented file-based AI provider contract and reality.

- **Token / attention-budget card.** A new `TokenBudgetCard` subscribes to `TokenUsageEvent` and renders
  input/output tokens, cache-hit (when reported), and a tiered (green/amber/red) context-window progress bar.
  Providers emit one `TokenUsageEvent` per clean-exit spawn; Claude reports all four counter types; Copilot /
  Codex emit what their CLI surfaces.

- **ETA estimate from median round duration in attempt header.** `TasksPanel` derives
  `medianRoundDurationMs × (max − currentRound)` for the active task and renders `· ~Xm Ys remaining` when a
  median is known, `· no ETA yet` on the first round of the first task.

- **Done-criteria surface + per-criterion verdict mapping.** `TasksPanel` renders a collapsed 3-line criteria
  summary per non-pending task; `e` toggles the active task's full bullet list. Per-criterion verdict mapping
  pairs criterion bullets with evaluator dimensions positionally when counts match; falls back to the 4-dim
  summary otherwise.

- **`y` hotkey copies active-task summary to clipboard.** `createCopyToClipboard` shells out to `pbcopy` /
  `wl-copy` / `xclip` / `clip.exe`. A 2-second banner confirms success or reports the error; the hotkey is
  best-effort and never throws into the TUI.

- **Collapsed-by-default task cards with `j`/`k` expansion.** Non-active task cards collapse to a single-line
  summary (`<icon> <name> · <status> · <attempts>× · <sha?>`). The active task auto-expands. `j`/`k`/arrows
  navigate; Enter/Space expand a focused card; Esc collapses a manually-expanded card (active card exempt).
  The cursor sticks to its row when new signals arrive and the slice shifts.

- **Idle-state ticker showing last note signals.** When the active task's latest signal is older than 10 s, a
  muted ticker line surfaces the last 1–2 note/learning signal bodies. The ticker vanishes the moment any new
  signal lands.

- **Empty + first-run states for Tasks panel.** Zero-task render shows `Tasks panel empty · Run plan to
generate tasks`; on the first round before any signal fires, the active-task spinner shows a
  `waiting for first attempt…` hint.

- **Cancel hotkey opens scope picker.** Pressing `c` on a running Implement view opens `CancelScopeOverlay`
  instead of aborting immediately. Option `1` cancels just the current attempt; option `2` marks the active
  task `blocked` with reason `'user cancel'` and aborts the chain. The overlay shows wall-clock waste time
  and the count of remaining queued tasks.

- **Fixture-gated per-dimension evaluator-failure panel.** `EvaluatorFailurePanel` renders per-dimension
  verdicts, critique excerpts, and a "next round will receive this critique" annotation. Gated behind
  `settings.developer.showEvaluatorFailureUI` (default `false`); promoted once validated.

- **Plateau predicate refined with score-delta + commit-progress exemptions.** `computePlateauVerdict` adds
  three exemptions before declaring a plateau: score improvement (≥1 on a same-still-failed dimension),
  critique-prose shift (trigram Jaccard < 0.5), and proposed-commit-subject change (softened to a non-exiting
  warning). `settings.harness.plateauThreshold` (2–5, default 2) is configurable.

- **Signal legend replaced by inline kinds bar + help overlay entry.** The static 6-row `SignalLegend` is gone;
  a one-row `InlineKindsBar` labels only the signal kinds that have actually appeared in the run. A Signals
  reference section in the help overlay (`?`) auto-populates from the same colour-map. `NO_COLOR` glyph backups
  (`change → +`, `learning → ~`, `decision → ◇`, `verified → ★`, `blocked → △`, `commit → ■`, `note → •`)
  ensure signal-kind discrimination survives monochrome terminals.

- **Context-compacted signal type + TUI marker.** `ContextCompactedSignal` is a first-class lifecycle event
  for the provider's auto-compaction boundary, rendered as a dedented separator line in the signal stream using
  the muted colour token.

- **Terminal bell + OS notifications on attention events.** A new `NotificationDispatcher` port + OS-backed
  adapter fires for: setup-script failure, chain abort, rate-limit pause ≥ 60 s, and red-baseline warn logs.
  Darwin shells out to `osascript`; Linux probes `notify-send`; others bell-only. Controlled by a new
  `settings.ui.notifications.enabled` flag (default `true`).

- **Commit row body + `Closes` trailer expansion.** A `commit-message` signal row is now collapsible with
  Enter/Space, revealing the full commit message (subject, body paragraphs, harness-appended `Closes #…`
  trailer). A disclosure glyph (`▸` / `▾`) replaces one leading space; degenerate subject-only rows suppress
  the caret.

- **Cross-project sprint picker (`S`) and project picker (`P`).** Two new global hotkeys open modal
  overlay pickers that work from any view. The sprint picker's `t` key toggles scope between the current
  project and all projects. `setProjectAndSprint` on the `SelectionApi` updates project and sprint
  atomically — no partial state visible mid-transition.

- **Named responsive breakpoints + `useBreakpoint` hook.** `theme/tokens.ts` now exports a full web-style
  breakpoint vocabulary for terminal widths: `sm` (80), `md` (100), `lg` (140), `xl` (180), `xxl` (220).
  Pure helpers `breakpointFor`, `fluid`, and `responsive` let views resolve layout values without
  hardcoding column literals. `useBreakpoint()` hook re-derives on every `SIGWINCH` via the underlying
  terminal-size subscription, so any view that calls it reacts cleanly on resize.

- **Fluid Execute-view rail width at `xl`+.** `resolveRailWidth(columns)` returns a fixed 24-col rail
  below `xl` (< 180) and a `fluid`-grown 28→40-col rail at `xl`+ (ratio 0.18 of terminal width). The
  compact-rail `COMPACT_RAIL_WIDTH = 6` continues to apply at `md` (100–139).

- **`Element.label` + `TraceEntry.label` — human-friendly display labels for chain elements.** Flow
  authors can pass `leaf(name, config, { label })` to attach a display label without changing the
  canonical element name used for dedupe and trace correlation. The TUI `StepTrace` component renders
  `label` when present and mid-truncates to fit the rail column budget, preventing path-jammed element
  names from appearing in the rail.

- **Copilot `session.cwd` forwarded to spawned child process.** Provider adapters now pass
  `AiSession.cwd` as the child process working directory so context-file autoload
  (`CLAUDE.md` / `.github/copilot-instructions.md` / `AGENTS.md`), agents, and `.mcp.json` resolve
  correctly from the repo root rather than ralphctl's own cwd.

### Changed

- **Domain rename: `checkScript` → `verifyScript` everywhere.** Aligns the field name with the user-facing
  verb the harness emits in prompts (`<verify-script>`). Touches `Repository.{checkScript,checkTimeout}` →
  `{verifyScript,verifyTimeout}`, the `CheckRun` / `CheckRunOutcome` / `CheckRunPhase` types →
  `VerifyRun` / `VerifyRunOutcome` / `VerifyRunPhase`, the `Attempt.checkRuns` field → `verifyRuns`, the
  `pre-task-check.ts` / `post-task-check.ts` leaves → `pre-task-verify.ts` / `post-task-verify.ts`, the
  `run-check-script.ts` use case → `run-verify-script.ts`, the prompt section `## Check Script` →
  `## Verify Script` (placeholder `{{CHECK_SCRIPT_SECTION}}` → `{{VERIFY_SCRIPT_SECTION}}`), and every TUI
  label / log message in that domain. The Zod schema accepts the legacy keys on read; reach for a fresh
  start (`mv ~/.ralphctl ~/.ralphctl.bak`) if anything looks off.

- **One signal pipeline (file-based contract) for every AI-spawning leaf.** The three legacy
  flows (`review/review-round`, `detect-scripts/propose`, `detect-skills/propose`) migrated to
  the Zod-validated `<leaf>.contract.ts` shape that `implement`, `refine`, `plan`, `ideate`,
  and `readiness` already used. The AI writes one `signals.json` envelope to `outputDir` via
  its Write tool; the harness validates post-spawn via `validateSignalsFile`, fans signals to
  the sink + event bus, and renders sidecars from the validated array. Replaces a long-standing
  brittleness vector when CLI vendors tweak JSON shape.

- **Permission model split into capabilities and topology.** `SessionPermissions` now has
  `canModifyRepoFiles` (renamed from `canEditFiles`) which gates `Edit` / `MultiEdit` /
  `NotebookEdit` only; the `Write` tool is **always** allowed because the file-based contract
  requires it for `signals.json`. Path scope is the primary defense and lives on `AiSession`
  (`cwd` + `additionalRoots` + `outputDir`). A new `providers/_engine/resolve-roots.ts`
  helper auto-mounts `outputDir` as a writable root in every provider, so leaves never need
  to thread it manually. Codex collapses to `-s workspace-write` for every profile because
  its `read-only` sandbox blocks every write including `signals.json` — topology now carries
  the safety envelope on Codex.

- **Removed `CI=true` auto-retry for pnpm no-TTY aborts on `setup-script`.** A successful retry could mask
  drift from the real baseline the post-task verify gate later runs without `CI=true` (Maven Surefire skips
  `@DisabledIfEnvironmentVariable("CI")` tests, Spring Boot env-gated tests skip, pnpm switches to
  non-interactive / frozen-lockfile semantics). The marker detection and the actionable project-side hint
  (pin pnpm < 11, resync in a terminal, or set `confirm-modules-purge=false`) are preserved.

- **Shell scripts use narrow pnpm flag.** Setup and check scripts no longer set `CI=true` when
  invoking pnpm — the narrower `--reporter=default` flag is used instead, avoiding accidental CI
  detection in downstream tooling.

### Fixed

- **Copilot implement no longer truncates at 5 turns.** Copilot's `--autopilot` mode defaults
  `--max-autopilot-continues` to 5; implement-flow generators routinely take more
  continuations than that (read repo → think → edit → run verify → edit again, …) before
  emitting `task-complete`. Once the cap fired Copilot halted mid-task and `signals.json`
  never landed, surfacing as `signals-missing`. The Copilot headless adapter now always
  passes `--max-autopilot-continues=200`. Refine + plan worked previously because they go
  through the interactive provider, not headless autopilot.

- **`<decision>` signal parser drops runaway matches.** The decision parser now rejects bodies that exceed
  500 chars, contain `\n## ` (a section-header boundary), or have 3 or more code fences — so a malformed
  or adversarially-long `<decision>` block cannot pollute `decisions.log` or `progress.md`.

- **Render-time decision-line clip.** `render-progress-markdown.ts` clips each decision line at 160 chars
  with a `+N chars` hint as a second line of defence should any pre-cap entry reach the renderer.

- **Commit-message signal deduplication.** The AI's parse-time signal (no `fullMessage`) is dropped from the
  bucketed output whenever the harness-resolved version (with `fullMessage`) exists for the same task, so the
  TUI never shows two commit rows for one commit.

- **Signal body truncation replaced with flex-driven ellision.** The hardcoded 60/80-char clip is replaced by
  `<Text wrap="truncate-end">` inside a `flexGrow={1}` box so Ink ellides at actual rendered width. Multi-line
  payloads are pre-collapsed to one line before ellision.

- **Preflight-task step IDs cleaned up via `Element.label`.** The implement flow now attaches a short
  human-readable `label` (e.g. `preflight · my-repo`) to per-repo preflight leaves whose element `name`
  embeds an absolute path. Path-jammed names no longer appear in the step rail.

- **Copilot body-file capture honoured.** The Copilot headless adapter now respects `session.bodyFile`
  for forensic diagnostic capture so the response body is written to the configured path rather than
  discarded.

- **Copilot unrecognised JSON events preserved + body-text parser broadened.** Unknown JSON event
  objects are forwarded to the log instead of dropped; the body-text parser now matches a wider range
  of Copilot CLI output shapes for more robust signal extraction.

### Internal

- **`src/integration/ai/signals/` (24 files) deleted.** Production code is fully off the
  legacy XML-tag parser pipeline after the three remaining flows migrated. Per-kind parsers
  - parser registry + `consumeSignals` / `readSignalsFile` / `withSignalsTempPath` /
    `sink.ts` are gone. The 15 per-kind parsers moved to `tests/helpers/legacy-signal-parsers/`
    (test infrastructure only; `fake-ai-provider.ts` still uses them). Dead-only tests
    (`consume-signals.test.ts`, `temp-signals-file.test.ts`, `read-signals-file.test.ts`)
    deleted. `HarnessSignalSink` moves to `src/business/observability/harness-signal-sink.ts`.
    ESLint fence on `src/integration/ai/signals/**` prevents accidental re-creation.

- **Coverage thresholds in `vitest.config.ts`.** v8 provider with regression floors set ~5%
  below the 2026-05-23 baseline (statements 80 · branches 70 · functions 90 · lines 85);
  CI catches real drops without flapping on natural drift.

- **Sequence + data-flow diagrams under `.claude/docs/diagrams/`.** State machines and
  nested-subgraph flowcharts replaced with one-Mermaid-block-per-file sequence diagrams that
  narrate "what happens, in order." New `04-ai-session-data-flow.md` documents the file-based
  contract end to end.

- **`decisions-log-sink` caps decision body at 500 chars.** Defence-in-depth — the parser already rejects
  bodies over 500 chars, but the sink now slices independently so a non-parser source cannot produce a
  runaway `decisions.log` entry.

- **`state-projection.collectDecisions` miner caps mined bodies at 500 chars.** Same cap applied when
  mining `harness-signal` / legacy `decision` entries from `chain.log`, so pre-cap log files cannot inject
  over-length text into `progress.md` via the miner path.

- **Setup-script runner migrated off deprecated `SETUP_TAIL_BYTES`.** Both `SetupRun` and `CheckRun` now
  import `SCRIPT_TAIL_BYTES` from the shared constant; the deprecated `SETUP_TAIL_BYTES` alias is kept for
  backward compat until removed.

- **`commit-task` leaf re-emits `CommitMessageSignal` with `fullMessage`** after `appendTrailerToMessage` so
  TUI and audit-log consumers see the exact text that landed in git history, not the AI's pre-trailer proposal.

## [0.7.3] - 2026-05-20

### Added

- **Heap watchdog with memory-pressure TUI banner.** A background watchdog samples Node's heap and emits
  pressure events; a new `MemoryPressureBanner` surfaces sustained pressure in the TUI so OOM crashes
  aren't a surprise.

### Fixed

- **TasksPanel render cap.** Long-running sprints with many subSteps / evaluations no longer balloon the
  render tree — the panel now caps the rendered slice, with a covering test to prevent regressions.

### Changed

- **Spinner re-renders isolated.** The 90 ms spinner timer now lives in the leaf `<Spinner />` only, so
  unrelated TUI subtrees stop re-rendering on every tick. A render-budget test locks in the new behavior.

## [0.7.2] - 2026-05-19

### Fixed

- **Execute view shows real flow steps** instead of a placeholder, with a vertical task legend so
  long task lists no longer clip in the TUI.
- **Codex headless `--resume` args** are now passed correctly, so resume of an in-flight Codex
  session no longer reinvokes the model with a fresh context.

### Changed

- **Codex readiness and diagnostics parity** with Claude / Copilot — same probe surface, same
  signal vocabulary, same failure breadcrumbs.
- **Readiness probe-FS helpers deduplicated** and the probes themselves slimmed down; no behavior
  change, just less surface area to drift.

## [0.7.1] - 2026-05-19

### Added

- **Interactive dirty-tree preflight.** When `implement` starts on a dirty working tree (e.g. after
  an interrupted prior run), the user picks Keep / Stash / Reset / Cancel instead of being
  hard-failed. Stash uses `git stash push -u` with a recoverable message that includes the
  sprintId + timestamp; Reset is `git reset --hard && git clean -fd`; Cancel surfaces as
  `AbortError`. Non-interactive callers (CI, headless harness) keep failing fast by passing
  `dirtyTreePolicy: 'cancel'`.
- **Task unblock recovery hatch.** Tasks that settled to `blocked` can now be unblocked from the
  TUI's Sprint Detail view and from the `ralphctl task` CLI — re-running `implement` then picks
  them up on the next attempt without manual JSON surgery.

### Fixed

- **Claude provider streams JSONL** instead of buffering until the session exits, so the
  idle-stdout watchdog no longer kills healthy sessions during long generator turns.
- **Codex interactive launches emit `--add-dir`** for `additionalRoots` and the prompt / output
  dirs, so the harness-controlled file contract (`signals.json`, `prompt.md`, `done-criteria.md`)
  is actually visible to the running model.
- **Plan flow roots its AI session** at `<sprintDir>/plan/<run-slug>/` instead of `repositories[0]`,
  and mounts **every** project repository as an equal `--add-dir` source. Multi-repo planning now
  treats every repo symmetrically — no cwd privilege for the first one, no biased auto-loading of
  one repo's `CLAUDE.md` / agents / `.mcp.json`.
- **Refine flow roots its AI session** at `<sprintDir>/refinement/<ticket-slug>/` instead of the
  repo. Refinement is implementation-agnostic, so it no longer auto-loads the repo's
  provider-native context file and no longer pollutes the repo with bundled skills.

## [0.7.0] - 2026-05-18

> **Structural rewrite.** Internal architecture, on-disk schema, data root, and several CLI commands
> all changed. **No automatic migration from 0.6.x** — see [README §Upgrading](./README.md#upgrading-from-06x-to-070).

### Breaking

- **On-disk schema is incompatible with 0.6.x.** 0.7.0 reuses `~/.ralphctl/` as the data directory
  (override with `RALPHCTL_HOME=<absolute-path>`), but **back up your 0.6.x data before launching**.
  Each sprint now spans three files — `sprint.json` (planning), `execution.json` (branch / PR / setup
  audit), `tasks.json` (the task list) — instead of the single 0.6.x `sprint.json`. The 0.6.x layout
  does not parse; the first read against legacy files surfaces a `ParseError`. Recommended:
  `mv ~/.ralphctl ~/.ralphctl.0.6-backup` before installing 0.7.0.
- **`settings.json` schema changed.** Per-flow model selection replaces the single global `model`
  setting; each chain (`refine`, `plan`, `implement`, `ideate`, `readiness`) picks its own. 0.6.x
  settings files are rejected on read — re-run `ralphctl settings` to reconfigure.
- **CLI surface intentionally smaller.** These commands were removed in favour of the TUI:
  `sprint feedback / edit`, `ticket approve / edit`, `project repo add / remove`, all
  `task add / edit / edit-status / remove`, and `sessions list / attach / detach / kill`. If you
  scripted any of these, switch to the interactive TUI or to the relevant flow command.

### Added

- **Per-run forensic artifacts for one-shot flows.** `detect-scripts`, `detect-skills`, and
  `readiness` now persist `<dataRoot>/runs/<flow>/<run-id>/{prompt.md,body.txt}` per AI call.
  Artifacts survive after the chain exits — user-managed lifecycle (`rm -rf` at will, no auto-GC,
  symmetric with `<sprintDir>/chain.log` for sprint flows). When the AI returns an empty proposal
  the confirm leaf splices the raw body inline ("AI response: …") so a permission ask or
  format slip is visible without leaving the TUI. `readiness` splices the same body into the
  `ParseError` hint when the tool-specific wire tag is missing. Only the Claude provider
  implements `bodyFile` today; Copilot / Codex no-op the field per the documented contract.
- **OpenAI Codex provider** alongside Claude Code and GitHub Copilot — pick via `ralphctl settings`.
- **Per-flow model selection.** Each chain (`refine`, `plan`, `implement`, `ideate`, `readiness`)
  carries its own model, configurable in `settings.json` or via the settings view.
- **Cross-project sprint lock** prevents two ralphctl sessions on the same machine from racing
  one sprint's on-disk state.
- **Idle-stdout watchdog** kills wedged headless provider children so a stuck Claude / Copilot /
  Codex process can't strand the harness.
- **Resume of aborted Implement runs.** A killed implement loop recovers in-progress tasks on
  the next launch instead of starting clean.
- **Persistent `<sprintDir>/chain.log`** — every chain run streams its trace to disk for post-hoc
  debugging.
- **File-based AI provider contract** — `signals.json` + `sessionId` files replace stdout parsing,
  closing a long-standing source of brittleness when CLI vendors tweak their JSON shape.
- **Exponential backoff on rate-limit retries** (`provider._engine/rate-limit-backoff`).
- **`gen:flow` scaffold generator** — `pnpm gen:flow <name>` produces the manifest + flow stub a
  new chain needs.
- **EventBus + chain-progress streaming.** Adapters publish structured events that the TUI
  subscribes to live (no more polling).
- **Legacy-layout safeguard at boot.** Detects v0.6.x leftovers at `~/.ralphctl/` (`cache/`,
  `logs/`, `backups/`, top-level `config.json`) and refuses to start, printing the exact backup
  command. No data is touched. Mirrors the v0.6.0 detector that caught the v0.5.x → v0.6.0
  upgrade footgun. Bypass for tests / power users: `RALPHCTL_SKIP_LEGACY_CHECK=1`.

### Changed

- **Internal architecture rewritten** to a function-first composition (no class instances for use
  cases). `Result<T, E>` end-to-end — every `process.exit(1)` is a pattern-matched typed error.
  ESLint enforces the new layer rules (`domain → nothing`, `business → domain`,
  `integration → domain + business`, `application → everything`) plus sibling-isolation rules
  inside `integration/ai/` so flows speak port-level vocabulary only.
- **Prompt corpus tightened by ~36%** with no semantic loss on the rubric, anti-stamp guard, or
  parameter validation — `evaluate` template went from 276 → 150 lines via XML-block → markdown
  conversion. Each template now ships with a branded `Prompt` type and per-template parameter
  schema, so prompt regressions surface at type-check time.
- **TUI rewritten** as a responsive dashboard with a kanban-style Sprint Detail view, a
  pipeline-map Home view, and a multi-chain session switcher (`SessionsView`). Banner is
  persistent across views, help overlay (`?`) is generated from the central `keyboard-map.ts`.

### Removed

- The class-based use-case layer, the kernel module (chain primitives now live in
  `application/chain/`), and the `PersistencePort` monolith — replaced by per-aggregate repositories
  (`ProjectRepository`, `SprintRepository`, `SprintExecutionRepository`, `TaskRepository`).
- v1-only TUI dependencies: `@inkjs/ui`, `colorette`, `gradient-string`, `tabtab`. v0.7.0 ships a
  hand-rolled inline gradient renderer + Ink-native primitives.

### Fixed

- **Claude headless permission mapping.** Read-only flows (`refine`, `plan`, `readiness`,
  `detect-scripts`, `detect-skills`) previously mapped `READ_ONLY` to `--permission-mode plan`.
  Recent Claude Code versions require interactive approval for _every_ tool under plan mode —
  including Read / Grep / Glob — so headless `claude -p` sessions silently fell through with no
  signals and the model emitted a human-facing "please grant read permission" body instead of
  the expected harness tags. Operators saw an empty proposal at the confirm prompt with no
  obvious diagnosis. Every headless session now runs under `--permission-mode bypassPermissions`
  with a `--disallowedTools` deny list scoped to the configured `SessionPermissions`; Claude's
  deny rules take precedence over bypass, so writes / shell / network stay blocked while reads
  flow. No behavioural change for full-auto sessions.

## [0.6.3] - 2026-05-06

### Changed

- **Setup ≠ check.** Sprint start now runs each repo's configured `setupScript` (the deterministic
  baseline so Claude departs reliably) via the renamed `setup-scripts-sprint-start` chain leaf,
  iterating `sprint.affectedRepositories` and stamping `Sprint.setupRanAt[repoPath]`. Any setup
  failure — non-zero exit OR spawn-level error (missing binary, EPERM, ENOENT, …) — hard-aborts
  the chain as `InvalidStateError({ currentState: 'setup-failed' })` naming the failing repo. The
  per-task prompt's `{{ENVIRONMENT_STATUS}}` slot renders "Setup script ran at <ISO>" instead of
  the old "Pre-task environment check passed at" string.
- **Sprint resume skips already-stamped repos.** The `setup-scripts-sprint-start` leaf no-ops per
  repo when `Sprint.setupRanAt[repoPath]` already carries a timestamp, so a sprint killed mid-run
  reaches the per-task fan-out without re-running setup. The existing stamp is preserved.
- **Per-task `checkScript` is auto-sourced.** A new `resolve-check-scripts` chain leaf (runs in the
  initialize phase before setup) walks the sprint's project once and populates `ctx.checkScripts`
  with each affected repo's configured `Repository.checkScript`. The per-task bridge seeds the gate
  per-task without the user passing `--check-script`. The CLI flag stays as a global override
  (and its help text now says so).
- `execution/<unit-slug>/` slimmed: dropped per-unit `tasks.json` and `prior-evaluations/`; sibling
  evaluator output now renders inline inside `tasks.md`.

### Fixed

- **Per-task verification gate is a hard fence.** `PostTaskCheckUseCase` returns
  `Result.error(CheckFailedError)` on a non-zero exit. The per-task chain wraps it in
  `OnError(catchIf: code === 'check-failed')` and transitions the task to `'blocked'` (reason:
  "post-task check failed") instead of letting `mark-done` proceed.
- **Per-task spawn-level errors degrade gracefully.** The post-task `checkScript` gate, the
  execution-unit builder, and the evaluator each wrap their inner leaf in a soft `OnError` that
  absorbs anything except `aborted` and the gate's own hard error code, so a missing binary /
  EPERM doesn't strand a task. `resolve-check-scripts` runs before the setup leaf so the per-task
  gate keeps its check-script map even when sprint-start setup hard-aborts.
- **Legacy `sprint.json` files load.** Sprint files written by v0.6.2 (carrying `checkRanAt: {}`
  with no `setupRanAt` key) parse successfully; the legacy key is silently dropped on the next
  save, so the file self-cleans without a migration step.

## [0.6.2] - 2026-05-04

Hotfix on top of 0.6.1. The previous bundles silently no-op'd when invoked through the npm-installed
`ralphctl` shim — so `npm i -g ralphctl && ralphctl --version` exited 0 with no output.

### Fixed

- `entrypoint.ts#shouldAutoInvoke` no longer rejects symlinked bins. The basename allowlist
  (`cli.mjs` / `entrypoint.ts`) skipped `main()` when `process.argv[1]` was the npm-global
  `<prefix>/bin/ralphctl` symlink. Replaced with the canonical "am I the entry module?" check —
  resolve `argv[1]` through `realpathSync` and compare against `import.meta.url`. Added an e2e
  regression that spawns `dist/cli.mjs` through a renamed symlink and asserts on the version output.

## [0.6.1] - 2026-05-04

Quality follow-up to 0.6.0 — bumps the build chain to TypeScript 6, lifts a runtime patch on `zod`, and
deflakes a CI race in the ticket-add view test that intermittently failed on slower runners.

### Changed

- `pnpm update --latest` — TypeScript 5.9.3 → 6.0.3, `zod` 4.3.6 → 4.4.3, `typescript-eslint` 8.59.0 →
  8.59.2, `eslint` 10.2.1 → 10.3.0, `knip` 6.9.0 → 6.11.0, `globals` 17.5.0 → 17.6.0
- `tsconfig.json` — drop the now-deprecated `baseUrl` and root `paths` at `./` (TS 6 promoted the
  `baseUrl` deprecation to a hard error; `paths` resolves relative to `tsconfig.json` since TS 5.0)

### Fixed

- `ticket-add-view` test no longer races the React render cycle on CI. The frame-text assertion is now
  folded into the same `vi.waitFor` that watches the confirm-mock count, closing the gap that let CI
  snapshot a `Starting…` frame before the second-add success card had rendered.

## [0.6.0] - 2026-05-04

### Added

- **5-module Clean Architecture** (kernel / domain / business / integration / application) with strict ESLint
  layer fences
- **Kernel chain framework** — Element / Leaf / Sequential / Retry / OnError + ChainRunner runtime; five
  primitives, no concurrent fan-out (a `forEachItem`-shaped primitive is deferred until a second consumer
  materialises)
- **Multi-chain SessionManager** — N chains run concurrently; Tab cycles, Ctrl+1..9 jumps;
  foreground/background detaches without killing
- **Chain definitions:** refine, plan, ideate, execute, evaluate, feedback, **create-pr** (new),
  **onboard** (extended interview mode — setup + verify + CLAUDE.md + skill suggestions)
- **Sandbox workspaces for refine / plan / evaluator** — refine and plan AI sessions run in dedicated
  `<sprintDir>/workspaces/{refine,plan}/` sandboxes instead of hijacking the user's first repo. Affected
  repos are exposed via `--add-dir` (Claude) or mirrored under `workspaces/<phase>/repos/` (Copilot). The
  evaluator (and its fix-loop) gets a `<sprintDir>/workspaces/evaluate/` contract pack with refined
  requirements, full task plan, project context, dimension definitions, and prior sibling task evaluations —
  refreshed per round. Workspaces persist as durable debugging artefacts.
- `WorkspaceBuilderPort` (`src/business/ports/workspace-builder-port.ts`) with four methods:
  `buildRefineWorkspace`, `buildPlanWorkspace`, `buildEvaluateWorkspace`, `refreshEvaluateWorkspace`;
  `FileWorkspaceBuilderAdapter` is the implementation
- New chain leaves: `build-refine-workspace`, `build-plan-workspace`, `build-evaluate-workspace`
- `render-prompt-to-file` leaf — renders the full prompt template with all placeholders filled, asserts no
  `{{TOKEN}}` remains, writes to `<sprintDir>/contexts/<flow>-<id>.md`, and hands the AI a thin wrapper
  pointing at that file. Inserted into execute (per-task), feedback, and other AI-spawning flows.
- `WriteContextFilePort` (`src/business/ports/write-context-file-port.ts`) + `FileWriteContextFileAdapter`
  (`src/integration/persistence/file-write-context-file-adapter.ts`) — dedicated port for writing context
  files to the sprint working directory; replaces the ad-hoc file writes previously embedded in use cases
- `resolve-branch` leaf in `executeFlow` — prompts keep / auto / custom on first run when no branch is set,
  validates, persists via `Sprint.setBranch()`, and creates the branch in every unique `task.projectPath`;
  skips silently on resume
- `dirty-tree-preflight` leaf in `executeFlow` — detects uncommitted changes before check scripts run;
  user chooses stash / hard-reset / cancel
- `summarise-execution` leaf in `executeFlow` — emits a structured completion summary after `unlink-skills`
- `detect-existing-files` + `confirm-start-ai` leaves in `onboardFlow` — inspect the repo for a prior
  project context file and confirm with the user before launching the AI inventory session
- `load-tasks` step in `feedbackFlow` — loads the completed task list so the AI receives full context
- **Dependency-aware execute dashboard** — `<TaskExecutionList />` renders depth-indented per-task cards
  (status pill, activity line, depends-on line, blocked reason); `dag-depth.ts` provides the shared
  topological BFS ordering; `<TaskExecutionGrid />` is a thin wrapper that adds the section header
- `onCtxUpdate` callback on `Element.execute` — `ChainRunner` exposes live `.ctx` between steps so the
  TUI execute view can populate the task list without waiting for the chain to settle. All four primitives
  (Leaf, Sequential, Retry, OnError) thread the callback transparently
- `Task.resetToTodo()` — resets a stale `in_progress` task back to `todo`; used by the
  `reset-stale-in-progress` leaf in `executeFlow` to recover tasks left open by a prior crash
- **Per-phase skills bundles** — `BundledSkillsCopier` installs the union of `default/` and `<phase>/`
  (refine / plan / exec) into `<cwd>/.claude/skills/`. Project-authored skills always win — same-named
  bundled skills are skipped at install and never removed at uninstall. Per-cwd install manifest tracks
  only what was copied so uninstall doesn't `rm -rf` the user's tree
- `mark-blocked` task status with reason
- Multi-round evaluator fix loop with plateau detection
- Live config read per task settlement
- Progressive chain trace (subscribers receive `step` events as they happen)
- Persistent banner across all views; help overlay as modal takeover; prompt transcript above active prompt
- Pipeline map on home with bright "Next step" quick-action; tiered browse menu
  (Sprint / Ticket / Task / Project drill-ins)
- Schema-driven settings panel
- Doctor view + onboarding-status check + log path surfacing
- Shell tab-completion (bash / zsh / fish) with COMP\_\* intercept
- `sprint progress` (with health folded in) + `sprint requirements` + `sprint context` exports
- `Repository.setupScript` + `onboardedAt` fields; `Sprint.pullRequestUrl`
- Storage layout: `~/.ralphctl/{config,data,cache,logs,backups}/`
- First-launch wizard — bare `ralphctl` on a fresh install routes the user straight to project-add with
  a welcome card; non-TTY surfaces a friendly hint instead of help noise
- Legacy-layout detector at boot — refuses to start on a 0.5.x `~/.ralphctl/` and prints back-up
  instructions, since the on-disk schema is incompatible

### Changed

- Read version from `package.json` at build time (was hardcoded)
- Repository interfaces moved to domain layer; service ports stay in business
- Per-aggregate repositories (`SprintRepository` / `ProjectRepository` / `TaskRepository`) replace the
  monolithic `PersistencePort`
- **Execute flow runs strictly sequentially** — `executeFlow` uses a `Sequential` of topologically-ordered
  per-task chains; tasks execute one at a time in dependency order
- **Execute prompt consolidated** — task data is inlined in the rendered prompt file; the legacy two-file
  split (task context + prompt) is gone, `WriteTaskContextUseCase` removed
- CLI `--branch <name>` flag split into `--branch` (boolean, auto-generate `ralphctl/<sprint-id>`) and
  `--branch-name <name>` (custom name); both pre-seed `sprint.branch` so the `resolve-branch` leaf skips
  its prompt
- Evaluator `OnError` passes through `code: 'aborted'` — Ctrl+C mid-evaluator no longer swallows the
  cancel and silently marks the task done
- `EvaluateAndFixLoopUseCase` accepts optional `addDirs`, `evaluateSessionCwd`, `evaluateWorkspaceDir`,
  and `refreshWorkspace` — the standalone `sprint evaluate` chain leaves them undefined and runs unchanged
- Plan task-id parser accepts placeholder strings; the harness mints the real `TaskId` and resolves
  `blockedBy` through a placeholder→id map. Eliminates "task id must be 8 lowercase hex characters" and
  "depends on unknown task" errors when the AI emits friendly local ids
- Plan / ideate downstream guards — task `projectPath` and `ticketId` are validated against the sprint's
  affected repositories and tickets at parse time; empty task lists error at parse time

### Fixed

- **Plan no longer drops `.claude/skills/` into the user's first repo** — the `repos[0] ?? opts.cwd` bug
  is fixed; skills now land in the sandbox workspace

### Removed

- Legacy 4-module `src/` layout
- Pipeline framework (replaced by kernel chain framework)
- Daemon process registry + `sprint list-runs` / `attach` / `stop` / `why` (intentional cut)
- `sprint insights`, agents-md linter, version-check, completion handlers (legacy)

### Breaking

- `~/.ralphctl/` schema is incompatible with 0.5.x — see migration note in README

## [0.5.0] - 2026-04-24

### Fixed

- **Evaluator fix-loop now actually fixes things** — failed evaluations resume the
  generator session via `--resume <session-id>` (Anthropic's recommended
  generator-evaluator pattern) and deliver the full fix protocol from
  `task-evaluation-resume.md` instead of a 4-line hardcoded string. The loop no
  longer early-bails when the generator omits `<task-complete>`, and the final
  re-eval is skipped on the last iteration — saving a multi-minute spawn per
  failing task. Failure logs now report the actual iteration count rather than
  the configured cap.

### Changed

- **Evaluator option types collapsed** — pipeline `EvaluateOptions` folded into
  domain `EvaluationOptions` + a `force` flag; `generatorSessionId` /
  `generatorModel` relay fields removed from `EvaluateContext`. Evaluator-spawn
  and generator-resume now share a single `spawnOrNull` helper for error
  handling.

## [0.4.6] - 2026-04-24

### Fixed

- **Check-script output no longer truncated mid-build** — the lifecycle hook
  now streams stdout/stderr into a 50 MB buffer instead of relying on
  `spawnSync`'s silent 1 MB cap, so real builds (`mvn`, large test suites)
  surface the actual failure instead of a spurious "check failed".
- **Failure reason surfaces in the execute view** — the per-task failure
  card now carries the underlying `StepError` (message + step name) and
  pins above the keyboard hints; the log tail auto-sizes to the terminal
  height. Check-script errors render the **last** lines of output, where
  build tools actually report failures.
- **Lifecycle hook timeouts now kill the whole process tree** — spawning
  with `detached: true` and signalling `-pid` ensures grandchildren
  spawned by `sh -c` (e.g. `sleep`) are reaped on Linux instead of
  holding stdio open and hanging the close handler.

## [0.4.5] - 2026-04-24

### Fixed

- **Version-check cache TTL reduced from 24h to 1h** — update notifications now
  surface the same day a release lands on npm rather than up to a day later.

## [0.4.4] - 2026-04-24

### Added

- **Running-executions view + backgrounding** — TUI gains a router destination listing active
  sprint executions with status, elapsed time, and current activity. `Esc` from an execute view
  now backgrounds the run instead of tearing it down; the run keeps progressing and can be
  re-attached or cancelled from the list. A completion banner surfaces finished backgrounded
  runs next time the user lands on home.
- **`ExecutionRegistry` port + per-execution scope** — in-memory adapter tracks every live
  `ExecuteTasksUseCase` invocation with its own `SignalBus` scope, so dashboards, notification
  banners, and the running-executions view share one source of truth without leaking subscribers
  across runs.
- **`AbortSignal` plumbing through the scheduler** — cancellation propagates from the registry
  through `forEachTask`, the per-task pipeline, and the AI session adapter. New `cancelled`
  terminal variants distinguish user-initiated stops from errors in `stopReason`, task status,
  and signals.
- **Interactive dirty-tree handling on sprint resume** — when `sprint start` finds uncommitted
  changes in a sprint repo, the harness now runs a two-step Y/n prompt (`Resume with existing
changes? [Y/n]` → `Reset to latest commit and resume? [Y/n]`) instead of hard-blocking.
  Non-interactive contexts still block by default and surface a hint naming both new override
  flags: `--resume-dirty` (keep changes intact) and `--reset-on-resume` (discard tracked
  modifications + untracked files, then resume). The two flags are mutually exclusive.
- **`RemovalWorkflow` component** — shared state machine + surface for destructive flows (sprint
  delete, project / repo / ticket / task remove). Replaces five near-identical view
  implementations.

### Changed

- **Sprint delete is now single-confirm** — the former two-step "Are you sure? / Really sure?"
  chain collapses into one confirmation citing the destructive detail (ticket + task counts).
- **Global hotkeys fire from every view** — `h` / `s` / `d` / `?` / `q` / `Esc` now dispatch
  consistently from browse detail views (ticket-show, task-show, …) where child `useInput`
  handlers could previously mask them. Dispatch extracted into a `useGlobalKeys()` hook installed
  from every `<ViewShell>`.
- **Evaluator is stricter about rubber-stamping** — `task-evaluation.md` now requires a concrete
  per-dimension observation before `<evaluation-passed>`; bare `**Correctness**: PASS` lines
  without a justification parse as `status: failed`. Existing sprints may see more `failed`
  evaluation outcomes by design; the fix-and-reeval loop handles them like any other real failure.
- **Prompt guardrail against sprint-local identifiers** — `task-execution.md` and
  `sprint-feedback.md` now instruct the implementer to describe invariants directly rather than
  citing ephemeral sprint metadata (`AC1`–`AC6`, ticket / task / sprint IDs) in committed code.

### Fixed

- **Cancellation actually kills the subprocess and drains `in_progress`** — aborting a run via
  the running-executions view or `Ctrl+C` now terminates the spawned AI CLI immediately and
  resets any `in_progress` tasks back to `todo` so the next resume starts from a clean state.
  Cross-sprint + cross-project concurrency is pinned by a new regression fence.
- **Plan import preserves `verificationCriteria` and `extraDimensions`** — re-plan rounds no
  longer strip planner-emitted grading contracts when an existing task is reused, keeping the
  evaluator's rubric intact across iterations.

### Removed

- **`.claude/docs/PROMPT-AUDIT.md`** — the doc's invariants are now enforced as assertions in
  `src/integration/ai/prompts/loader.test.ts` (canonical XML vocabulary, TUI/CLI surface parity,
  generic-content audits) and summarised inline in `CLAUDE.md § Prompt Template Engineering`.

## [0.4.3] - 2026-04-22

### Added

- **`ralphctl project onboard <name>` (#77)** — AI-assisted per-repo bootstrapping of the
  provider-native project context file (`CLAUDE.md` for Claude, `.github/copilot-instructions.md`
  for Copilot) plus a check-script suggestion. Pipeline-backed (`load-project → select-repo →
repo-preflight → ai-inventory → validate-agents-md → retry-agents-md-on-violation → check-drift
→ review-and-confirm → write-artifacts → verify-check-script`) with structural lint + one-shot
  retry on violation. Three auto-detected modes: `bootstrap`, `adopt` (authored file — proposal
  only, never overwrites), and `update` (prior `onboardingVersion` marker — diff with `<changes>`
  rationale). `--dry-run` surfaces the proposal without writing; `--auto` skips review. Full TUI
  parity via `ProjectOnboardView` — reachable from the home project submenu.
- **Per-repo onboarding row in `doctor` (#77)** — reports pass / warn / skip for each
  (project, repo) based on `onboardingVersion`, the provider-native file's presence, and
  `LOW-CONFIDENCE:` markers. Skips cleanly when no AI provider is configured. Doctor view
  rerendered with section blocks + per-section column alignment; hints prefixed with `ralphctl`
  for copy-paste.
- **AI-assisted check-script discovery (#76)** — when static heuristic detection finds nothing
  during `project add` / `project repo add`, a short AI session inspects the repo and proposes a
  check script via the `<check-script>` signal. Editable suggestion only — never a runtime
  fallback.

### Changed

- **README leads with the TUI** — new TUI screenshot + interactive quickstart up front; plain-text
  CLI is now framed as the non-TTY fallback rather than the primary surface.
- **Dev-dependency refresh** — bumped `vitest`, `eslint`, and `typescript-eslint` to current
  majors.

## [0.4.2] - 2026-04-20

### Changed

- **Prompt templates audited for downstream generality (#75)** — all 15 templates under
  `src/integration/ai/prompts/*.md` now follow a canonical XML vocabulary (`<context>`,
  `<requirements>`, `<constraints>`, `<examples>`, `<dimension>`, `<task-specification>`) per
  Anthropic's prompt-engineering guidance. Per-file audit report at `.claude/docs/PROMPT-AUDIT.md`.
- **De-Node-ified example JSON** — `{{CHECK_GATE_EXAMPLE}}` placeholder replaces hardcoded
  `pnpm`/`npm` strings so prompts render cleanly in Python / Go / Rust / Java downstream projects.
  Default now reads "omit this step when the project has no check script" so planners don't push
  a check-gate criterion on projects without one.
- **`plan-common.md` trimmed 263 → 197 lines** — illustrative good/bad JSON + dependency-graph
  examples extracted into a new `plan-common-examples.md` partial wrapped in `<examples>` to signal
  non-normativity. Savings compound across four inlined planner prompts.

### Added

- **`<thinking>` scratchpad in headless planners** — `plan-auto` and `ideate-auto` now direct the
  planner to reason in `<thinking>…</thinking>` before emitting JSON. Evidence-backed CoT lift;
  the JSON extractor already skips pre-bracket content, so no parser work needed.
- **CI-locked anti-patterns in `loader.test.ts`** — no `ralphctl` string in any template, no
  hardcoded subagent names, no literal package-manager commands outside the placeholder seam.
  TUI-parity fixture asserts byte-identical output across callers.

## [0.4.1] - 2026-04-20

### Fixed

- **Dirty-tree leaks after task settlement** — tasks and end-of-sprint feedback iterations could
  leave uncommitted changes in the repo if the generator skipped its commit step. Two-layer fix:
  - `sprint-feedback` prompt now mandates a commit before completion; `task-evaluation` prompt
    declares a read-only posture and requires a clean tree in Phase 1.
  - New `recover-dirty-tree` pipeline step (between `evaluate-task` and `mark-done`) and matching
    hook in the feedback loop. If the tree is still dirty at settlement, the harness warns, emits
    a `Note` signal to `progress.md`, and auto-commits via a new `ExternalPort.autoCommit`.
    Non-blocking — `mark-done` always runs, even if the auto-commit itself fails.

## [0.4.0] - 2026-04-19

### Added

- **`ralphctl next`** + **`ralphctl task why`** — explain the next recommended action and a task's
  rationale; surfaced via the REPL task submenu.
- **Auto mode for refine + plan** — `--auto` flag (and matching REPL toggle) on `sprint refine` and
  `sprint plan` runs the AI loop without HITL approval prompts.
- **Loop ticket add (TUI)** — Ink `ticket add` view now prompts "Add another?" after each save and
  reports the running count, matching the plain-text CLI.
- **Scrollable confirm details** — the requirements approval prompt's bordered details block is now
  viewport-sized; ↑/↓ scroll one line, PgUp/PgDn paginate, with a `lines N–M of T` indicator.
- **Live refine overview** — `RefinePhaseView` polls the sprint while the pipeline runs so the
  approved/pending counters and per-ticket badges update as each ticket settles.
- **Live execution grid** — `ExecuteView` re-reads persisted tasks on every `task-finished` signal so
  the progress counter and per-task statuses tick during the run.
- **Per-step trace** — new `task-step` `HarnessEvent` is emitted around every per-task pipeline step
  (`branch-preflight`, `contract-negotiate`, `mark-in-progress`, `execute-task`, `store-verification`,
  `post-task-check`, `evaluate-task`, `mark-done`). The dashboard surfaces a labeled spinner per
  running task above the Log section ("Running Claude…", "Evaluating…", …) and mirrors the label as
  the task's row activity.

### Fixed

- Removed the duplicate `Completed: <task>` log line that was emitted by both the scheduler's
  `onSettle` callback and the `mark-done` step. The pipeline step now owns it.

## [0.3.1] - 2026-04-18

### Added

- **Inline requirements preview** in `sprint refine` — the refined requirements are now shown as a bordered
  quote-rail block above the approval prompt so the user reviews the actual content before approving.
- **Live execute log** — the bottom log tail in `sprint start` renders the active spinner with live braille
  frames instead of a static glyph; resolved spinners collapse to a check/cross.
- **Auto-refreshing dashboard** — Home and Dashboard subscribe to the signal bus and reload data
  (throttled 500ms) during a running sprint, so task-started / task-finished / per-task signals tick the
  UI without a manual refresh.
- **Multi-line feedback editor** — the end-of-sprint feedback loop now uses the Claude-style inline editor
  (markdown, Ctrl+D submits, Esc cancels) instead of single-line input.
- **Task-like feedback iterations** — each feedback round now runs as a synthetic `Task` per affected repo:
  emits `task-started` / `task-finished` to the signal bus, routes parsed progress / note / blocked signals
  to the durable signal handler, and gates through the same post-task check script used for real tasks.
  The live dashboard animates feedback work the same way it animates regular tasks.
- **`truncate()` domain utility** (`src/domain/strings.ts`) — unifies the five hand-rolled clipping sites and
  fixes the `…` vs `...` inconsistency.

### Changed

- **Task-sizing prompt** — rewrote to emphasize coherence over line count. Explicit "do not split" /
  "do split" lists, a soft ~10-files / ~500-lines ceiling, and a task-count directive that lets scope drive
  the number rather than targeting 5–15.
- **Evaluator-resume prompt** — adds a "pivot when the critique is structural" clause so the resumer can
  replace a wrong approach instead of repeatedly patching it on related grounds. Default remains minimal fix.

### Fixed

- Suppressed the spurious "Reached maximum feedback iterations" warning that fired on clean empty-feedback
  exit.
- Hoisted `getTasks()` + repo-path resolution out of the feedback loop (was N+1 across iterations).
- Memoized the `resolvedIds` Set in `LogTail` — previously rebuilt from the full events array on every
  ~16ms render during execution.
- Shortened the over-long rejected-requirements warning in `sprint refine`.
- Dropped the fragile content-hash React key in `ConfirmPrompt`'s details block.

## [0.3.0] - 2026-04-17

### Housekeeping

- Pruned dead code across the theme, prompts, runtime, and factories layers: deleted unused formatters
  (`showInfo`, `printSummary`, `formatMuted`, `renderColumns`, `renderProgressSummary`), theme shortcuts
  (`warning`/`info`/`highlight`/`accent`/`primary`/`secondary`/`subtle` top-level re-exports and
  `colors.primary`/`colors.secondary`/`colors.subtle`), the never-wired `useLiveConfig` hook, the
  `PullQuote` component, the intermediate `editor.ts` wrapper, and the unused use-case + pipeline
  factory re-exports (`createRefineUseCase`, `createPlanUseCase`, `createIdeateUseCase`,
  `createEvaluateUseCase`, `createEvaluatorPipeline`, `createPerTaskPipeline`). `factories.ts` now
  exports only the four pipeline factories CLI and TUI actually call.
- Renamed `spawnHeadlessRaw` → `spawnHeadless` — the `Raw` suffix was vestigial after its wrapper was
  deleted.
- Added `FilesystemPort.getIdeationDir(sprintId, ticketId)` + the matching `paths.ts` helper; fixed a
  forgotten migration where `plan.ts` hardcoded the ideation directory path.
- Tightened the export surface — made ~55 prompt/view prop and option types private to their modules.
- Removed error classes that had no remaining call sites: `NotFoundError`, `TaskStatusError`,
  `ProviderError`.

### ⚠ BREAKING

- **Sprints are now scoped to a single project.** Sprint carries a `projectId`; tickets and tasks inherit
  project context. All cross-entity references use IDs instead of slug names. Old sprints missing
  `projectId` need a manual migration — there is no compatibility shim in this release. Rationale: the
  previous slug-based coupling silently broke when project names changed, and cross-project sprints were
  never a supported workflow in practice.

### Added

- **Composable pipelines.** Every user-triggered workflow (refine, plan, ideate, evaluate, execute) is now
  a composable `PipelineDefinition` under `src/business/pipelines/`. Framework primitives —
  `step` / `pipeline` / `nested` / `forEachTask` / `insertBefore` / `insertAfter` / `replace` / `renameStep` —
  live in `src/business/pipelines/framework/`; shared steps in `src/business/pipelines/steps/`. An ESLint
  fence blocks CLI / TUI from calling use cases directly.
- **Ink TUI.** Bare `ralphctl`, `ralphctl interactive`, and `ralphctl sprint start` mount a full-screen Ink
  application that takes over the terminal (alt-screen buffer, restored on exit). Includes: pipeline map
  Home, per-phase detail views, live execution dashboard, settings panel (`s`), global doctor hotkey (`?`),
  browse views for every entity with housekeeping CRUD, first-run onboarding wizard, npm version hint with
  24h cache, inline multi-line editor (Claude Code-style), sprint-show hub with per-sprint surfaces.
- **PromptPort + InkPromptAdapter.** One abstraction for every interactive prompt. Auto-mounts a minimal
  `<PromptHost />` for one-shot CLI commands; non-TTY environments throw `PromptCancelledError`.
- **LoggerPort with three sinks.** `PlainTextSink` (TTY one-shot CLI), `JsonLogger` (non-TTY / CI —
  one JSON object per line), `InkSink` (routes through the Ink event bus when mounted).
- **Structured harness signals.** Fixed discriminated union in `src/domain/signals.ts`
  (`ProgressSignal` / `EvaluationSignal` / `TaskCompleteSignal` / `TaskVerifiedSignal` / `TaskBlockedSignal` /
  `NoteSignal`). Adding a signal variant is a compile-time-enforced code change. `InMemorySignalBus`
  micro-batches emissions at ~16ms so the dashboard re-render stays smooth.
- **Config schema as single source of truth.** All keys defined in `src/domain/config-schema.ts` with type,
  default, description, and validation. `doctor`, `config show`, `config set`, and the Ink settings panel
  are all schema-driven — adding a key is a single edit.
- **Live config mid-execution (REQ-12).** `ExecuteTasksUseCase.getEvaluationConfig()` reads config fresh on
  every task settlement. Editing `evaluationIterations` in the settings panel during a run applies to the
  next task with no restart.
- **Per-task sprint contracts** written to `<sprintDir>/contracts/<taskId>.md` — a stable grading surface
  the evaluator references instead of re-deriving expectations from prompts.
- **Evaluator plateau detection** — short-circuits the eval loop when a critique stops improving between
  iterations.
- **Session-id resume across rate-limit pauses** — running task keeps its full context when the provider
  restarts.
- **Per-task evaluator dimensions** — four floor dimensions on every task (Correctness / Completeness /
  Safety / Consistency) plus planner-emitted `extraDimensions` for non-default success criteria
  (e.g. Performance, Accessibility).
- **Branch management.** `sprint start` prompts for branch strategy on first run; `--branch` auto-generates
  `ralphctl/<sprint-id>`; `--branch-name` for custom names; per-repo pre-flight verification;
  `sprint close --create-pr` opens PRs for sprint branches.
- **Management hotkeys on list + detail views** for tickets, tasks, sprints, and projects. Task-status
  hotkey renamed `s` → `t` to free `s` for the global settings panel.

### Changed

- **Clean Architecture.** Codebase now has four inward-pointing layers: `domain` (pure models,
  errors, signals) ← `business` (use cases + every port under `src/business/ports/`) ←
  `integration` (adapters, UI, 3rd-party glue) ← `application` (composition root). Every port has a single
  adapter under `src/integration/`. Use cases return `Result<T, DomainError>`; no throws at the boundary.
- **Claude provider defaults to `--effort xhigh`** for Opus 4.7 plans. Lower effort levels are mapped down
  for older models.
- **Prompts aligned with Opus 4.7's literal interpretation** — every template (`task-execution`,
  `task-evaluation`, `task-evaluation-resume`, `plan-auto`, `plan-interactive`, `ideate`, `ideate-auto`,
  `ticket-refine`, `sprint-feedback`) and the shared partials were rewritten to flip residual negatives
  and eliminate ambiguity. Check-script and Project Tooling context are now threaded into both the
  task-execution and evaluator prompts.
- **Evaluator model ladder** — pinned opus-4-7 → sonnet; documented the full ladder
  (Opus→Sonnet, Sonnet→Haiku, Haiku→Haiku for Claude; Copilot spawns without model override).
- **Rate-limit coordinator** lives behind the `SharedDeps` factory so executor and evaluator share one
  coordinator. New task launches pause globally when any task hits a rate limit.
- **TUI design system.** All views compose through `ViewShell` + `useViewHints` — consistent spacing,
  borders, and hotkey hints. Hardcoded glyphs / spacing / colors swept out of components in favour of
  theme tokens.
- **Source tree restructure — one home per concept.** Collapsed `src/business/pipeline/` (singular) into
  `src/business/pipelines/framework/`. Moved `src/domain/repositories/` into `src/business/ports/` so
  every interface business logic depends on lives in one folder. Carved `src/integration/ai/`'s 20-file
  dump into `session/`, `output/`, `prompts/`, `providers/`. Unified all interactive-prompt UI under
  `src/integration/ui/prompts/`. Merged the split `ui/theme/` + `ui/tui/theme/` directories. Drained
  `src/integration/utils/` to its logical homes (`ids` → domain, `exit-codes` → application,
  `detect-scripts` → external). Hoisted one-file directories into flat adapter files. Deleted dead
  `multiline.ts`. Moved `lifecycle.ts` (shell-exec for checkScripts) from `ai/` to `external/`.
- **No barrel files.** Every import points to its source module directly.
- **Full-screen responsive TUI** — dropped the content-width cap.
- **Settings panel is the single configuration entry** — redundant `config set` TUI surface removed.

### Fixed

- `SelectPrompt` commits the highlighted row, not the stale default.
- Router hotkeys disable while a prompt is pending.
- Arrow keys cycle through every phase in the pipeline map.
- Spinner no longer leaks through prompts.
- Plan/ideate plain-text output no longer bleeds into the Ink alt-screen.
- Close-phase Enter pops back when the sprint is already closed.
- `useViewHints` infinite render loop broken.
- Banner pinned to router shell (stops stale-closure refine fallthrough); content column recentered;
  gradient + quote memoized per mount.
- `sprint-feedback` prompt rewritten so user feedback actually lands in the AI session.
- AI provider resolved lazily before sync getters.

### Removed

- Legacy `ai/executor` + runner (unreachable after the pipeline migration).
- `src/interactive/` (superseded by the Ink TUI); `ora` dependency; every direct `@inquirer/prompts`
  import (now routed through `PromptPort`).
- Pre-generated JSON schema mirrors under `schemas/` — regenerate on demand from Zod.
- Dead `parallelMap` pipeline primitive and the `__services` magic context key.

### Documentation

- **Sequence diagrams split per pipeline.** Replaced the 260-line monolith `seq.puml` with
  `seq-refine.puml`, `seq-plan.puml`, `seq-ideate.puml`, `seq-evaluate.puml`, and `seq-execute.puml` —
  each 1:1 with a pipeline definition under `src/business/pipelines/`.
- **CLAUDE.md / ARCHITECTURE.md / REQUIREMENTS.md** rewritten to match the new shape. The step-order
  table in `ARCHITECTURE.md` links to the per-pipeline diagrams and covers every pipeline step.

## [0.2.5] - 2026-04-09

### Changed

- **Prompt templates consolidated into shared partials** — `harness-context`, `signals-task|planning|evaluation`,
  `validation-checklist`, and `plan-common` live as standalone `.md` files and are composed into each template at
  build time. Eliminates literal duplication across all 7 prompt templates; adding new shared content is now a
  one-line change (#61)
- **Strict `composePrompt()` contract** — Builder throws synchronously on any unreplaced `{{TOKEN}}` instead of
  silently rendering empty placeholders. Closes the silent-failure class called out in `CLAUDE.md` about missing
  substitutions (#61)
- **Target-project tooling threaded into planner and ideate prompts** — `sprint plan` and `sprint ideate` now surface
  the downstream project's `.claude/agents/*.md`, `.claude/skills/`, `.mcp.json` servers, and instruction files with
  prescriptive delegation hints in generated task steps. Previously only the evaluator prompt (0.2.4) saw this.
  `implementer` and `planner` remain denylisted at detection time so the evaluator never delegates back to its own
  generator side (#61)
- **Prompt audit tests** — New per-template assertions enforce "prompts run in downstream projects — never hardcode
  ralphctl's own name or subagents" as test-as-documentation. Fails at CI time if a future template drifts (#61)

### Documentation

- **README refresh** — Surface branch-per-sprint workflow (`--branch`, `sprint close --create-pr`), the
  `sprint insights` command, and `evaluationIterations` tuning with the `--no-evaluate` single-run escape hatch —
  all shipped since the 0.2.2 README redesign but were never documented (#61)
- **ARCHITECTURE.md sync** — Drop phantom `Ticket.externalId` and `DuplicateTicketError`; add `Repository.checkTimeout`,
  `Task.verificationCriteria`, `Task.evaluationStatus`, `Task.evaluationFile`, the `evaluations/` sidecar directory,
  and the top-level `insights/` directory. Error-class table now reflects what's actually exported from
  `src/errors.ts` (#61)

## [0.2.4] - 2026-04-07

### Added

- **Sidecar critique persistence** — Full untruncated evaluator critique persisted to
  `<sprintDir>/evaluations/<taskId>.md`, one entry per iteration. `tasks.json` keeps a 2000-char preview in
  `evaluationOutput`, the file path in `evaluationFile`, and a status discriminator in `evaluationStatus`
  (`'passed' | 'failed' | 'malformed'`). Bail cases (no `<task-complete>`, generator no-op, recheck failure) append
  self-explanatory stub entries so the trail is readable without cross-referencing executor stdout (#60)
- **Project tooling detection** — Evaluator prompt now surfaces installed `.claude/agents/*.md`, `.claude/skills/`,
  `.mcp.json` servers, and instruction files (`CLAUDE.md` / `AGENTS.md` / `.github/copilot-instructions.md`) with
  prescriptive delegation hints (`auditor` for security-sensitive diffs, `reviewer` for code quality, Playwright MCP
  for UI tasks). `implementer` and `planner` are denylisted at detection time so the evaluator never delegates back
  to its own generator side (#60)
- **Malformed evaluator status** — New `'malformed'` discriminator distinguishes "evaluator output had no parseable
  signal" from a real failure. The fix loop now bails before feeding garbage to the generator as a "critique" (#60)

### Changed

- **Evaluator participates in parallel rate-limit coordinator** — Waits during global pauses and triggers them on its
  own 429s, so generator tasks back off when the evaluator hits the wall first instead of stampeding into the same
  wall (#60)
- **Evaluator capped at 100 turns** — Lower than executor's 200; review work doesn't need a runaway budget (#60)
- **Evaluator spawn failures no longer crash the sprint** — `runEvaluation` calls are wrapped in a safe helper that
  converts errors to malformed results, matching the "evaluator never permanently blocks" contract documented in
  CLAUDE.md (#60)
- **`evaluationIterations` semantics clarified** — Now documented as "number of fix attempts after the initial
  evaluation". Default `1` = 1 initial eval + up to 1 fix-and-reeval round = at most 2 evaluator spawns. `0` disables
  evaluation entirely (#60)
- **Resume prompt extracted to template file** — Inline 7-line generator-resume prompt moved from `executor.ts` to
  `src/ai/prompts/task-evaluation-resume.md` so it can be reviewed alongside the other prompt templates (#60)

### Fixed

- **Sequential post-task check ignored per-repo `checkTimeout`** — Now correctly threaded into both `runLifecycleHook`
  and the evaluation loop's recheck. Parallel mode was already correct; only the sequential path was affected (#60)
- **No-op generator fix attempts now break the loop** — After a generator resume, the executor compares HEAD SHA and
  working-tree state; if neither changed, it bails instead of burning another evaluator spawn on the same critique
  (#60)

## [0.2.3] - 2026-04-06

### Added

- **Verification criteria** — new `verificationCriteria` field on Task schema, surfaced in task context and evaluator
  prompt as the grading contract; JSON schemas (`tasks.schema.json`, `task-import.schema.json`) updated with sync tests
  (#57)
- **Evaluator dimension scoring** — structured PASS/FAIL parsing per dimension (correctness, completeness, safety,
  consistency) with per-dimension findings (#57)
- **Sprint insights** — new `sprint insights` command to analyze evaluation results and surface patterns across tasks
  (#57)

### Changed

- **Executor hardening** — `--max-turns` safety net (default 200), session ID tracking across evaluation iterations,
  correct model propagation on fix attempts (#57)
- **Prompt quality** — all 7 prompt templates rewritten per Anthropic's current best practices: toned down urgency
  language, added "why" explanations, XML structural tags, harness context (#57)
- **Documentation** — CLAUDE.md gains environment variables, build/distribution, and release sections; README adds
  reference links to Anthropic harness design articles
- Deduplicated console capture into shared `captureOutput` test helper

### Fixed

- Path traversal protection on ticket ID segments (#57)

### Dependencies

- Bumped `@types/node` from 25.5.0 to 25.5.2
- Bumped `@vitest/coverage-v8` from 4.1.1 to 4.1.2
- Bumped `eslint` from 10.1.0 to 10.2.0
- Bumped `typescript-eslint` from 8.57.2 to 8.58.0
- Bumped `vitest` from 4.1.1 to 4.1.2

## [0.2.2] - 2026-04-02

### Changed

- Redesigned README — new "Why ralphctl?" section, workflow diagram, features reframed as user benefits, collapsed CLI
  reference and provider comparison tables
- Improved 7 AI prompt templates — fixed `__tests__` rendering bug, added evaluator pass-bar guidance, clarified harness
  check behavior, added blocker handling to ideate-auto, softened prescriptive acceptance criteria wording
- Enhanced evaluation resume prompt with structured iteration steps and scope boundaries (aligned with Anthropic harness
  design patterns)

### Fixed

- Incorrect `dashboard` command reference in README (actual CLI command is `status`)
- Stale test comment claiming `.replace()` when code uses `.replaceAll()`; strengthened token replacement assertion

## [0.2.1] - 2026-04-01

### Fixed

- Evaluation resume prompt now instructs the generator to commit fixes, ensuring re-evaluation can see changes via
  `git diff`; respects `--no-commit` flag

## [0.2.0] - 2026-03-31

### Added

- **Generator-evaluator pattern** — autonomous code review after task completion with model ladder
  (Opus->Sonnet, Sonnet->Haiku, Haiku->Haiku); configurable `evaluationIterations`; `--no-evaluate` flag (#49)
- **Sprint ideation** — `sprint ideate` combines refine + plan in one session for quick ideas; auto-assigns ticketId;
  handles bare tasks array output (#51)
- **Budget and model controls** — `--max-budget-usd` and `--fallback-model` flags for `sprint start`
- **Per-repo check timeout** — configurable check script timeout per repository with failure isolation
- **Interactive config menu** — editor and evaluation iterations configurable from interactive mode

### Changed

- Rebranded from task management CLI to agent harness — updated description, README, and all documentation (#50)
- Achieved Copilot CLI parity with Claude Code provider (JSON output, session management, headless args) (#47)
- Provider-agnostic prompt templates and session routing through adapters
- Improved model name validation and provider handling security

### Fixed

- Stale sprint overwrite in ideation flow
- Hardened output parser for ideation and planning
- Provider spawn environment passed to all task execution paths
- `PROGRESS_FILE` placeholder replacement in task execution prompt
- MaxListeners leak in ProcessManager
- Replaced bare Error throws with domain errors
- Copilot permission check for settings file detection

### Tests

- Comprehensive evaluator tests
- Store layer tests (sprint, config, project)
- Parser and executor unit tests
- Permissions and prompt template tests

### Dependencies

- Updated in-range dependencies
- Added coverage tooling

## [0.1.4] - 2026-03-23

### Changed

- Opted into Node.js 24 for GitHub Actions runners (CI and release workflows)

### Dependencies

- Bumped `@inquirer/prompts` from 8.3.0 to 8.3.2
- Bumped `eslint` from 10.0.3 to 10.1.0
- Bumped `typescript-eslint` from 8.57.0 to 8.57.1
- Bumped dev dependencies (4 updates)

## [0.1.3] - 2026-03-14

### Changed

- Extracted `ensureError()` helper to eliminate duplicated inline error mapper pattern across 39 files (#44)
- Replaced `Result.try()` wrappers around `assertSprintStatus` with direct try/catch for clearer error handling (#44)
- `project.ts` now throws `ValidationError` (instead of generic `Error`) for path validation failures — errors display
  cleanly without stack traces (#44)
- Added unit tests for `result-helpers` (`wrapAsync`, `zodParse`, `unwrapOrThrow`, `ensureError`) (#44)
- Documented Result/throwing boundary convention in CLAUDE.md (#44)

## [0.1.2] - 2026-03-07

### Fixed

- Fixed tilde (`~`) path expansion — `~/repos/myproject` now resolves correctly in all project and task commands (#40)
- Added `expandTilde()` helper used consistently at write time across `createProject`, `updateProject`,
  `addProjectRepo`, `removeProjectRepo`, and all CLI path inputs
- Added one-time read-time migration to correct any previously stored tilde paths
- Added unit tests for `expandTilde()` and doctor tilde path validation

## [0.1.1] - 2026-03-07

### Fixed

- Fixed `npm install -g ralphctl` — CLI now works when installed globally via npm
- Fixed npm bin entry warning ("script name was invalid and removed")

### Changed

- Added tsup build step to compile TypeScript and resolve `@src/*` path aliases for distribution
- Moved `tsx` back to devDependencies (no longer needed at runtime for npm installs)
- Removed `.npmignore` (redundant with `files` allowlist in package.json)
- Cleaned up `.gitignore` (removed unused template entries for Next.js, Playwright, Storybook, CDK, etc.)
- CI pipeline now validates build output and runs npm install smoke test
- Release pipeline includes build step and tag/version consistency check before npm publish
- npm publish now includes `--provenance` for supply chain security

## [0.1.0] - 2026-03-07

### Added

- **npm publishing** — `ralphctl` package name reserved on npm
- Release pipeline for automated npm publish and GitHub Release creation
- `.npmignore` and `files` configuration for clean package contents

### Changed

- Streamlined README for end-user onboarding
- Added release process documentation to CONTRIBUTING.md

## [0.0.3] - 2026-03-06

### Changed

- Normalized git author identity across commit history
- Updated package metadata for open-source release (description, homepage, private flag)
- Moved `tsx` from devDependencies to dependencies (runtime requirement for `bin/ralphctl`)
- Fixed stale path references in SECURITY.md, CONTRIBUTING.md, and agent memory files
- Fixed changelog compare link in release workflow to include `v` prefix
- Corrected documentation table descriptions in README.md
- Cleaned up stale `dist/` build artifacts
- Edited documentation for public release

## [0.0.2] - 2026-03-03

### Added

- **Doctor command** — `ralphctl doctor` checks Node.js version, git, AI provider binary, data directory, project repos,
  and current sprint health
- **Shell tab-completion** — `ralphctl completion install` for bash, zsh, and fish via tabtab
- **Branch management** — `sprint start` prompts for branch strategy (keep current, auto, custom); `--branch` and
  `--branch-name` flags; pre-flight verification; `sprint close --create-pr` creates PRs
- **Provider abstraction** — `config set provider claude|copilot` with adapter layer; experimental Copilot CLI support
  with headless execution and session ID capture
- **Draft re-plan** — running `sprint plan` on a draft with existing tasks passes all tickets + tasks as AI context for
  atomic replacement
- **Check script model** — single idempotent `checkScript` per repo replaces old `setupScript`/`verifyScript`; runs at
  sprint start and as a post-task gate
- **Lifecycle hooks** — `runLifecycleHook()` abstraction in `src/ai/lifecycle.ts` with `RALPHCTL_LIFECYCLE_EVENT` env
  var
- **Ecosystem detection** — `EcosystemDetector[]` registry (node, python, go, rust, gradle, maven, makefile) for check
  script suggestions during project setup
- **Sprint health** — duplicate task order and pending requirements diagnostics; branch consistency checks across repos
- **Interactive mode** — Escape key navigation, styled section titles, flat workflow section, provider config in REPL,
  refined/planned counts in status header, guards for unrefined/unplanned tickets
- **Inline multiline editor** — replaced with `@inquirer/editor` and configurable editor settings via
  `config set editor`
- **CI/CD** — GitHub Actions pipeline with lint, typecheck, test, format check; Dependabot; automated GitHub Release
  pipeline
- **Schema sync tests** — JSON schema ↔ Zod schema validation

### Changed

- Renamed `claude` module to `ai` for provider-agnostic naming
- Replaced tsup build with bash wrapper approach for CLI outside repo root
- Default data directory changed to `~/.ralphctl` (was `ralphctl-data/`)
- Separated repo root from data directory with smart `RALPHCTL_ROOT` handling
- Removed `externalId` field and `--id`/`--editor` CLI flags from ticket command
- Documentation restructured — moved to `.claude/docs/`, slimmed CLAUDE.md from 613 to 160 lines with skill-based
  reference material
- Replaced raw color functions with theme helpers across all commands
- Improved card rendering and terminal width awareness

### Fixed

- Sanitize session IDs and harden file operations against path traversal
- Fixed pre-flight execution checks for security and correctness
- Preserve error cause in re-thrown errors
- Thread provider through `checkTaskPermissions()`
- Branch management error handling and retry logic
- Interactive mode duplicate quote, closed sprint status header, and dashboard duplication
- ANSI code handling in CLI test field extraction
- Removed redundant file reads in interactive menu context loading

### Dependencies

- Bumped `zod` from 3.x to 4.x
- Bumped `@inquirer/prompts` from 7.x to 8.x
- Bumped `@types/node`, `globals`, `ora`, `typescript-eslint`, and other dev dependencies

## [0.0.1] - 2026-02-15

### Added

- **Project management** — register multi-repo projects with named paths
- **Sprint lifecycle** — create, activate, close sprints with state machine enforcement (draft -> active -> closed)
- **Ticket tracking** — add work items linked to projects, with optional external IDs
- **Two-phase planning** — refine requirements (WHAT) then generate tasks (HOW) with human approval gates
- **Task dependencies** — `blockedBy` references with topological sort and cycle detection
- **Task execution** — headless, watch, session, and interactive modes via Claude CLI
- **Parallel execution** — one task per repo concurrently, with rate limit backoff and session resume
- **Interactive menu mode** — context-aware REPL with persistent status header and Quick Start wizard
- **Sprint health checks** — diagnose blockers, stale tasks, and missing dependencies
- **Requirements export** — markdown export of refined requirements
- **Progress logging** — append-only timestamped progress log per sprint
- **Ralph Wiggum personality** — themed UI with donut spinners, random quotes, and gradient banner
