import type { Repository } from '@src/domain/entity/repository.ts';
import type { Task } from '@src/domain/entity/task.ts';

/** The repositories a sprint's tasks name; all of them while it has no tasks, none when every named one is gone. */
export const affectedRepositories = (
  repositories: readonly Repository[],
  tasks: readonly Task[]
): readonly Repository[] => {
  if (tasks.length === 0) return repositories;
  const touched = new Set(tasks.map((t) => String(t.repositoryId)));
  return repositories.filter((r) => touched.has(String(r.id)));
};
