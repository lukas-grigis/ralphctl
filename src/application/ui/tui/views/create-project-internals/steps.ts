/** The create-project wizard's steps, their back targets, and the save: everything about it that is not rendering. */

import { basename } from 'node:path';
import { expandHome } from '@src/application/ui/tui/runtime/expand-home.ts';
import { findGitRoot } from '@src/application/ui/tui/runtime/find-git-root.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { createProjectUseCase } from '@src/business/project/create-project.ts';
import type { Project } from '@src/domain/entity/project.ts';
import { createRepository } from '@src/domain/entity/repository.ts';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { ConflictError } from '@src/domain/value/error/conflict-error.ts';
import { toKebabCase } from '@src/domain/value/kebab-case.ts';
import { Slug } from '@src/domain/value/slug.ts';

/**
 * Every answer, submitted or not: each step carries the whole draft, so going back never loses one.
 * A blank slug follows the name and a blank repo name follows the folder.
 */
export interface Draft {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly repoPath: string;
  readonly repoName: string;
  readonly isGitRepo: boolean;
}

const DETAIL_STEPS = ['name', 'slug', 'description', 'repo-path', 'repo-name', 'confirm'] as const;
type DetailKind = (typeof DETAIL_STEPS)[number];

export interface DetailStep {
  readonly kind: DetailKind;
  readonly draft: Draft;
}

export type Step =
  | { readonly kind: 'detecting' }
  | { readonly kind: 'pick-folder' }
  /** `kept` holds the details typed before the user came back here; "Change name and details" resumes them. */
  | { readonly kind: 'offer'; readonly repoPath: string; readonly isGitRepo: boolean; readonly kept?: Draft }
  | DetailStep
  | { readonly kind: 'saving' }
  | { readonly kind: 'error'; readonly message: string; readonly back: Step };

/** What `esc` returns to with everything in `step` kept, or `undefined` where `esc` leaves the wizard. */
export const backStep = (step: Step): Step | undefined => {
  switch (step.kind) {
    case 'detecting':
    case 'pick-folder':
    case 'offer':
    case 'saving':
      return undefined;
    case 'error':
      return step.back;
    default: {
      const { kind, draft } = step;
      const previous = DETAIL_STEPS[DETAIL_STEPS.indexOf(kind) - 1];
      return previous === undefined
        ? { kind: 'offer', repoPath: draft.repoPath, isGitRepo: draft.isGitRepo, kept: draft }
        : { kind: previous, draft };
    }
  }
};

/** A slug equal to the default is stored blank, so it keeps following the name. */
export const withSlug = (draft: Draft, value: string): Draft => ({
  ...draft,
  slug: value.trim() === toKebabCase(draft.name) ? '' : value,
});

/** A repo name only applies to the folder it was typed for. */
export const withRepoPath = (draft: Draft, repoPath: string, isGitRepo: boolean): Draft => ({
  ...draft,
  repoPath,
  isGitRepo,
  repoName: repoPath === draft.repoPath ? draft.repoName : '',
});

type ErrorStep = Extract<Step, { kind: 'error' }>;

/** Validates the confirmed answers and persists them; a failure names the step esc returns to. */
export const saveProject = async (
  deps: Pick<AppDeps, 'projectRepo' | 'logger'>,
  s: Draft
): Promise<{ readonly kind: 'saved'; readonly project: Project } | ErrorStep> => {
  const backTo = (kind: DetailKind): Step => ({ kind, draft: s });

  const pathResult = AbsolutePath.parse(expandHome(s.repoPath.trim()));
  if (!pathResult.ok) {
    return {
      kind: 'error',
      message: `repo path: ${pathResult.error.message}`,
      back: backTo('repo-path'),
    };
  }

  const repoNameTrim = s.repoName.trim();
  const repoResult = createRepository({
    path: pathResult.value,
    ...(repoNameTrim.length > 0 ? { name: repoNameTrim } : {}),
  });
  if (!repoResult.ok) {
    return {
      kind: 'error',
      message: `repo: ${repoResult.error.message}`,
      back: backTo('repo-name'),
    };
  }

  const slugInput = s.slug.trim().length > 0 ? Slug.parse(s.slug.trim()) : undefined;
  if (slugInput !== undefined && !slugInput.ok) {
    return { kind: 'error', message: `slug: ${slugInput.error.message}`, back: backTo('slug') };
  }

  const projectResult = await createProjectUseCase({
    input: {
      displayName: s.name.trim(),
      ...(slugInput !== undefined && slugInput.ok ? { slug: slugInput.value } : {}),
      ...(s.description.trim().length > 0 ? { description: s.description.trim() } : {}),
      repositories: [repoResult.value],
    },
    projectRepo: deps.projectRepo,
    logger: deps.logger,
  });
  if (!projectResult.ok) {
    const error = projectResult.error;
    const slugTaken = error instanceof ConflictError && error.field === 'slug';
    // A failure tied to no single answer (storage) returns to confirm, so a retry is one key.
    return { kind: 'error', message: error.message, back: backTo(slugTaken ? 'slug' : 'confirm') };
  }
  return { kind: 'saved', project: projectResult.value };
};

/** The draft a repository gives us for free: everything is named after its folder. */
export const draftFromFolder = (repoPath: string, isGitRepo: boolean): Draft => {
  const name = basename(expandHome(repoPath));
  return { name, slug: '', description: '', repoPath, repoName: name, isGitRepo };
};

/** Offers the repository ralphctl was started in, unless a project already holds it. */
export const firstStep = async (projectRepo: Pick<AppDeps['projectRepo'], 'list'>): Promise<Step> => {
  const [root, projects] = await Promise.all([findGitRoot(process.cwd()), projectRepo.list()]);
  const taken = projects.ok && projects.value.some((p) => p.repositories.some((r) => String(r.path) === root));
  return root === undefined || taken ? { kind: 'pick-folder' } : { kind: 'offer', repoPath: root, isGitRepo: true };
};
