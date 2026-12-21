import { type Result } from '@src/domain/result.ts';
import { requireNonEmpty } from '@src/integration/ai/prompts/_engine/validators.ts';
import type { Prompt } from '@src/integration/ai/prompts/_engine/prompt-type.ts';
import { buildPrompt, type BuildPromptError } from '@src/integration/ai/prompts/_engine/build-prompt.ts';
import type { PromptDefinition } from '@src/integration/ai/prompts/_engine/definition.ts';
import { renderFloorRubricSection } from '@src/integration/ai/prompts/_engine/renderers/floor-rubric.ts';
import {
  renderExtraDimensionsSection,
  renderGeneratorHintsSection,
  renderTaggedBlock,
} from '@src/integration/ai/prompts/_engine/renderers/task.ts';
import type { TemplateLoader } from '@src/integration/ai/prompts/_engine/template-loader.ts';

/**
 * Pre-rendered string parameters for the evaluate-continuation template.
 *
 * The continuation template is sent on round 2+ of an evaluator session thread — when the
 * provider reported a `session_id` on the prior round and the leaf forwards it as `--resume`.
 * The resumed conversation already holds the task specification, the contract, and the
 * reviewer's prior grading, so the continuation prompt carries only the per-round delta: the
 * current round number, a capped recent slice of the sprint journal, and the
 * output-contract block (which names THIS round's `signals.json` path). The full grading rubric
 * and verdict semantics are re-stated inline — kept consistent with `evaluate/template.md` — so
 * the reviewer never drifts on the floor dimensions or the malformed semantics across rounds.
 * On-disk paths to the contract and the sprint journal ride along as pointers for exact wording.
 * A stale resume id never reaches this prompt cold: the retry loop swaps in the FULL prompt
 * (`AiSession.coldPrompt`) when the provider no longer has the thread.
 *
 * Every slot below is a typed string the chain leaf renders before calling `buildPrompt`.
 */
export interface EvaluateContinuationPromptParams {
  /** Current gen-eval round number rendered as a string — `{{ROUND_NUMBER}}`. */
  readonly roundNumber: string;
  /**
   * Absolute path to the per-task `contract.md` sidecar — `{{CONTRACT_PATH}}`. Named in the
   * session-context block so the reviewer can re-read the criteria it grades.
   */
  readonly contractPath: string;
  /**
   * Absolute path to the sprint `progress.md` journal — `{{PROGRESS_FILE}}`. Named in the
   * session-context hedge and under the prior-progress block so the reviewer can re-read the
   * full history when the inline excerpt is insufficient.
   */
  readonly progressFile: string;
  /**
   * Capped body of the sprint journal substituted into the `<prior_progress>` block — the
   * sprint header plus the last few attempt sections. Empty string when the journal has no
   * entries yet. The full file stays on disk at `{{PROGRESS_FILE}}`.
   */
  readonly priorProgress: string;
  /**
   * Rendered `{{FLOOR_RUBRIC_SECTION}}` markdown block — the five floor dimensions, each with a
   * rationale-before-verdict block, single-sourced from `FLOOR_DIMENSIONS` via
   * {@link renderFloorRubricSection}. Kept consistent with `evaluate/template.md` so the
   * reviewer never drifts on the rubric across rounds. Always non-empty.
   */
  readonly floorRubricSection: string;
  /**
   * Optional "Task-specific dimensions" block listing the extras the planner attached to this task,
   * numbered after the floor dimensions. Empty string when the task has none — `{{EXTRA_DIMENSIONS_SECTION}}`.
   */
  readonly extraDimensionsSection: string;
  /**
   * Output contract section rendered from the evaluator contract for THIS round's
   * output directory (`rounds/<N>/evaluator/`). Because the leaf re-renders it per round, the
   * embedded `signals.json` path always names the current round — `{{OUTPUT_CONTRACT_SECTION}}`.
   */
  readonly outputContractSection: string;
  /**
   * Same-round generator observations rendered inside a `<generator_hints>` block. Framed as
   * unverified claims — useful for environment context, never as evidence. Empty string when no
   * hints were collected — `{{GENERATOR_HINTS_SECTION}}` collapses cleanly.
   */
  readonly generatorHintsSection: string;
  /**
   * Optional `<reproduction>` block — when a `reproduce` session wrote a failing test for this
   * defect-shaped task, its test path, run command, and observed failure ride here so the
   * reviewer re-runs it directly as an extension of the verification-tampering check. Absent or
   * empty → `{{REPRODUCTION_SECTION}}` collapses cleanly (no orphan block).
   */
  readonly reproductionSection?: string;
  /**
   * Bullet list of the commits earlier attempts at this task already made, inside an
   * `<earlier_commits>` block. The uncommitted diff leaves them out, so the reviewer reads them too.
   * Empty when there are none.
   */
  readonly earlierCommitsSection?: string;
}

