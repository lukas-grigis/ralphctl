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
import { Slug } from '@src/domain/value/slug.ts';

/** Every answer the wizard collects — the confirm step's payload. */
interface Draft {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly repoPath: string;
  readonly repoName: string;
  readonly isGitRepo: boolean;
}

/** `prefill` holds answers from a later step the user stepped back from, used as prompt defaults. */
interface Prefill {
  readonly prefill?: Draft;
}

export type Step =
  | { readonly kind: 'detecting' }
  | { readonly kind: 'pick-folder' }
  | { readonly kind: 'offer'; readonly repoPath: string; readonly isGitRepo: boolean }
  | ({ readonly kind: 'name' } & Prefill)
  | ({ readonly kind: 'slug'; readonly name: string } & Prefill)
  | ({ readonly kind: 'description'; readonly name: string; readonly slug: string } & Prefill)
  | ({
      readonly kind: 'repo-path';
      readonly name: string;
      readonly slug: string;
      readonly description: string;
    } & Prefill)
  | ({
      readonly kind: 'repo-name';
      readonly name: string;
      readonly slug: string;
      readonly description: string;
      readonly repoPath: string;
    } & Prefill)
  | ({ readonly kind: 'confirm' } & Draft)
  | { readonly kind: 'saving' }
  | { readonly kind: 'error'; readonly message: string; readonly back: Step };

export type ConfirmStep = Extract<Step, { kind: 'confirm' }>;

export const carry = (prefill: Draft | undefined): Prefill => (prefill !== undefined ? { prefill } : {});

const draftOf = (s: ConfirmStep): Draft => ({
  name: s.name,
  slug: s.slug,
  description: s.description,
  repoPath: s.repoPath,
  repoName: s.repoName,
  isGitRepo: s.isGitRepo,
});

/**
 * Previous step for the current one. Used as the `esc` target so the user can fix a typo
 * without starting the wizard over. Returns `undefined` on the first step (esc cancels the
 * wizard entirely) and while saving.
 */
export const backStep = (step: Step): Step | undefined => {
  switch (step.kind) {
    case 'detecting':
    case 'pick-folder':
    case 'offer':
      return undefined;
    case 'name':
      return step.prefill && offerFor(step.prefill);
    case 'slug':
      // A new name re-derives the slug default, so the kept slug stops here.
      return { kind: 'name', ...carry(step.prefill && { ...step.prefill, name: step.name, slug: '' }) };
    case 'description':
      return { kind: 'slug', name: step.name, ...carry(step.prefill) };
    case 'repo-path':
      return { kind: 'description', name: step.name, slug: step.slug, ...carry(step.prefill) };
    case 'repo-name':
      return {
        kind: 'repo-path',
        name: step.name,
        slug: step.slug,
        description: step.description,
        ...carry(step.prefill),
      };
    case 'confirm':
      return {
        kind: 'repo-name',
        name: step.name,
        slug: step.slug,
        description: step.description,
        repoPath: step.repoPath,
        prefill: draftOf(step),
      };
    case 'saving':
      return undefined;
    case 'error':
      return step.back;
  }
};

/** Back from the details walk to the one-key offer; the folder was already checked on the way in. */
const offerFor = ({ repoPath, isGitRepo }: Pick<Draft, 'repoPath' | 'isGitRepo'>): Step => ({
  kind: 'offer',
  repoPath,
  isGitRepo,
});

type ErrorStep = Extract<Step, { kind: 'error' }>;

/** Validates the confirmed answers and persists them; a failure names the step esc returns to. */
export const saveProject = async (
  deps: Pick<AppDeps, 'projectRepo' | 'logger'>,
  s: ConfirmStep
): Promise<{ readonly kind: 'saved'; readonly project: Project } | ErrorStep> => {
  const prefill = draftOf(s);
  const atSlug: Step = { kind: 'slug', name: s.name, prefill };

  const pathResult = AbsolutePath.parse(expandHome(s.repoPath.trim()));
  if (!pathResult.ok) {
    return {
      kind: 'error',
      message: `repo path: ${pathResult.error.message}`,
      back: { kind: 'repo-path', name: s.name, slug: s.slug, description: s.description, prefill },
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
      back: {
        kind: 'repo-name',
        name: s.name,
        slug: s.slug,
        description: s.description,
        repoPath: s.repoPath,
        prefill,
      },
    };
  }

  const slugInput = s.slug.trim().length > 0 ? Slug.parse(s.slug.trim()) : undefined;
  if (slugInput !== undefined && !slugInput.ok) {
    return { kind: 'error', message: `slug: ${slugInput.error.message}`, back: atSlug };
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
    return { kind: 'error', message: error.message, back: slugTaken ? atSlug : s };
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
  return root === undefined || taken ? { kind: 'pick-folder' } : offerFor({ repoPath: root, isGitRepo: true });
};
