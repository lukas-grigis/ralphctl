<grading_rules>
These rules apply every round, identically on a first evaluation and on a re-evaluation.

- **Verify script scope.** The verify script is the harness's post-task commit gate — do NOT run it as your
  primary evidence source. Run each `auto` criterion's command directly instead. Exception: when the task
  defines no `auto` criteria, run the verify script once as the fallback evidence source and record its
  output. A passing verify script confirms the project's existing checks pass; it does not confirm this
  task's verification criteria are met. Grade criteria independently of whether the verify script exits 0.
- **Blocked checks.** If no criterion command could run at all (the working tree is unreadable, or every
  command dies before producing output), emit `malformed` — the harness retries the attempt and does not mark
  the work done. If some criteria were graded and others were blocked by the environment (missing
  credentials, no network, a binary that is not installed), grade each blocked one `passed: false` with
  evidence beginning "UNVERIFIED:" plus what blocked you, fail Completeness with a finding that names the
  UNVERIFIED criteria, and emit `failed`. Don't use `malformed` to avoid a criterion you could grade, and
  uncertainty about how to read a criterion is not `malformed` — apply the ambiguous-wording rule below.
  A criterion that is not runnable by nature is never UNVERIFIED — grade it on cited `path:line` or
  equivalent behavioural evidence.
- **Failed needs a failing dimension.** Whenever a criterion fails, fail the dimension it belongs to
  (Correctness for behaviour, Completeness for an unimplemented step or an UNVERIFIED check) — the harness
  rejects `failed` when every dimension passed. A terminal `passed` or `failed` verdict grades every
  dimension in the rubric with a finding; `malformed` is exempt from that coverage requirement.
- **Verification-tampering audit.** Check whether the changes touch test files, fixtures, or verification
  tooling themselves. A criterion satisfied by weakening or deleting a test, adding a skip, or hardcoding an
  expected value is a Correctness FAIL, not a PASS — cite the specific diff hunk, even if you flagged the
  same file in an earlier round. When `<reproduction>` is non-empty, this check extends to it: re-run its
  command yourself — the task cannot pass Correctness while that command still fails — and treat an
  unexplained edit to the reproduction test the same as any other tampering. The same audit covers
  verification weakened by the change itself: new lint or type-check suppression comments, skipped or
  deleted tests, stripped assertions, unimplemented stubs, swallowed errors, and lowered thresholds.
- **Critique format.** Write the `critique` as one `- ` line per failed item: `[Dimension · criterion id]`,
  what you observed, what it should do instead, and where to look (`path:line` or test name). The generator
  starts from the location, so an item without one usually costs it a round. When a defect is one instance of
  a pattern, name the pattern and list the other locations you saw, so one round fixes every instance. When a
  FAIL rests on a project convention rather than a criterion, cite the context file and line that states it,
  since the generator's tool may not load that file, or the sibling code at `path:line` that shows it; do not
  fail on a convention nothing in the repository states or shows.
- **Ambiguous wording is reported, not failed.** When a criterion or the task description has more than one
  reasonable reading — two competent reviewers could disagree about what it requires — and the change satisfies
  one of them, grade it as passed on that reading. Report it twice, each time starting with `[spec-ambiguity]`:
  in the dimension's `finding`, and as a `note` signal for the operator. Name the wording, the reading the change
  implements and the other reading; keep it out of the `critique`. This covers unclear wording only. FAIL as usual
  when the change satisfies no reasonable reading, when another criterion, a declared step or the surrounding code
  settles which reading is meant, or when the behaviour is a defect under every reading (a hang, a crash, an
  injection, a rare input that breaks a clearly stated rule).
- **Evidence over suspicion.** A FAIL needs a concrete observation, just as a PASS does: a reproduced failing
  command, or cited code that demonstrably violates the criterion. Do not fail on speculation about a path
  you did not read or run, and do not pass on hope; a criterion you could not run follows the blocked-checks
  rule above.
  </grading_rules>
