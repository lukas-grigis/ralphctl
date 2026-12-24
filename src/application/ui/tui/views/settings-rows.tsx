/**
 * Settings field rows that keep the focused one on screen. `FieldList` renders each row; the
 * wrapper publishes the focused row as the page's scroll anchor.
 */

import React from 'react';
import { Box } from 'ink';
import { useScrollAnchor } from '@src/application/ui/tui/components/scroll-region.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { FIELD_LABEL_WIDTH } from '@src/application/ui/tui/theme/tokens.ts';

export const ScrollAnchor = ({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element => {
  const ref = useScrollAnchor(active);
  return (
    <Box ref={ref} flexDirection="column">
      {children}
    </Box>
  );
};

export interface SettingsRowSpec {
  readonly key: string;
  readonly label: string;
  readonly hint?: string | undefined;
  /** Headings that belong to this row; they scroll into view with it. */
  readonly before?: React.ReactNode;
  /** Trailing content that the cursor can only reach through this row. */
  readonly after?: React.ReactNode;
}

export interface SettingsRowsProps {
  readonly rows: readonly SettingsRowSpec[];
  readonly valueFor: (key: string) => React.ReactNode;
  /** The row to scroll to; `undefined` leaves the anchor with the section's top. */
  readonly anchorKey: string | undefined;
}

export const SettingsRows = ({ rows, valueFor, anchorKey }: SettingsRowsProps): React.JSX.Element => {
  const labelWidth = Math.max(FIELD_LABEL_WIDTH, ...rows.map((r) => r.label.length + 2));
  return (
    <Box flexDirection="column">
      {rows.map((row) => (
        <ScrollAnchor key={row.key} active={row.key === anchorKey}>
          {row.before}
          <FieldList
            labelWidth={labelWidth}
            fields={[
              {
                label: row.label,
                value: valueFor(row.key),
                ...(row.hint !== undefined ? { hint: row.hint } : {}),
              },
            ]}
          />
          {row.after}
        </ScrollAnchor>
      ))}
    </Box>
  );
};
