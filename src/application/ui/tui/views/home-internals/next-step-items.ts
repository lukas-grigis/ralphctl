/** Home's NEXT STEP rows: the shared next-step table as rows ↵ can act on, so Home never names a step it can't start. */

import type { MenuItem } from '@src/application/ui/tui/components/action-menu.tsx';
import type { NextStep, NextStepAction } from '@src/application/ui/shared/next-steps.ts';
import { fmtSpan } from '@src/application/ui/tui/theme/duration.ts';
import { glyphs } from '@src/application/ui/tui/theme/tokens.ts';

export const NEXT_STEP_SECTION = 'next step';

/** A live run on the current sprint: watching it is the next step, starting the same flow again is not. */
export interface LiveRun {
  readonly sessionId: string;
  readonly title: string;
  readonly startedAt: number;
}

export interface NextStepItemsInput {
  readonly steps: readonly NextStep[];
  readonly liveRuns: readonly LiveRun[];
  /** The attention group already offers to resume Implement, so the plain row would be a duplicate. */
  readonly implementInterrupted: boolean;
  /** Another process holds the sprint, so Implement would only wait and fail; Home says so above the menu. */
  readonly ownedElsewhere: boolean;
  /** Epoch ms for the live run's elapsed time. */
  readonly now: number;
  readonly onLaunchFlow: (flowId: string) => void;
  readonly onAction: (action: NextStepAction) => void;
  readonly onOpenRun: (sessionId: string) => void;
}

/** What happens after ↵, in one sentence — shown on the focused row, so the workflow explains itself as it is used. */
const FLOW_EXPLAINERS: Readonly<Record<string, string>> = {
  refine: 'The AI asks questions until the ticket is clear, then you approve it.',
  plan: 'The AI breaks approved tickets into ordered tasks, then you approve the plan.',
  implement: 'One AI pass writes each task and a second one reviews it.',
  review: 'Say what to change and the AI applies it. Accept the work to close the sprint.',
  'create-pr': 'Push the sprint branch and open a pull request.',
  'close-sprint': 'Mark the sprint done without another round of changes.',
};

const ACTION_EXPLAINERS: Readonly<Record<NextStepAction, string>> = {
  'create-project': 'Point ralphctl at a repository. You can add more repositories later.',
  'pick-project': 'Everything you do next happens inside the project you pick.',
  'create-sprint': 'A sprint is one batch of work: a few tickets that ship together.',
  'pick-sprint': 'Continue an existing sprint, or start a new one from the list.',
  'add-ticket': 'Describe what you want built, or paste a GitHub or GitLab issue link.',
  'open-sprint': 'See why the work is stuck and get it moving again.',
};

/** Hotkeys that already do an action's job on Home, so the row teaches the shortcut. */
const ACTION_HOTKEYS: Readonly<Partial<Record<NextStepAction, Pick<MenuItem, 'hotkey' | 'globalHotkey'>>>> = {
  'create-project': { hotkey: 'c' },
  'create-sprint': { hotkey: '+', globalHotkey: true },
};

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const labelOf = (step: NextStep): string =>
  step.detail === undefined ? capitalise(step.label) : `${capitalise(step.label)} ${glyphs.emDash} ${step.detail}`;

export const buildNextStepItems = (input: NextStepItemsInput): readonly MenuItem[] => {
  if (input.liveRuns.length > 0) {
    return input.liveRuns.map((run) => ({
      id: `next-run-${run.sessionId}`,
      section: NEXT_STEP_SECTION,
      label: `Watch ${run.title} ${glyphs.bullet} running for ${fmtSpan(input.now - run.startedAt)}`,
      description: 'The run continues on its own. Open it to follow along.',
      onSelect: (): void => input.onOpenRun(run.sessionId),
    }));
  }
  return input.steps.flatMap((step): readonly MenuItem[] => {
    const { flow, action } = step;
    if (flow !== undefined) {
      if (flow === 'implement' && (input.implementInterrupted || input.ownedElsewhere)) return [];
      const description = FLOW_EXPLAINERS[flow];
      return [
        {
          id: `next-${flow}`,
          section: NEXT_STEP_SECTION,
          label: labelOf(step),
          ...(description !== undefined ? { description } : {}),
          onSelect: (): void => input.onLaunchFlow(flow),
        },
      ];
    }
    if (action === undefined) return [];
    return [
      {
        id: `next-${action}`,
        section: NEXT_STEP_SECTION,
        label: labelOf(step),
        description: ACTION_EXPLAINERS[action],
        ...(ACTION_HOTKEYS[action] ?? {}),
        onSelect: (): void => input.onAction(action),
      },
    ];
  });
};