export const evaluateContinuationPromptDef: PromptDefinition<EvaluateContinuationPromptParams> = {
  templateName: 'evaluate-continuation',
  description:
    'Resumed evaluator turn (round 2+ of a session thread). Carries only the per-round delta — round number, recent journal — because the specification and rubric are already in the conversation.',
  parameters: {
    roundNumber: {
      placeholder: 'ROUND_NUMBER',
      description: 'Current gen-eval round number rendered as a string.',
      validate: requireNonEmpty('roundNumber', 'round number must not be empty'),
    },
    contractPath: {
      placeholder: 'CONTRACT_PATH',
      description: 'Absolute path to the per-task contract.md sidecar — re-read hedge for a context-free resume.',
      validate: requireNonEmpty('contractPath', 'contract path must not be empty'),
    },
    progressFile: {
      placeholder: 'PROGRESS_FILE',
      description: 'Absolute path to the sprint progress.md journal — full history when the inline excerpt is short.',
      validate: requireNonEmpty('progressFile', 'progress file path must not be empty'),
    },
    priorProgress: {
      placeholder: 'PRIOR_PROGRESS',
      description: 'Capped recent slice of progress.md inlined into the prior-progress block — empty when none yet.',
    },
    floorRubricSection: {
      placeholder: 'FLOOR_RUBRIC_SECTION',
      description:
        'The five floor dimensions, each rendered as a rationale-before-verdict block, single-sourced from FLOOR_DIMENSIONS.',
      validate: requireNonEmpty(
        'floorRubricSection',
        'floor-rubric section must not be empty (renderFloorRubricSection always emits a body)'
      ),
    },
    extraDimensionsSection: {
      placeholder: 'EXTRA_DIMENSIONS_SECTION',
      description: 'Optional task-specific dimensions block after the floor dimensions — empty when the task has none.',
    },
    outputContractSection: {
      placeholder: 'OUTPUT_CONTRACT_SECTION',
      description:
        "Output contract block rendered for THIS round's evaluator output directory — names the current signals.json path.",
      validate: requireNonEmpty(
        'outputContractSection',
        'output-contract section must not be empty (renderContractSectionFor always emits a body)'
      ),
    },
    generatorHintsSection: {
      placeholder: 'GENERATOR_HINTS_SECTION',
      description:
        'Same-round generator observations (environment notes, learnings) framed as unverified context inside a <generator_hints> block — empty when no hints were collected.',
      untrusted: { source: 'the generator agent' },
    },
    earlierCommitsSection: {
      placeholder: 'EARLIER_COMMITS_SECTION',
      optional: true,
      description: 'Commits earlier attempts at this task already made, reviewed along with the uncommitted diff.',
    },
    reproductionSection: {
      placeholder: 'REPRODUCTION_SECTION',
      optional: true,
      description:
        'Failing reproduction test a prior `reproduce` session wrote for this defect-shaped task — test ' +
        'path, run command, observed failure. Empty → `{{REPRODUCTION_SECTION}}` collapses (no `<reproduction>` wrapper).',
      untrusted: { source: "an earlier AI session's test run" },
    },
  },
  partials: {
    HARNESS_CONTEXT: 'harness-context',
    AUTONOMOUS_OPERATION: 'autonomous-operation',
    EVIDENCE_BOUND: 'evidence-bound',
    EVALUATOR_FAILURE_MODES: 'evaluator-failure-modes',
    EVALUATOR_GRADING_RULES: 'evaluator-grading-rules',
  },
  // Same single-signal contract as the full evaluate prompt — a continuation turn still emits
  // exactly one `evaluation` verdict.
  expectedSignals: ['evaluation'],
};

export interface BuildEvaluateContinuationPromptInput {
  readonly roundNumber: number;
  /** Absolute path to the per-task `contract.md` sidecar. */
  readonly contractPath: string;
  /** Absolute path to the sprint `progress.md` journal. */
  readonly progressFile: string;
  /** Capped recent slice of the sprint journal body. */
  readonly priorProgress: string;
  /** The task's planner-attached extra dimensions; absent or empty → `{{EXTRA_DIMENSIONS_SECTION}}` collapses. */
  readonly extraDimensions?: readonly string[];
  /** Pre-rendered output contract section for this round's evaluator output dir. */
  readonly outputContractSection: string;
  /**
   * Same-round generator observations to thread to the evaluator as environment hints. Framed
   * as unverified claims — useful for environment context, never as evidence. Omitted or empty
   * → `{{GENERATOR_HINTS_SECTION}}` collapses cleanly.
   */
  readonly generatorHints?: string;
  /**
   * Pre-composed body describing a reproduction test a prior `reproduce` session wrote for this
   * defect-shaped task — its test path, run command, and observed failure excerpt. Absent or
   * empty → `{{REPRODUCTION_SECTION}}` collapses (no `<reproduction>` block emitted).
   */
  readonly reproduction?: string;
  /** Commits earlier attempts at this task already made, oldest first; none collapses the block. */
  readonly earlierCommits?: readonly string[];
}

// Reviewer-facing wording (re-run it; an edit is tampering), unlike the generator variant in renderers/task.ts.
const renderReproductionSection = (reproduction: string | undefined): string =>
  renderTaggedBlock('reproduction', reproduction, [
    'Re-run this reproduction command yourself as part of this check — see the verification-tampering',
    'step below for how an edit to this test is treated.',
  ]);

const renderEarlierCommitsSection = (commits: readonly string[] = []): string =>
  renderTaggedBlock('earlier_commits', commits.map((sha) => `- \`${sha}\``).join('\n'));

/**
 * Top-level builder — renders the param strings, calls `buildPrompt`. The chain leaf consumes
 * this via function injection on round 2+ of an evaluator session thread.
 */
export const buildEvaluateContinuationPrompt = async (
  deps: TemplateLoader,
  input: BuildEvaluateContinuationPromptInput
): Promise<Result<Prompt, BuildPromptError>> =>
  buildPrompt(deps, evaluateContinuationPromptDef, {
    roundNumber: String(input.roundNumber),
    contractPath: input.contractPath,
    progressFile: input.progressFile,
    priorProgress: input.priorProgress,
    floorRubricSection: renderFloorRubricSection(),
    extraDimensionsSection: renderExtraDimensionsSection(input.extraDimensions),
    outputContractSection: input.outputContractSection,
    generatorHintsSection: renderGeneratorHintsSection(input.generatorHints),
    earlierCommitsSection: renderEarlierCommitsSection(input.earlierCommits),
    reproductionSection: renderReproductionSection(input.reproduction),
  });
