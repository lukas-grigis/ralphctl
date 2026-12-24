import { Result } from '@src/domain/result.ts';
import { uniqueProvidersFromAi } from '@src/domain/entity/settings.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { targetPathFor } from '@src/integration/ai/readiness/_engine/setup.ts';
import { toolForProvider } from '@src/integration/ai/readiness/_engine/tool.ts';
import type { Element } from '@src/application/chain/element.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';
import type { DistillLearningsDeps } from '@src/application/flows/_shared/memory/distill-learnings.ts';
import {
  createDistillStep,
  type DistillRequestedCtx,
  type DistillStepOpts,
} from '@src/application/flows/_shared/memory/distill-step.ts';
import { isLearning } from '@src/application/flows/_shared/memory/learning-record.ts';
import { loadCandidateLearnings } from '@src/application/flows/_shared/memory/load-candidate-learnings.ts';

/** The context files a distill would write, e.g. `CLAUDE.md and AGENTS.md`; providers can share one. */
const targetFiles = (opts: DistillStepOpts): string => {
  const files = uniqueProvidersFromAi(opts.ai).map((provider) => targetPathFor(toolForProvider(provider)));
  return [...new Set(files)].join(' and ');
};

const question = (count: number, opts: DistillStepOpts): string =>
  [
    `Save what the AI learned to ${targetFiles(opts)} in ${opts.repository.name}?`,
    '',
    `${count === 1 ? '1 learning is' : `${String(count)} learnings are`} not saved there yet.`,
    'An AI drafts the text, and you approve it before it is saved.',
  ].join('\n');

/**
 * Asks whether to run the distill step that follows, and only when the project has learnings that
 * were never promoted. Runs while the sprint is still `review`, so a cancel here leaves the close
 * re-runnable. Default No: a yes ends up rewriting the project's own context files.
 */
const offerDistillLeaf = <TCtx extends DistillRequestedCtx>(
  deps: Pick<DistillLearningsDeps, 'interactive' | 'logger'>,
  opts: DistillStepOpts
): Element<TCtx> =>
  leaf<TCtx, void, boolean>('offer-distill', {
    useCase: {
      execute: async (): Promise<Result<boolean, DomainError>> => {
        const pending = await loadCandidateLearnings(opts.memoryRoot, String(opts.projectId), deps.logger);
        const count = pending.filter(isLearning).length;
        if (count === 0) return Result.ok(false);
        return deps.interactive.askConfirm({ message: question(count, opts), defaultValue: false });
      },
    },
    input: () => undefined,
    output: (ctx, distillRequested) => ({ ...ctx, distillRequested }),
    label: 'Check for new learnings',
  });

/** The pair both close paths splice in before the `done` transition; empty when no distill is wired. */
export const distillSteps = <TCtx extends DistillRequestedCtx>(
  distill: { readonly deps: DistillLearningsDeps; readonly opts: DistillStepOpts } | undefined
): ReadonlyArray<Element<TCtx>> =>
  distill === undefined
    ? []
    : [offerDistillLeaf<TCtx>(distill.deps, distill.opts), createDistillStep<TCtx>(distill.deps, distill.opts)];
