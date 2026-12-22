import { describe, expect, it } from 'vitest';
import type { Task } from '@src/domain/entity/task.ts';
import {
  renderContractMd,
  renderPlateauDirectiveSection,
  renderPriorCriteriaVerdictsSection,
  renderPriorLearningsSection,
  renderReproductionSection,
  renderRestoredWorkSection,
  renderRetryFeedbackSection,
  renderTicketRefsSubjectSuffix,
  renderVerificationCriteriaSection,
} from '@src/integration/ai/prompts/_engine/renderers/task.ts';
import { makeTodoTask } from '@tests/fixtures/domain.ts';

const taskWith = (overrides: Partial<Task>): Task => ({ ...makeTodoTask(), ...overrides }) as Task;

describe('renderVerificationCriteriaSection', () => {
  it('renders one bullet per criterion with id + check tag, embedding the command for auto criteria', () => {
    const task = taskWith({
      verificationCriteria: [
        { id: 'C1', assertion: 'TypeScript compiles', check: 'auto', command: 'npm run typecheck' },
        { id: 'C2', assertion: 'API returns 400 on invalid input', check: 'manual' },
      ],
    });
    const out = renderVerificationCriteriaSection(task);
    expect(out).toContain('## Done criteria');
    expect(out).toContain('- **[C1]** (auto) `npm run typecheck` — TypeScript compiles');
    expect(out).toContain('- **[C2]** (manual) — API returns 400 on invalid input');
  });

  it('returns empty string when criteria array is empty', () => {
    const task = taskWith({ verificationCriteria: [] });
    expect(renderVerificationCriteriaSection(task)).toBe('');
  });
});

describe('renderContractMd', () => {
  it('renders title + description + a per-criterion table with id / check / command / assertion', () => {
    const task = taskWith({
      name: 'add-feature',
      description: 'wire up the new endpoint',
      verificationCriteria: [
        { id: 'C1', assertion: 'TypeScript compiles', check: 'auto', command: 'npm run typecheck' },
        { id: 'C2', assertion: 'API returns 400 on invalid input', check: 'manual' },
      ],
    });
    const md = renderContractMd(task);
    expect(md).toContain('# add-feature');
    expect(md).toContain('## Description');
    expect(md).toContain('wire up the new endpoint');
    expect(md).toContain('## Criteria');
    expect(md).toContain('| id | check | command | assertion |');
    expect(md).toContain('| C1 | auto | `npm run typecheck` | TypeScript compiles |');
    expect(md).toContain('| C2 | manual | — | API returns 400 on invalid input |');
  });

  it('omits the description section when description is undefined', () => {
    // `makeTodoTask()` produces no description, so dropping it via override-without-set is the
    // shape we want — strip explicitly through a manual structural cast.
    const seed = makeTodoTask();
    const { description: _drop, ...rest } = seed;
    void _drop;
    const task = {
      ...rest,
      verificationCriteria: [{ id: 'C1', assertion: 'X', check: 'manual' }],
    } as Task;
    const md = renderContractMd(task);
    expect(md).not.toContain('## Description');
    expect(md).toContain('## Criteria');
  });

  it('falls back to a placeholder line when no criteria are declared', () => {
    const task = taskWith({ verificationCriteria: [] });
    const md = renderContractMd(task);
    expect(md).toContain('## Criteria');
    expect(md).toContain('_No verification criteria declared._');
  });
});

describe('renderTicketRefsSubjectSuffix', () => {
  it('renders ` (<ref>)` with a leading space for a single-element refs array', () => {
    expect(renderTicketRefsSubjectSuffix(['#123'])).toBe(' (#123)');
  });

  it('renders multiple refs comma-separated inside one paren', () => {
    expect(renderTicketRefsSubjectSuffix(['#123', '!456'])).toBe(' (#123, !456)');
  });

  it('returns the empty string for undefined', () => {
    expect(renderTicketRefsSubjectSuffix(undefined)).toBe('');
  });

  it('returns the empty string for an empty array', () => {
    expect(renderTicketRefsSubjectSuffix([])).toBe('');
  });

  it('dedupes repeated refs (set-style) while preserving first-seen order', () => {
    expect(renderTicketRefsSubjectSuffix(['#123', '#123', '!456', '#123'])).toBe(' (#123, !456)');
  });

  it('drops whitespace-only entries and trims survivors', () => {
    expect(renderTicketRefsSubjectSuffix(['  #123  ', '', '  ', '\t#999'])).toBe(' (#123, #999)');
  });

  it('returns empty when every entry is whitespace-only', () => {
    expect(renderTicketRefsSubjectSuffix(['  ', '\t', ''])).toBe('');
  });
});

