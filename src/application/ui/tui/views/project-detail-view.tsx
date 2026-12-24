/**
 * Project detail — info card + repository roster + per-repo health (paths + scripts). Pressing
 * `r` opens the Sprints list (scoped to the current selection); `n` opens the flow launcher.
 *
 * Opening the detail is a BROWSE — it never switches the current selection (a project switch
 * clears the sprint cursor as a side effect). Press `m` to make the viewed project current,
 * mirroring the sprint-detail view's explicit opt-in — `m` then `r` reaches the viewed
 * project's sprints.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text, useInput } from 'ink';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import { LoadErrorRow, LoadingRow } from '@src/application/ui/tui/components/async-rows.tsx';
import { ConfirmCard } from '@src/application/ui/tui/components/confirm-card.tsx';
import { type Project, removeRepository, setProjectDisplayName, updateRepository } from '@src/domain/entity/project.ts';
import type { Repository } from '@src/domain/entity/repository.ts';
import { setRepositorySetupScript, setRepositoryVerifyScript } from '@src/domain/entity/repository.ts';
import type { ProjectId } from '@src/domain/value/id/project-id.ts';
import type { RepositoryId } from '@src/domain/value/id/repository-id.ts';
import { Result } from '@src/domain/result.ts';
import { type OpenEditPromptInput, useEditField } from '@src/application/ui/tui/runtime/use-edit-field.ts';
import { editFresh } from '@src/application/ui/tui/runtime/edit-fresh.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import { glyphs } from '@src/application/ui/tui/theme/tokens.ts';
import { useIsMounted } from '@src/application/ui/tui/runtime/use-is-mounted.ts';
import { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { useAsyncLoad } from '@src/application/ui/tui/runtime/use-async-load.ts';
import type { AsyncLoadState } from '@src/application/ui/tui/runtime/use-async-load.ts';
import { useRouter, useViewProps } from '@src/application/ui/tui/runtime/router.tsx';
import {
  type OverlayApi,
  useOverlayState,
  useSessionScratch,
} from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useSelection } from '@src/application/ui/tui/runtime/selection-context.tsx';
import { useViewHints } from '@src/application/ui/tui/runtime/use-view-hints.tsx';
import { useSessionManager } from '@src/application/ui/tui/runtime/sessions-context.tsx';
import { usePromptQueue } from '@src/application/ui/tui/prompts/prompt-context.tsx';
import { useStorage } from '@src/application/ui/tui/runtime/storage-context.tsx';
import { HelpOverlay } from '@src/application/ui/tui/components/help-overlay.tsx';
import { Body } from '@src/application/ui/tui/views/project-detail-internals/field-groups.tsx';
import {
  type DetectFlowId,
  type LaunchDetectFlowCtx,
  launchDetectFlow,
} from '@src/application/ui/tui/views/project-detail-internals/launch-detect-flow.ts';

interface ProjectDetailProps extends Readonly<Record<string, unknown>> {
  readonly projectId: ProjectId;
}

type RepoFieldKey = 'name' | 'setupScript' | 'verifyScript';
export type Field =
  | { readonly kind: 'project'; readonly field: 'displayName' }
  | { readonly kind: 'repo'; readonly field: RepoFieldKey; readonly repo: Repository };

type EditTarget =
  { readonly kind: 'project' } | { readonly kind: 'repo'; readonly field: RepoFieldKey; readonly repo: Repository };

/**
 * Once the project loads, refresh the display-name label in the selection cache so the status
 * bar can show "proj: <name>" without re-loading the aggregate — but ONLY for the project that
 * is already current. Re-stamping a *different* project here would switch the selection (and
 * clear the sprint cursor) as a side effect of merely browsing its detail; the explicit `m`
 * chord is the only path that switches.
 */
