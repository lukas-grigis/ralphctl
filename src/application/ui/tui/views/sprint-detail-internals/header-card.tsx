/**
 * Sprint-detail header — the bordered card at the top of the view: sprint name, status chip, slug,
 * ticket / task counts, the phase timeline (with elapsed-between-transitions) and the stage line.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { SprintPipeline } from '@src/application/ui/tui/components/sprint-pipeline.tsx';
import { sprintStatusKind, StatusChip } from '@src/application/ui/tui/components/status-chip.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { fmtDuration, fmtIsoAbsolute } from '@src/application/ui/tui/theme/duration.ts';
import { snapshotFromLoadedSprint } from '@src/application/ui/shared/state-snapshot.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Task } from '@src/domain/entity/task.ts';

export const SprintHeader = ({
  sprint,
  tasks,
  isCurrent,
}: {
  readonly sprint: Sprint;
  readonly tasks: readonly Task[];
  readonly isCurrent: boolean;
}): React.JSX.Element => {
  const done = tasks.filter((t) => t.status === 'done').length;
  const blocked = tasks.filter((t) => t.status === 'blocked').length;
  // The `· current` badge lives on the right next to the status chip — Card's `title` is a
  // plain string, and stacking the badge alongside the chip keeps the right rail expressing
  // selection + lifecycle in one glance without overloading either onto the title slot.
  const rightSide = (
    <Box>
      {isCurrent && (
        <Text dimColor italic>
          {glyphs.bullet} current{'  '}
        </Text>
      )}
      <StatusChip label={sprint.status} kind={sprintStatusKind(sprint.status)} />
    </Box>
  );
  return (
    <Card title={sprint.name} tone="primary" right={rightSide}>
      <FieldList
        fields={[
          { label: 'Slug', value: sprint.slug },
          { label: 'Tickets', value: String(sprint.tickets.length) },
          {
            label: 'Tasks',
            value: `${String(tasks.length)}  (${String(done)} done · ${String(blocked)} blocked)`,
          },
        ]}
      />
      <Box marginTop={spacing.section}>
        <PhaseTimeline sprint={sprint} />
      </Box>
      <Box marginTop={spacing.section}>
        <SprintPipeline snapshot={snapshotFromLoadedSprint({ sprint, tasks })} />
      </Box>
    </Card>
  );
};

/**
 * Inline phase ribbon with elapsed-between-transitions. We can't show the draft duration —
 * sprints don't carry a `createdAt` — but every later transition timestamp is on the entity,
 * so the ribbon reads like `planned · 2025-05-10  → active · 3h  → review · 1d2h  → done · 4h`.
 * When a phase is the current one (no later timestamp), it shows `ongoing for X` instead.
 *
 * Robust to test fixtures that store `undefined` instead of `null` for unreached phases: both
 * are filtered out via `!= null` (the loose equality on purpose).
 */
const PhaseTimeline = ({ sprint }: { readonly sprint: Sprint }): React.JSX.Element => {
  const now = Date.now();
  interface PhaseDef {
    readonly label: string;
    readonly at: string | null | undefined;
    readonly nextAt: string | null | undefined;
  }
  const phases: readonly PhaseDef[] = [
    { label: 'planned', at: sprint.plannedAt, nextAt: sprint.activatedAt },
    { label: 'active', at: sprint.activatedAt, nextAt: sprint.reviewAt },
    { label: 'review', at: sprint.reviewAt, nextAt: sprint.doneAt },
    { label: 'done', at: sprint.doneAt, nextAt: null },
  ];
  const hasAt = (p: PhaseDef): p is PhaseDef & { readonly at: string } => p.at !== null && p.at !== undefined;
  const noNextAt = (next: string | null | undefined): boolean => next === null || next === undefined;
  const cells = phases.filter(hasAt).map((p, i, all) => {
    const sameAsLast = i === all.length - 1;
    const startedMs = Date.parse(p.at);
    const elapsedMs = (() => {
      if (!noNextAt(p.nextAt)) {
        const ended = Date.parse(p.nextAt!);
        return Number.isFinite(ended) && Number.isFinite(startedMs) ? ended - startedMs : undefined;
      }
      if (sameAsLast && sprint.status !== 'done') {
        return Number.isFinite(startedMs) ? now - startedMs : undefined;
      }
      return undefined;
    })();
    return {
      label: p.label,
      absolute: fmtIsoAbsolute(p.at),
      elapsed: elapsedMs !== undefined ? fmtDuration(elapsedMs) : undefined,
      ongoing: noNextAt(p.nextAt) && sprint.status !== 'done',
    };
  });
  if (cells.length === 0) {
    return (
      <Text dimColor>
        {glyphs.bullet} draft {glyphs.bullet} no transitions yet
      </Text>
    );
  }
  return (
    <Box flexDirection="column" paddingLeft={spacing.indent}>
      {cells.map((c, idx) => (
        <Box key={`${c.label}-${String(idx)}`}>
          <Text dimColor>{glyphs.activityArrow} </Text>
          <Text bold>{c.label}</Text>
          <Text dimColor>
            {' '}
            {glyphs.bullet} {c.absolute}
          </Text>
          {c.elapsed !== undefined && (
            <Text color={c.ongoing ? inkColors.info : inkColors.muted}>
              {' '}
              {glyphs.bullet} {c.ongoing ? 'ongoing ' : 'lasted '}
              {c.elapsed}
            </Text>
          )}
        </Box>
      ))}
    </Box>
  );
};
