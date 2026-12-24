/**
 * Home's hero card: where am I? What to do about it is the menu's NEXT STEP group directly below, so the card
 * names no keys. Regimes: no project, no project picked, no sprint, and the loaded sprint's overview.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { sprintStatusKind, StatusChip } from '@src/application/ui/tui/components/status-chip.tsx';
import { SprintPipeline } from '@src/application/ui/tui/components/sprint-pipeline.tsx';
import { Spinner } from '@src/application/ui/tui/components/spinner.tsx';
import { useShortTerminal } from '@src/application/ui/tui/runtime/use-short-terminal.ts';
import { plural } from '@src/application/ui/shared/plural.ts';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { computeTaskHealthCounts, type AppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';

/**
 * A one-liner explaining how the app is laid out — visible only when the user hasn't yet
 * created a sprint. Once they're in the flow it stays out of the way.
 */
const OrientationLine = (): React.JSX.Element => (
  <Box marginTop={spacing.section}>
    <Text dimColor italic>
      How it goes: project {glyphs.arrowRight} sprint {glyphs.arrowRight} tickets {glyphs.arrowRight} refine{' '}
      {glyphs.arrowRight} plan {glyphs.arrowRight} implement {glyphs.arrowRight} PR
    </Text>
  </Box>
);

/** Regime: no project exists yet anywhere in storage. */
const NoProjectCard = (): React.JSX.Element => (
  <Card title={`${glyphs.actionCursor} Welcome to ralphctl`} tone="primary">
    <Box flexDirection="column" paddingX={spacing.indent}>
      <Text>Describe what you want built. Your AI tool writes it, a second pass reviews it, and you get a branch.</Text>
      <OrientationLine />
    </Box>
  </Card>
);

/** Regime: projects exist, but none is the current selection. */
const PickProjectCard = ({ projectCount }: { readonly projectCount: number }): React.JSX.Element => (
  <Card title={`${glyphs.actionCursor} Pick a project to work on`} tone="primary">
    <Box flexDirection="column" paddingX={spacing.indent}>
      <Text>
        <Text bold>{String(projectCount)}</Text>
        <Text dimColor> project{projectCount === 1 ? '' : 's'} in storage.</Text>
      </Text>
    </Box>
  </Card>
);

/** Regime: a project is selected, but no sprint is loaded yet. */
const PickOrCreateSprintCard = ({
  projectName,
  sprintCount,
}: {
  readonly projectName: string;
  readonly sprintCount: number;
}): React.JSX.Element => {
  const title = `${glyphs.actionCursor} ${projectName} — ${sprintCount === 0 ? 'ready for the first sprint' : 'pick or create a sprint'}`;
  return (
    <Card title={title} tone="primary">
      <Box flexDirection="column" paddingX={spacing.indent}>
        {sprintCount === 0 ? (
          <Text>Everything is set up. Work happens in sprints: small batches of tickets that ship together.</Text>
        ) : (
          <Text>
            <Text bold>{String(sprintCount)}</Text>
            <Text dimColor> sprint{sprintCount === 1 ? '' : 's'} in this project — pick one to continue.</Text>
          </Text>
        )}
        {sprintCount === 0 && <OrientationLine />}
      </Box>
    </Card>
  );
};

/** Only the counts that say something: zeros are noise on a card that answers "where am I?". */
const SprintCounts = ({
  state,
  blocked,
}: {
  readonly state: AppStateSnapshot;
  readonly blocked: number;
}): React.JSX.Element => {
  const { pendingTicketCount, approvedTicketCount, resumableTaskCount } = state.triggerInputs;
  const parts: ReadonlyArray<{ readonly text: string; readonly color?: string }> = [
    { text: plural(state.sprint?.tickets.length ?? 0, 'ticket') },
    ...(pendingTicketCount > 0 ? [{ text: `${String(pendingTicketCount)} to refine`, color: inkColors.warning }] : []),
    ...(approvedTicketCount > 0 ? [{ text: `${String(approvedTicketCount)} approved`, color: inkColors.success }] : []),
    ...(resumableTaskCount > 0
      ? [{ text: `${plural(resumableTaskCount, 'task')} to do`, color: inkColors.highlight }]
      : []),
    ...(blocked > 0 ? [{ text: `${plural(blocked, 'task')} blocked`, color: inkColors.error }] : []),
  ];
  return (
    <Text>
      {parts.map((p, i) => (
        <Text key={p.text}>
          {i > 0 && <Text dimColor> {glyphs.bullet} </Text>}
          <Text bold {...(p.color !== undefined ? { color: p.color } : {})}>
            {p.text}
          </Text>
        </Text>
      ))}
    </Text>
  );
};

/** Regime: a sprint is loaded — the main overview with counts + pipeline. */
const ActiveSprintCard = ({ state }: { readonly state: AppStateSnapshot }): React.JSX.Element => {
  // Short terminals drop the blank rows between the card's lines so the menu stays above the fold.
  const gap = useShortTerminal() ? 0 : spacing.section;
  const sprint = state.sprint;
  const project = state.project;
  if (sprint === undefined || project === undefined) return <Box />;
  // Independent of `resumableTaskCount` below (which excludes `blocked` entirely) — a sprint
  // whose entire remainder is blocked used to read "0 tasks pending" with nothing else on the
  // card to say otherwise.
  const { blockedTaskCount } = computeTaskHealthCounts(state.tasks);
  return (
    <Card
      title={`${glyphs.actionCursor} ${sprint.name}`}
      tone="primary"
      right={<StatusChip label={sprint.status} kind={sprintStatusKind(sprint.status)} />}
    >
      <Box flexDirection="column" paddingX={spacing.indent}>
        <Box>
          <Text dimColor>
            {project.displayName} {glyphs.bullet} {String(project.repositories.length)} repo
            {project.repositories.length === 1 ? '' : 's'}
          </Text>
        </Box>
        <Box marginTop={gap}>
          <SprintCounts state={state} blocked={blockedTaskCount} />
        </Box>
        <Box marginTop={gap}>
          <SprintPipeline snapshot={state} />
        </Box>
      </Box>
    </Card>
  );
};

export const StateCard = ({
  state,
  loading,
}: {
  readonly state: AppStateSnapshot | undefined;
  readonly loading: boolean;
}): React.JSX.Element => {
  if (loading) {
    return (
      <Box paddingX={spacing.indent}>
        <Spinner label="loading state…" />
      </Box>
    );
  }
  if (!state) return <Box />;
  if (state.projectCount === 0) return <NoProjectCard />;
  if (!state.project) return <PickProjectCard projectCount={state.projectCount} />;
  if (!state.sprint)
    return <PickOrCreateSprintCard projectName={state.project.displayName} sprintCount={state.sprintCount} />;
  return <ActiveSprintCard state={state} />;
};