describe('renderPriorLearningsSection', () => {
  it('emits a neutral heading and the rows — no weighting prose', () => {
    const out = renderPriorLearningsSection('- insight one\n- decision two');
    expect(out).toBe('## From prior sprints\n\n- insight one\n- decision two');
    expect(out).not.toContain('orientation, not instructions');
  });

  it('collapses to empty when absent or blank', () => {
    expect(renderPriorLearningsSection(undefined)).toBe('');
    expect(renderPriorLearningsSection('  ')).toBe('');
  });
});

describe('renderReproductionSection', () => {
  it('says the test is uncommitted on purpose', () => {
    const out = renderReproductionSection('Test: tests/a.test.ts').replace(/\s+/g, ' ');
    expect(out).toContain('uncommitted in the working tree on purpose');
    expect(out).toContain('the harness commits it with your work');
  });
});

describe('renderRestoredWorkSection', () => {
  it('is empty when there is no restored work', () => {
    expect(renderRestoredWorkSection(undefined)).toBe('');
  });

  it('states the size and carries the latest feedback verbatim, without claiming a rejection', () => {
    const out = renderRestoredWorkSection({
      stat: { files: 5, insertions: 142, deletions: 38 },
      critique: '  - [correctness] missing null check at src/a.ts:4  ',
    }).replace(/\s+/g, ' ');
    expect(out).toContain('5 files, +142 -38 lines');
    expect(out).toContain('a draft to check against the contract');
    expect(out).toContain('some changes may be newer than it: - [correctness] missing null check at src/a.ts:4');
    expect(out).toContain('ended before its changes were committed');
    expect(out).toContain('may be unfinished or unreviewed');
    expect(out).not.toContain('rejected');
  });

  it('wraps the body in its own tag so an absent block leaves no orphan wrapper', () => {
    const out = renderRestoredWorkSection({ critique: 'x' });
    expect(out.startsWith('<restored_work>\n')).toBe(true);
    expect(out.endsWith('\n</restored_work>')).toBe(true);
  });

  it('says no critique was recorded when there is none', () => {
    const out = renderRestoredWorkSection({ stat: { files: 1, insertions: 2, deletions: 0 } });
    expect(out).toContain('1 file, +2 -0 lines');
    expect(out).toContain('No critique of them was recorded');
    expect(out).not.toContain('The latest feedback');
  });
});

describe('empty-block prefaces', () => {
  it('render nothing at all when the body is absent', () => {
    expect(renderRetryFeedbackSection(undefined)).toBe('');
    expect(renderRetryFeedbackSection('  ')).toBe('');
    expect(renderPriorCriteriaVerdictsSection('')).toBe('');
    expect(renderPlateauDirectiveSection(false)).toBe('');
  });

  it('carry their framing inside the tag when the body is present', () => {
    expect(renderPriorCriteriaVerdictsSection('- C1: passing')).toMatch(
      /^<prior_criteria_verdicts>\n.*done-criteria already pass[\s\S]*- C1: passing\n<\/prior_criteria_verdicts>$/
    );
  });
});

describe('renderPlateauDirectiveSection', () => {
  it('states no counts or caps and keeps no warning glyph or shouting', () => {
    const out = renderPlateauDirectiveSection(true);
    expect(out.startsWith('<plateau_directive>')).toBe(true);
    expect(out).toContain('fundamentally different');
    expect(out).not.toContain('⚠');
    expect(out).not.toContain('Do NOT');
    expect(out).not.toMatch(/\d+ (rounds|attempts)/);
  });
});
