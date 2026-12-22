import { describe, expect, it } from 'vitest';
import { affectedRepositories } from '@src/application/ui/shared/launch/affected-repositories.ts';
import { makeRepository, makeTodoTask, repositoryId } from '@tests/fixtures/domain.ts';

const API = makeRepository({ id: repositoryId('01900000-0000-7000-8000-0000000000a1'), slug: 'api' });
const WEB = makeRepository({ id: repositoryId('01900000-0000-7000-8000-0000000000a2'), slug: 'web' });

describe('affectedRepositories', () => {
  it('keeps the repositories the tasks name, in project order', () => {
    const tasks = [makeTodoTask({ repositoryId: WEB.id }), makeTodoTask({ repositoryId: WEB.id })];
    expect(affectedRepositories([API, WEB], tasks)).toEqual([WEB]);
  });

  it('keeps all of them while the sprint has no tasks', () => {
    expect(affectedRepositories([API, WEB], [])).toEqual([API, WEB]);
  });

  it('is empty when the tasks only name repositories the project no longer has', () => {
    expect(affectedRepositories([API], [makeTodoTask({ repositoryId: WEB.id })])).toEqual([]);
  });
});
