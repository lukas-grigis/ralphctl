import { describe, expect, it } from 'vitest';
import { flowIdToTitle, titleSubject } from '@src/application/ui/shared/flow-title.ts';

describe('flowIdToTitle', () => {
  it.each([
    ['implement', 'Implement'],
    ['create-sprint', 'Create sprint'],
    ['detect-scripts', 'Detect scripts'],
    ['create-pr', 'Create PR'],
    ['a-flow-nobody-named', 'a-flow-nobody-named'],
  ])('names %s "%s"', (flowId, title) => {
    expect(flowIdToTitle(flowId)).toBe(title);
  });
});

describe('titleSubject', () => {
  it('drops the flow-name prefix the section stamp already shows', () => {
    expect(titleSubject('implement', 'Implement — ready to implement · 1ef7c7f5')).toBe(
      'ready to implement · 1ef7c7f5'
    );
  });

  it('matches the prefix case-insensitively', () => {
    expect(titleSubject('create-sprint', 'Create Sprint — Mainline')).toBe('Mainline');
  });

  it('keeps a title that does not start with the flow name', () => {
    expect(titleSubject('plan', 'Custom run name')).toBe('Custom run name');
  });
});