const useSyncCurrentProjectLabel = (
  state: AsyncLoadState<Project, unknown>,
  selection: ReturnType<typeof useSelection>
): void => {
  const setProjectRef = React.useRef(selection.setProject);
  setProjectRef.current = selection.setProject;
  const selectionProjectIdRef = React.useRef(selection.projectId);
  selectionProjectIdRef.current = selection.projectId;
  React.useEffect(() => {
    if (state.kind !== 'ok') return;
    if (selectionProjectIdRef.current === state.value.id) {
      setProjectRef.current(state.value.id, state.value.displayName);
    }
  }, [state]);
};

interface BuildFieldEditArgs {
  readonly target: EditTarget;
  readonly project: Project;
  readonly projectRepo: ReturnType<typeof useDeps>['projectRepo'];
  readonly reload: () => void;
}

/** Build the edit-prompt config for the focused row — the project's displayName or one repo
 *  field. Takes the entity + repo port as explicit args instead of closing over them so it can
 *  live outside the component's render scope. */
const buildFieldEdit = (args: BuildFieldEditArgs): OpenEditPromptInput => {
  const { target, project, projectRepo, reload } = args;
  if (target.kind === 'project') {
    return {
      title: `Rename project "${project.displayName}"`,
      kind: 'short',
      currentValue: project.displayName,
      onSave: async (value) => {
        const saved = await editFresh(
          () => projectRepo.findById(project.id),
          (fresh) => setProjectDisplayName(fresh, value),
          (next) => projectRepo.save(next)
        );
        if (!saved.ok) return Result.error(saved.error);
        reload();
        return Result.ok(undefined);
      },
      successLabel: `${glyphs.check} renamed project`,
    };
  }
  const { repo, field } = target;
  const label = field === 'name' ? `Rename repository "${repo.name}"` : `Edit ${field} for "${repo.name}"`;
  const current =
    field === 'name' ? repo.name : field === 'setupScript' ? (repo.setupScript ?? '') : (repo.verifyScript ?? '');
  return {
    title: label,
    kind: field === 'name' ? 'short' : 'long',
    currentValue: current,
    onSave: async (value) => {
      // For optional script fields, route through the setter directly so `value === ''` explicitly *clears* the field
      // (the entity setter accepts `undefined` for clear).
      const saved = await editFresh(
        () => projectRepo.findById(project.id),
        (fresh): Result<Project, DomainError> => {
          if (field === 'name') return updateRepository(fresh, repo.id, { name: value });
          const freshRepo = fresh.repositories.find((r) => r.id === repo.id);
          if (freshRepo === undefined) {
            return Result.error(new NotFoundError({ entity: 'repository', id: String(repo.id) }));
          }
          const updatedRepo =
            field === 'setupScript'
              ? setRepositorySetupScript(freshRepo, value.length === 0 ? undefined : value)
              : setRepositoryVerifyScript(freshRepo, value.length === 0 ? undefined : value);
          if (!updatedRepo.ok) return Result.error(updatedRepo.error);
          const nextRepos = fresh.repositories.map((r) => (r.id === repo.id ? updatedRepo.value : r));
          return Result.ok({ ...fresh, repositories: nextRepos });
        },
        (next) => projectRepo.save(next)
      );
      if (!saved.ok) return Result.error(saved.error);
      reload();
      return Result.ok(undefined);
    },
    successLabel: `${glyphs.check} updated ${field}`,
  };
};

interface ProjectDetailShortcutArgs extends LaunchDetectFlowCtx {
  /** Held from the key press until the launch settles, so a second press can't queue a second question. */
  readonly launchInFlightRef: React.RefObject<boolean>;
  readonly ui: OverlayApi;
  readonly selection: ReturnType<typeof useSelection>;
  readonly edit: ReturnType<typeof useEditField>;
  readonly project: Project | undefined;
  readonly focused: Field | undefined;
  readonly fieldsLength: number;
  readonly confirmRemove: Repository | undefined;
  readonly setCursorIdx: React.Dispatch<React.SetStateAction<number>>;
  readonly setConfirmRemove: (repo: Repository | undefined) => void;
  readonly reload: () => void;
}

