/** The hint next to `esc` names what Esc does: it ends the run when a run is waiting on the question. */

import { describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { PromptHost } from '@src/application/ui/tui/prompts/prompt-host.tsx';
import { createPromptQueue, type PendingPromptInput } from '@src/application/ui/tui/prompts/prompt-queue.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';

const settle = { resolve: vi.fn(), reject: vi.fn() };
const options = [{ label: 'One', value: 1 }];

const PROMPTS: readonly PendingPromptInput[] = [
  { kind: 'text', message: 'Q?', ...settle },
  { kind: 'textarea', message: 'Q?', ...settle },
  { kind: 'confirm', message: 'Q?', ...settle },
  { kind: 'choice', message: 'Q?', options, ...settle },
  { kind: 'multi-choice', message: 'Q?', options, ...settle },
];

const frameFor = async (prompt: PendingPromptInput): Promise<string> => {
  const queue = createPromptQueue();
  queue.enqueue(prompt);
  const { result } = renderView(<PromptHost queue={queue} />, {
    deps: {} as unknown as AppDeps,
    initial: { id: 'home' },
    queue,
  });
  await waitForViewReady(result, (f) => f.includes('Question'));
  return (result.lastFrame() ?? '').replace(/[│\s]+/g, ' ');
};

describe.each(PROMPTS)('PromptHost esc hint on a $kind question', (prompt) => {
  it('reads "cancel run" when a run asked', async () => {
    expect(await frameFor({ ...prompt, sessionId: 'r-1' })).toContain('esc cancel run');
  });

  it('reads "cancel" when no run asked', async () => {
    const frame = await frameFor(prompt);
    expect(frame).toContain('esc cancel');
    expect(frame).not.toContain('cancel run');
  });

  it("uses the caller's wording when it gave one", async () => {
    expect(await frameFor({ ...prompt, sessionId: 'r-1', escLabel: 'reject' })).toContain('esc reject');
  });
});
