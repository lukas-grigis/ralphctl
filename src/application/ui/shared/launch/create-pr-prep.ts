import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { resolvePrBranches } from '@src/application/flows/create-pr/head-branch.ts';
import { affectedRepositories } from '@src/application/ui/shared/launch/affected-repositories.ts';
import type { Project } from '@src/domain/entity/project.ts';
import type { Repository } from '@src/domain/entity/repository.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import { gitGetCurrentBranch } from '@src/integration/io/git-operations.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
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
      /** The pull request the sprint already has. */
      readonly pullRequestUrl?: string;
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

/** All of the project's repositories when the tasks only name ones it no longer has. */
const candidateRepositories = (project: Project, tasks: readonly Task[]): readonly Repository[] => {
  const affected = affectedRepositories(project.repositories, tasks);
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

  const candidates = candidateRepositories(project.value, tasks.value);
  const repository = candidates.length === 1 ? candidates[0] : candidates.find((r) => r.id === repositoryId);
  if (repository === undefined) {
    return candidates.length === 0
      ? failed('Project has no repositories — add one first.')
      : { kind: 'choose-repository', repositories: candidates };
  }

  const branches = await resolvePrBranches(deps.gitRunner, { cwd: repository.path, sprint: sprint.value, stored });
  if (!branches.ok) return failed(branches.error.message);
  const { pullRequestUrl } = execution.value;
  return {
    kind: 'ready',
    sprintId,
    repository,
    branch: branches.value.head,
    base: branches.value.base,
    ...(pullRequestUrl !== null ? { pullRequestUrl } : {}),
  };
};

/** Shared by a checkout, its subfolders and its linked worktrees; undefined when git can't read the path. */
const gitDirOf = async (gitRunner: GitRunner, path: AbsolutePath): Promise<string | undefined> => {
  const asked = await gitRunner.run(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return asked.ok && asked.value.exitCode === 0 ? asked.value.stdout.trim() : undefined;
};

/**
 * Why a pull request must not open from `cwd`: none of the sprint's tasks are in that repository, so it
 * would carry somebody else's work. A checked-out sprint branch is proof enough and skips the question.
 */
export const refuseUntouchedRepository = async (
  deps: PrepDeps,
  sprintId: SprintId,
  cwd: AbsolutePath
): Promise<string | undefined> => {
  const execution = await deps.sprintExecutionRepo.findById(sprintId);
  const sprint = await deps.sprintRepo.findById(sprintId);
  // The flow loads both again and reports what is wrong with them.
  if (!execution.ok || !sprint.ok || execution.value.branch === null) return undefined;
  const here = await gitDirOf(deps.gitRunner, cwd);
  if (here === undefined) return undefined;
  const current = await gitGetCurrentBranch(deps.gitRunner, cwd);
  if (current.ok && current.value === execution.value.branch) return undefined;

  const project = await deps.projectRepo.findById(sprint.value.projectId);
  if (!project.ok) return project.error instanceof NotFoundError ? undefined : project.error.message;
  const tasks = await deps.taskRepo.findBySprintId(sprintId);
  if (!tasks.ok) return tasks.error.message;

  const candidates = candidateRepositories(project.value, tasks.value);
  const dirs = await Promise.all(candidates.map((r) => gitDirOf(deps.gitRunner, r.path)));
  if (candidates.length === 0 || dirs.includes(here)) return undefined;
  const flags = candidates.map((r) => `\`--cwd ${String(r.path)}\``).join(' or ');
  return `None of this sprint's tasks are in ${String(cwd)}, so nothing was pushed. Run it again with ${flags}.`;
};
