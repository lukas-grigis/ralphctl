/**
 * Header of the add-ticket wizard: what the user has already given, so an earlier answer stays
 * visible after its prompt unmounts. The first field stands alone (plus the running count once
 * this session added a ticket), and from the review on the step body shows the fields itself.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { Step } from '@src/application/ui/tui/views/add-ticket-internals/types.ts';

interface CollectedField {
  readonly label: string;
  readonly value: React.ReactNode;
}

export const HeaderCard = ({
  step,
  addedCount = 0,
}: {
  readonly step: Step;
  readonly addedCount?: number;
}): React.JSX.Element | null => {
  if (step.kind === 'start') {
    if (addedCount === 0) return null;
    return (
      <Box paddingX={spacing.indent} marginBottom={spacing.section}>
        <Text color={inkColors.success}>
          {glyphs.check} {addedCount} {addedCount === 1 ? 'ticket' : 'tickets'} added this session
        </Text>
      </Box>
    );
  }
  const collected = collectedFields(step);
  if (collected.length === 0) return null;
  return (
    <Box flexDirection="column" marginBottom={spacing.section}>
      <Card title="Progress" tone="rule">
        <Box flexDirection="column" paddingX={spacing.indent}>
          <FieldList fields={collected} />
        </Box>
      </Card>
    </Box>
  );
};

/** Only the fields entered before the active step; its own prompt owns the text still being typed. */
const collectedFields = (step: Step): readonly CollectedField[] => {
  switch (step.kind) {
    case 'fetching':
    case 'fetch-failed':
    case 'title':
      return linkField(step.draft.link);
    case 'description':
      return [...linkField(step.draft.link), { label: 'Title', value: <Text bold>{step.draft.title}</Text> }];
    default:
      return [];
  }
};

const linkField = (link: string): readonly CollectedField[] =>
  link.length > 0 ? [{ label: 'Link', value: <Text dimColor>{link}</Text> }] : [];
