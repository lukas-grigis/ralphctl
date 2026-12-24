/** Help inside a real page frame: the whole card is on screen, the last row is reachable, and it opens at the top. */

import { Text } from 'ink';
import { describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { Layout } from '@src/application/ui/tui/App.tsx';
import { HelpOverlay } from '@src/application/ui/tui/components/help-overlay.tsx';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { PAGE_DOWN } from '@tests/integration/application/ui/tui/_keys.ts';
import { pressUntil, waitFor } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView } from '@tests/integration/application/ui/tui/_harness.tsx';

const deps = { eventBus: { publish: vi.fn(), subscribe: () => () => undefined } } as unknown as AppDeps;

const TallPage = ({ feedback }: { readonly feedback?: string }): React.JSX.Element => {
  const { helpOpen } = useOverlayState();
  return (
    <ViewShell title="Tall page" {...(feedback !== undefined ? { feedback } : {})}>
      {helpOpen ? (
        <HelpOverlay />
      ) : (
        Array.from({ length: 90 }, (_, i) => <Text key={String(i)}>{`page row ${String(i)}`}</Text>)
      )}
    </ViewShell>
  );
};

const mount = (
  size: { readonly columns: number; readonly rows: number },
  feedback?: string
): ReturnType<typeof renderView>['result'] =>
  renderView(
    <Layout>
      <TallPage {...(feedback !== undefined ? { feedback } : {})} />
    </Layout>,
    { deps, initial: { id: 'settings' }, size }
  ).result;

describe.each([
  { columns: 80, rows: 24 },
  { columns: 100, rows: 32 },
  { columns: 140, rows: 50 },
])('HelpOverlay in a page at $columns x $rows', (size) => {
  it('shows the whole card with its scroll cue, down to the last row', async () => {
    const result = mount(size);
    await waitFor(() => expect(result.lastFrame()).toContain('page row 0'));
    result.stdin.write('?');
    await waitFor(() => expect(result.lastFrame()).toMatch(/lines 1–\d+ of \d+/));
    const opened = result.lastFrame() ?? '';
    expect(opened).toContain('Tall page');
    expect(opened).toContain('Keyboard reference');
    expect(opened).toContain('╰');

    await pressUntil(result.stdin, PAGE_DOWN, () => /–(\d+) of \1\b/.test(result.lastFrame() ?? ''));
    expect(result.lastFrame()).toContain('best-of-N candidate comparison verdict');
    expect(result.lastFrame()).toContain('╰');
  });

  it('opens at the top of a page that was scrolled down', async () => {
    const result = mount(size);
    await waitFor(() => expect(result.lastFrame()).toContain('page row 0'));
    await pressUntil(result.stdin, PAGE_DOWN, () => (result.lastFrame() ?? '').includes('page row 89'));
    result.stdin.write('?');
    await waitFor(() => expect(result.lastFrame()).toMatch(/lines 1–\d+ of \d+/));
    expect(result.lastFrame()).toContain('Tall page');
    expect(result.lastFrame()).toContain('Keyboard reference');
  });
});

describe('HelpOverlay in a page with less room', () => {
  it('shrinks by the rows the page chrome takes', async () => {
    const lastVisible = async (feedback?: string): Promise<number> => {
      const result = mount({ columns: 80, rows: 24 }, feedback);
      await waitFor(() => expect(result.lastFrame()).toContain('page row 0'));
      result.stdin.write('?');
      await waitFor(() => expect(result.lastFrame()).toMatch(/lines 1–\d+ of \d+/));
      expect(result.lastFrame()).toContain('╰');
      return Number(/lines 1–(\d+) of/.exec(result.lastFrame() ?? '')?.[1]);
    };
    expect(await lastVisible('Saved.')).toBeLessThan(await lastVisible());
  });
});
