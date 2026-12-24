/**
 * The task list of a run that has ended: one row per task, plus the line that says why a task is
 * blocked or flagged. Space opens the focused task; ↵ is left alone because it goes Home.
 */

import React, { useEffect, useEffectEvent } from 'react';
import { Box, Text, useInput } from 'ink';
import { OverflowRow, useListWindow } from '@src/application/ui/tui/components/windowed-list.tsx';
import {
  HeaderNotices,
  HeaderSummaryChips,
  TaskHeaderCore,
} from '@src/application/ui/tui/components/tasks-panel-internals/task-header.tsx';
import type { TasksPanelProps } from '@src/application/ui/tui/components/tasks-panel.tsx';
import type { TaskBucket } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import { glyphs, spacing } from '@src/application/ui/tui/theme/tokens.ts';

type SettledTaskListProps = Pick<
  TasksPanelProps,
  | 'nameById'
  | 'blockedReasonById'
  | 'warningSummaryById'
  | 'priorWorkById'
  | 'taskEvaluationById'
  | 'sprintState'
  | 'onFocusedCardChange'
  | 'onOpenEvaluation'
> & {
  readonly tasks: readonly TaskBucket[];
  readonly maxRows: number;
  readonly inputActive: boolean;
  readonly initialTaskId: string | undefined;
  readonly blockedTaskIds: ReadonlySet<string>;
  readonly onUnblock: (taskId: string) => void;
  readonly onOpen: (taskId: string) => void;
};

const taskId = (task: TaskBucket): string => task.id;

export const SettledTaskList = ({
  tasks,
  maxRows,
  inputActive,
  initialTaskId,
  nameById,
  blockedReasonById,
  warningSummaryById,
  priorWorkById,
  taskEvaluationById,
  sprintState,
  blockedTaskIds,
  onUnblock,
  onOpenEvaluation,
  onFocusedCardChange,
  onOpen,
}: SettledTaskListProps): React.JSX.Element => {
  const { window, visibleItems, cursorId, focusedItem } = useListWindow({
    items: tasks,
    getId: taskId,
    visibleRows: maxRows,
    active: inputActive,
    initialCursorId: initialTaskId,
  });
  const focusedId = focusedItem?.id;

  const reportFocus = useEffectEvent((id: string | undefined) => onFocusedCardChange?.(id));
  useEffect(() => reportFocus(focusedId), [focusedId]);

  useInput(
    (input) => {
      if (focusedId === undefined) return;
      if (input === ' ') onOpen(focusedId);
      if (input === 'v' && taskEvaluationById?.has(focusedId) === true) onOpenEvaluation?.(focusedId);
      if (input === 'u' && blockedTaskIds.has(focusedId)) onUnblock(focusedId);
    },
    { isActive: inputActive }
  );

  return (
    <Box flexDirection="column" paddingX={spacing.indent}>
      <OverflowRow direction="above" count={window.hiddenAbove} label="more above" />
      {visibleItems.map((task) => (
        <Box key={task.id} flexDirection="column">
          <Text wrap="truncate-end">
            <TaskHeaderCore
              cardFocused={task.id === cursorId}
              running={false}
              status={task.status}
              display={nameById?.get(task.id) ?? `${task.id.slice(0, 8)}${glyphs.clipEllipsis}`}
              durationMs={task.durationMs}
            />
            <HeaderSummaryChips
              cardExpanded={false}
              taskProjection={sprintState?.tasks.find((p) => p.id === task.id)}
            />
          </Text>
          <HeaderNotices
            task={task}
            cardExpanded={false}
            blockedReason={blockedReasonById?.get(task.id)}
            blockedTriage={undefined}
            warningSummary={warningSummaryById?.get(task.id)}
            priorWork={priorWorkById?.get(task.id)}
          />
        </Box>
      ))}
      <OverflowRow direction="below" count={window.hiddenBelow} label="more below" />
    </Box>
  );
};
