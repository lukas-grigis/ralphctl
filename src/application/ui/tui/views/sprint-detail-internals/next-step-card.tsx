/**
 * Sprint detail's "Next step" card. The rows are the ones `buildNextSteps` gives Home and Flows;
 * this file only adjusts what differs while you already stand on the sprint: the blocked-task row
 * names the key that works here, and the notes explain it.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { NextStepList } from '@src/application/ui/tui/components/next-steps.tsx';
import { useShortTerminal } from '@src/application/ui/tui/runtime/use-short-terminal.ts';
import { spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { buildNextSteps, nextStepsInputFromSnapshot, type NextStep } from '@src/application/ui/shared/next-steps.ts';
import { plural } from '@src/application/ui/shared/plural.ts';
import { computeTaskHealthCounts, snapshotFromLoadedSprint } from '@src/application/ui/shared/state-snapshot.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Task } from '@src/domain/entity/task.ts';

export interface SprintNextSteps {
  readonly steps: readonly NextStep[];
  readonly notes: readonly string[];
}

const blockedNote = (sprint: Sprint): string => {
  const retry = 'Press B to jump to a blocked task, then u to retry it';
  if (sprint.status === 'done') return `${retry}. That reopens this sprint.`;
  if (sprint.status === 'review') return `${retry}. Closing the sprint asks you first while tasks are blocked.`;
  return `${retry}.`;
};

const notesFor = (sprint: Sprint, tasks: readonly Task[], blocked: number): readonly string[] => {
  const started = tasks.filter((t) => t.status === 'in_progress').length;
  const onlyStartedLeft = started > 0 && !tasks.some((t) => t.status === 'todo');
  const runnable = sprint.status === 'planned' || sprint.status === 'active';
  return [
    ...(blocked > 0 ? [blockedNote(sprint)] : []),
    ...(runnable && onlyStartedLeft
      ? [`${plural(started, 'task')} already started. Implement continues from there.`]
      : []),
    ...(sprint.status === 'done' && blocked === 0 ? ['This sprint is closed. Press S to switch to another one.'] : []),
  ];
};

export const sprintNextSteps = (sprint: Sprint, tasks: readonly Task[], pullRequestUrl?: string): SprintNextSteps => {
  const { blockedTaskCount, upstreamBlockedTaskCount } = computeTaskHealthCounts(tasks);
  const { steps } = buildNextSteps(
    nextStepsInputFromSnapshot(snapshotFromLoadedSprint({ sprint, tasks, pullRequestUrl }))
  );
  const here = (step: NextStep): NextStep => {
    if (step.action === 'create-sprint') return { label: step.label, detail: 'press h for Home, then +' };
    // `open-sprint` sends Home's reader to this very screen.
    if (step.action !== 'open-sprint') return step;
    if (blockedTaskCount === 0) return { label: 'check the tasks below', detail: 'no task is left to run' };
    const detail = upstreamBlockedTaskCount > 0 ? step.detail : undefined;
    return { key: 'B', label: step.label, ...(detail !== undefined ? { detail } : {}) };
  };
  return { steps: steps.map(here), notes: notesFor(sprint, tasks, blockedTaskCount) };
};

export const NextStepCard = ({
  sprint,
  tasks,
  pullRequestUrl,
}: {
  readonly sprint: Sprint;
  readonly tasks: readonly Task[];
  readonly pullRequestUrl?: string | undefined;
}): React.JSX.Element => {
  const gap = useShortTerminal() ? 0 : spacing.section;
  const { steps, notes } = sprintNextSteps(sprint, tasks, pullRequestUrl);
  const blocked = tasks.some((t) => t.status === 'blocked');
  const launchable = steps.some((s) => s.flow !== undefined);
  return (
    // A column, so the card spans the page like the header card above it.
    <Box flexDirection="column" marginTop={spacing.section}>
      <Card
        title="Next step"
        tone={blocked ? 'warning' : 'primary'}
        {...(launchable ? { right: <Text dimColor>n opens Flows</Text> } : {})}
      >
        <Box flexDirection="column" paddingX={spacing.indent}>
          <NextStepList steps={steps} />
          {notes.length > 0 && (
            <Box flexDirection="column" marginTop={gap}>
              {notes.map((note) => (
                <Text key={note} dimColor>
                  {note}
                </Text>
              ))}
            </Box>
          )}
        </Box>
      </Card>
    </Box>
  );
};