/**
 * Keymap hook for the project-detail view — encapsulates every `useInput` chord (add repo, mark
 * current, edit field, flat-cursor navigation, per-repo CRUD + detect flows, sprints shortcut)
 * so the orchestrator only has to wire state and setters. Mirrors `useSprintDetailShortcuts` on
 * the sibling sprint-detail view. Extends {@link LaunchDetectFlowCtx} — `args` doubles as that
 * context for the two detect-flow chords, so no separate object needs assembling.
 */
const useProjectDetailShortcuts = (args: ProjectDetailShortcutArgs): void => {
  const { deps, router, ui, selection, edit, project, focused, reload } = args;

  const handleEdit = (): void => {
    if (project === undefined || focused === undefined) return;
    args.setFeedback(undefined);
    const target: EditTarget =
      focused.kind === 'project' ? { kind: 'project' } : { kind: 'repo', field: focused.field, repo: focused.repo };
    const cfg = buildFieldEdit({ target, project, projectRepo: deps.projectRepo, reload });
    void edit.openEditPrompt(cfg);
  };

  // Explicit "make this project current" — the deliberate counterpart to the browse-only open.
  // No-op if already current so re-pressing doesn't churn feedback.
  const markCurrent = (target: Project): void => {
    if (selection.projectId === target.id) return;
    selection.setProject(target.id, target.displayName);
    args.setFeedback(`${glyphs.check} now on ${target.displayName}`);
  };

  // One lookup per action group instead of a separate branch per chord. `rootActions` covers the
  // two project-scoped chords (add repo / mark current); `repoActions` covers the three
  // repo-scoped ones (remove / detect scripts / detect skills).
  const rootActions: Readonly<Record<'a' | 'm', (p: Project) => void>> = {
    a: (p) => router.push({ id: 'add-repository', props: { projectId: p.id } }),
    m: markCurrent,
  };
  const detect = async (flowId: DetectFlowId, repo: Repository): Promise<void> => {
    if (args.launchInFlightRef.current) return;
    args.launchInFlightRef.current = true;
    try {
      await launchDetectFlow(args, project, flowId, repo);
    } finally {
      args.launchInFlightRef.current = false;
    }
  };
  const repoActions: Readonly<Record<'d' | 'c' | 't', (repo: Repository) => void>> = {
    d: (repo) => args.setConfirmRemove(repo),
    c: (repo) => void detect('detect-scripts', repo),
    t: (repo) => void detect('detect-skills', repo),
  };

  useInput((input, key) => {
    if (ui.modalOpen || args.confirmRemove !== undefined || project === undefined) return;
    if (input in rootActions) {
      rootActions[input as 'a' | 'm'](project);
      return;
    }
    if (input === 'e' || key.return) {
      handleEdit();
      return;
    }
    if (key.downArrow || input === 'j') {
      args.setCursorIdx((c) => Math.min(Math.max(0, args.fieldsLength - 1), c + 1));
      return;
    }
    if (key.upArrow || input === 'k') {
      args.setCursorIdx((c) => Math.max(0, c - 1));
      return;
    }
    // Repo-scoped chords look up their handler in `repoActions` instead of repeating the "is a
    // repo row focused" guard for each chord.
    if (focused?.kind === 'repo' && input in repoActions) {
      repoActions[input as 'd' | 'c' | 't'](focused.repo);
      return;
    }
    if (input === 'r') {
      // Plain navigation: the Sprints list scopes to the current selection (press
      // `m` first to scope it to the viewed project).
      router.push({ id: 'sprints' });
    }
  });
};

/**
 * Flat field cursor — every editable row gets one stable index. Top-to-bottom order matches
 * the rendered card layout: project displayName first, then each repo's name / setup / verify
 * in turn. The cursor advances through the same array the renderer walks. Takes `project`
 * itself (not a derived array) so callers don't have to worry about a fresh reference per render.
 */
const useProjectFields = (project: Project | undefined): readonly Field[] =>
  useMemo<readonly Field[]>(() => {
    if (project === undefined) return [];
    return [
      { kind: 'project', field: 'displayName' },
      ...project.repositories.flatMap((r): readonly Field[] => [
        { kind: 'repo', field: 'name', repo: r },
        { kind: 'repo', field: 'setupScript', repo: r },
        { kind: 'repo', field: 'verifyScript', repo: r },
      ]),
    ];
  }, [project]);

