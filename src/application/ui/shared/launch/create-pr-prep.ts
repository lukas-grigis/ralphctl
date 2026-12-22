import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { resolvePrBranches } from '@src/application/flows/create-pr/head-branch.ts';
import type { Project } from '@src/domain/entity/project.ts';
import type { Repository } from '@src/domain/entity/repository.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { ProjectId } from '@src/domain/value/id/project-id.ts';
import type { RepositoryId } from '@src/domain/value/id/repository-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';

export type CreatePrPrep =
  | { readonly kind: 'choose-repository'; readonly repositories: readonly Repository[] }
  | {
      readonly kind: 'ready';
      readonly sprintId: SprintId;
      readonly repository: Repository;
      readonly branch: string;
      readonly base: string;
    }
  | { readonly kind: 'error'; readonly message: string };

export interface CreatePrPrepInput {
  readonly projectId: ProjectId | undefined;
  readonly sprintId: SprintId | undefined;
  /** The operator's answer to `choose-repository`. */
  readonly repositoryId: RepositoryId | undefined;
}

type PrepDeps = Pick<AppDeps, 'projectRepo' | 'sprintRepo' | 'sprintExecutionRepo' | 'taskRepo' | 'gitRunner'>;

const failed = (message: string): CreatePrPrep => ({ kind: 'error', message });

/** Repositories the sprint's tasks name; all of them when no task points at one the project still has. */
const affectedRepositories = (project: Project, tasks: readonly Task[]): readonly Repository[] => {
  const touched = new Set(tasks.map((t) => String(t.repositoryId)));
  const affected = project.repositories.filter((r) => touched.has(String(r.id)));
  return affected.length > 0 ? affected : project.repositories;
};

/**
 * What the Create PR confirm card shows: the repository the sprint worked in, the branch the pull
 * request opens from and origin's default branch as its base. Several repositories come back as a
 * question, because guessing one would open a pull request without the sprint's work in it.
 */
export const prepareCreatePr = async (deps: PrepDeps, input: CreatePrPrepInput): Promise<CreatePrPrep> => {
  const { projectId, sprintId, repositoryId } = input;
  if (projectId === undefined || sprintId === undefined) return failed('No project or sprint selected.');

  const project = await deps.projectRepo.findById(projectId);
  if (!project.ok) return failed(project.error.message);
  const execution = await deps.sprintExecutionRepo.findById(sprintId);
  if (!execution.ok) return failed(execution.error.message);
  const stored = execution.value.branch;
  if (stored === null) return failed('Sprint has no branch — implement at least one task first.');
  const sprint = await deps.sprintRepo.findById(sprintId);
  if (!sprint.ok) return failed(sprint.error.message);
  const tasks = await deps.taskRepo.findBySprintId(sprintId);
  if (!tasks.ok) return failed(tasks.error.message);

  const candidates = affectedRepositories(project.value, tasks.value);
  const repository = candidates.length === 1 ? candidates[0] : candidates.find((r) => r.id === repositoryId);
  if (repository === undefined) {
    return candidates.length === 0
      ? failed('Project has no repositories — add one first.')
      : { kind: 'choose-repository', repositories: candidates };
  }

  const branches = await resolvePrBranches(deps.gitRunner, { cwd: repository.path, sprint: sprint.value, stored });
  if (!branches.ok) return failed(branches.error.message);
  return { kind: 'ready', sprintId, repository, branch: branches.value.head, base: branches.value.base };
};
