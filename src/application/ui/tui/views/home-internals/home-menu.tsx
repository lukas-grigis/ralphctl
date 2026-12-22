import React from 'react';
import { Box } from 'ink';
import { ActionMenu, type MenuItem } from '@src/application/ui/tui/components/action-menu.tsx';
import { useShortTerminal } from '@src/application/ui/tui/runtime/use-short-terminal.ts';
import { spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { NEXT_STEP_SECTION } from '@src/application/ui/tui/views/home-internals/next-step-items.ts';

/** The action menu with the next step framed, right under the hero card when it leads. */
export const HomeMenu = ({
  items,
  active,
}: {
  readonly items: readonly MenuItem[];
  readonly active: boolean;
}): React.JSX.Element => {
  // The frame costs two rows, which a short terminal needs for the menu.
  const framedSection = useShortTerminal() ? undefined : NEXT_STEP_SECTION;
  const frameLeads = framedSection !== undefined && items[0]?.section === framedSection;
  return (
    <Box flexDirection="column" marginTop={frameLeads ? 0 : spacing.section} marginBottom={spacing.section}>
      <ActionMenu items={items} active={active} framedSection={framedSection} />
    </Box>
  );
};
