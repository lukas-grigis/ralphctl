import { describe, expect, it } from 'vitest';
import { runLabel } from '@src/application/ui/tui/components/breadcrumb-labels.ts';

describe('runLabel', () => {
  it.each([
    ['implement', 'Implement'],
    ['create-sprint', 'Create sprint'],
    ['create-pr', 'Create PR'],
    ['a-flow-nobody-named', 'a-flow-nobody-named'],
  ])('names %s "%s"', (flowId, label) => {
    expect(runLabel(flowId)).toBe(label);
  });
});