interface RemoveRepoConfirmedArgs {
  readonly project: Project | undefined;
  readonly projectRepo: ReturnType<typeof useDeps>['projectRepo'];
  readonly mountedRef: ReturnType<typeof useIsMounted>;
  readonly setFeedback: (message: string | undefined) => void;
  readonly setConfirmRemove: (repo: Repository | undefined) => void;
  readonly reload: () => void;
}

/** `ConfirmCard`'s Yes/No answer for the pending repo removal. Dismisses the overlay
 *  unconditionally, then — only on a Yes with a project still loaded — persists the removal. */
const handleRemoveConfirmed = async (
  args: RemoveRepoConfirmedArgs,
  target: Repository,
  confirmed: boolean
): Promise<void> => {
  args.setConfirmRemove(undefined);
  if (!confirmed || args.project === undefined) return;
  const removeResult = await removeRepoFromProject(args.project, target.id, args.projectRepo);
  if (!removeResult.ok) {
    if (args.mountedRef.current) args.setFeedback(`${glyphs.cross} ${removeResult.error}`);
    return;
  }
  if (!args.mountedRef.current) return;
  args.setFeedback(`${glyphs.check} removed ${target.name}`);
  args.reload();
};

interface ProjectDetailHintsArgs {
  readonly project: Project | undefined;
  readonly selectionProjectId: ProjectId | undefined;
  readonly focused: Field | undefined;
}

/**
 * Hints share one source of truth with their handlers. The view drives a flat field cursor
 * (`↑/↓` / `j/k`) and edits the focused row (`e` / `↵`), plus the per-repo CRUD chords. `edit`
 * gates on there being an editable focused row, so the footer never advertises a no-op edit on an
 * empty field list. `d`/`c`/`t` act on the focused repo; the project's own chords (`m`/`a`/`r`) are
 * always live but only listed on the project row, so either strip fits one 80-column line uncut.
 */
const useProjectDetailHints = ({ project, selectionProjectId, focused }: ProjectDetailHintsArgs): void => {
  const focusedRepo = focused?.kind === 'repo';
  useViewHints([
    { keys: '↑/↓', label: 'move' },
    { keys: '↵/e', label: 'edit', enabledWhen: focused !== undefined },
    // Surface the `m` chord only while the viewed project is not already current — once they
    // match the action is a no-op and the hint adds noise (mirrors sprint-detail).
    {
      keys: 'm',
      label: 'current',
      enabledWhen: project !== undefined && selectionProjectId !== project.id && !focusedRepo,
    },
    { keys: 'a', label: 'add repo', enabledWhen: !focusedRepo },
    { keys: 'r', label: 'sprints', enabledWhen: !focusedRepo },
    { keys: 'd', label: 'remove', enabledWhen: focusedRepo },
    { keys: 'c', label: 'detect scripts', enabledWhen: focusedRepo },
    { keys: 't', label: 'detect skills', enabledWhen: focusedRepo },
  ]);
};

interface DetailContentProps {
  readonly helpOpen: boolean;
  readonly state: AsyncLoadState<Project, unknown>;
  readonly confirmRemove: Repository | undefined;
  readonly onRemoveSubmit: (repo: Repository, value: boolean) => void;
  readonly onRemoveCancel: () => void;
  readonly focused: Field | undefined;
}

/** The view's single content slot — help overlay, load states, the remove-repo confirm, or the
 *  loaded project body, in that priority order. Pulled out of the orchestrator so the component
 *  itself only wires state and handlers. */
