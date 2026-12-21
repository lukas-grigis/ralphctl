/**
 * The focused menu row stays on screen while the page around it scrolls, and rows cut off by the
 * viewport are announced with the standard `▴ N more` / `▾ N more` cues.
 *
 * Every tree is pinned to a fixed height: without that the region never clips and the cursor can
 * not leave the screen in the first place.
 */

import React from 'react';
import { describe, expect, it } from 'vitest';
import { Box, Text } from 'ink';
import { render } from 'ink-testing-library';
import { ActionMenu, type MenuItem } from '@src/application/ui/tui/components/action-menu.tsx';
import { ScrollRegion } from '@src/application/ui/tui/components/scroll-region.tsx';
import { DOWN, END, HOME, tick, UP } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';

const VIEWPORT = 14;
const ROWS = 12;

const items: readonly MenuItem[] = Array.from({ length: ROWS }, (_, i) => ({
  id: `item-${String(i)}`,
  label: `Row ${String(i).padStart(2, '0')}`,
  description: `about row ${String(i)}`,
  section: i < 6 ? 'one' : 'two',
  onSelect: (): void => undefined,
}));

const Page = ({
  menu = items,
  suppressArrows = false,
}: {
  readonly menu?: readonly MenuItem[];
  readonly suppressArrows?: boolean;
}): React.JSX.Element => (
  <Box flexDirection="column" height={VIEWPORT}>
    <ScrollRegion suppressArrows={suppressArrows}>
      <Text>card line 1</Text>
      <Text>card line 2</Text>
      <Text>card line 3</Text>
      <ActionMenu items={menu} />
    </ScrollRegion>
  </Box>
);

const focusedLabel = (frame: string): string | undefined => /▸ (Row \d+)/.exec(frame)?.[1];

const visibleRowLabels = (frame: string): readonly string[] => frame.match(/Row \d+/g) ?? [];

describe.each([
  ['the page passes suppressArrows', true],
  ['the page leaves the arrows alone', false],
])('ActionMenu in a short viewport — %s', (_name, suppressArrows) => {
  it('shows the focused row, with its description, at every step down and back up', async () => {
    const r = render(<Page suppressArrows={suppressArrows} />);
    const frame = (): string => r.lastFrame() ?? '';
    await waitForPredicate(() => focusedLabel(frame()) === 'Row 00');

    const steps = [
      ...Array.from({ length: ROWS - 1 }, (_, i) => [DOWN, i + 1] as const),
      ...Array.from({ length: ROWS - 1 }, (_, i) => [UP, ROWS - 2 - i] as const),
    ];
    for (const [key, at] of steps) {
      r.stdin.write(key);
      const label = `Row ${String(at).padStart(2, '0')}`;
      await waitForPredicate(() => focusedLabel(frame()) === label, { label: `${label} focused and on screen` });
      expect(frame()).toContain(`about row ${String(at)}`);
    }
  });

  it('brings the page above the menu back once the first row is focused again', async () => {
    const r = render(<Page suppressArrows={suppressArrows} />);
    const frame = (): string => r.lastFrame() ?? '';
    await waitForPredicate(() => focusedLabel(frame()) === 'Row 00');
    r.stdin.write(END);
    await waitForPredicate(() => focusedLabel(frame()) === 'Row 11');
    expect(frame()).not.toContain('card line 1');
    r.stdin.write(HOME);
    await waitForPredicate(() => focusedLabel(frame()) === 'Row 00');
    expect(frame()).toContain('card line 1');
  });
});

describe('ActionMenu overflow cues', () => {
  it('counts the rows hidden below, then the rows hidden above', async () => {
    const r = render(<Page suppressArrows />);
    const frame = (): string => r.lastFrame() ?? '';
    await waitForPredicate(() => frame().includes('▾'));
    const shownAtTop = visibleRowLabels(frame()).length;
    expect(frame()).toContain(`▾ ${String(ROWS - shownAtTop)} more`);
    expect(frame()).not.toContain('▴');

    r.stdin.write(END);
    await waitForPredicate(() => frame().includes('▴'));
    const shownAtBottom = visibleRowLabels(frame()).length;
    expect(frame()).toContain(`▴ ${String(ROWS - shownAtBottom)} more`);
    expect(frame()).not.toContain('▾');
  });

  it('shows no cue when the whole menu fits', async () => {
    const r = render(<Page menu={items.slice(0, 3)} />);
    await tick(60);
    expect(r.lastFrame() ?? '').not.toMatch(/[▴▾]/);
  });

  it('scrolls past the last enabled row so the unavailable rows below it can be read', async () => {
    const menu = items.map((item, i) => (i < 7 ? item : { ...item, disabledReason: `reason ${String(i)}` }));
    const r = render(<Page menu={menu} suppressArrows />);
    const frame = (): string => r.lastFrame() ?? '';
    await waitForPredicate(() => focusedLabel(frame()) === 'Row 00');
    r.stdin.write(END);
    await waitForPredicate(() => focusedLabel(frame()) === 'Row 06');
    expect(frame()).toContain('reason 10');
  });
});