const DetailContent = ({
  helpOpen,
  state,
  confirmRemove,
  onRemoveSubmit,
  onRemoveCancel,
  focused,
}: DetailContentProps): React.JSX.Element => {
  if (helpOpen) return <HelpOverlay />;
  if (state.kind === 'loading' || state.kind === 'idle') return <LoadingRow label="Loading…" />;
  if (state.kind === 'error') return <LoadErrorRow message="Failed to load project." />;
  if (confirmRemove !== undefined) {
    return (
      <ConfirmCard
        title={
          <Text>
            Remove repository <Text bold>{confirmRemove.name}</Text> from this project?
          </Text>
        }
        body={<Text dimColor>Files on disk are not touched.</Text>}
        message="Remove?"
        onSubmit={(value) => onRemoveSubmit(confirmRemove, value)}
        onCancel={onRemoveCancel}
      />
    );
  }
  return <Body project={state.value} focused={focused} />;
};

export const ProjectDetailView = (): React.JSX.Element => {
  const deps = useDeps();
  const router = useRouter();
  const ui = useOverlayState();
  const { projectId } = useViewProps<ProjectDetailProps>();
  const sessions = useSessionManager();
  const queue = usePromptQueue();
  const storage = useStorage();
  const edit = useEditField();

  const { state, reload } = useAsyncLoad<Project>(async () => {
    const r = await deps.projectRepo.findById(projectId);
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  }, [projectId]);

  const selection = useSelection();
  useSyncCurrentProjectLabel(state, selection);

  const [cursorIdx, setCursorIdx] = useState(0);
  const [confirmRemove, setConfirmRemove] = useState<Repository | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | undefined>(undefined);

  // Mounted-ref guard for the async remove-repo handler: dismissing the confirm overlay unblocks the
  // router, so the operator can navigate away (unmounting this view) before the awaited save resolves.
  // The guard skips the post-await view-local writes (setFeedback / reload) so they never fire into an
  // unmounted tree.
  const mountedRef = useIsMounted();
  const scratch = useSessionScratch();
  const launchInFlightRef = useRef(false);

  const project = state.kind === 'ok' ? state.value : undefined;

  const fields = useProjectFields(project);
  const focused = fields[Math.min(cursorIdx, Math.max(0, fields.length - 1))];

  useProjectDetailHints({ project, selectionProjectId: selection.projectId, focused });

  // Reset only on a projectId change — reload() after a save or remove must keep the operator's row.
  useEffect(() => {
    setCursorIdx(0);
  }, [projectId]);

  useProjectDetailShortcuts({
    deps,
    router,
    ui,
    queue,
    storage,
    sessions,
    selection,
    edit,
    project,
    focused,
    fieldsLength: fields.length,
    confirmRemove,
    setCursorIdx,
    setConfirmRemove,
    setFeedback,
    scratch,
    launchInFlightRef,
    mountedRef,
    reload,
  });

  const shownFeedback = feedback ?? edit.feedback;
  const removeCtx: RemoveRepoConfirmedArgs = {
    project,
    projectRepo: deps.projectRepo,
    mountedRef,
    setFeedback,
    setConfirmRemove,
    reload,
  };

  return (
    <ViewShell
      title="Project"
      subtitle={state.kind === 'ok' ? state.value.displayName : 'loading'}
      suppressScrollArrows={state.kind === 'ok'}
      {...(shownFeedback !== undefined ? { feedback: shownFeedback } : {})}
    >
      <DetailContent
        helpOpen={ui.helpOpen}
        state={state}
        confirmRemove={confirmRemove}
        onRemoveSubmit={(repo, value) => void handleRemoveConfirmed(removeCtx, repo, value)}
        onRemoveCancel={() => setConfirmRemove(undefined)}
        focused={focused}
      />
    </ViewShell>
  );
};

const removeRepoFromProject = async (
  project: Project,
  repoId: RepositoryId,
  projectRepo: ReturnType<typeof useDeps>['projectRepo']
): Promise<{ ok: true } | { ok: false; error: string }> => {
  const saved = await editFresh(
    () => projectRepo.findById(project.id),
    (fresh) => removeRepository(fresh, repoId),
    (next) => projectRepo.save(next)
  );
  return saved.ok ? { ok: true } : { ok: false, error: saved.error.message };
};
