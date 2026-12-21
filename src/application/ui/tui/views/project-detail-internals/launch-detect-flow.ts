import type { Project } from '@src/domain/entity/project.ts';
import type { Repository } from '@src/domain/entity/repository.ts';
import { flowRegistry } from '@src/application/registry.ts';
import { launchFlow } from '@src/application/ui/shared/launcher.ts';
import { loadAppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';
import { createInkInteractivePrompt } from '@src/application/ui/tui/prompts/ink-interactive-prompt.ts';
import type { usePromptQueue } from '@src/application/ui/tui/prompts/prompt-context.tsx';
import type { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { openFlowSession } from '@src/application/ui/tui/runtime/open-flow-session.ts';
import type { useRouter } from '@src/application/ui/tui/runtime/router.tsx';
import { getRunInTerminal } from '@src/application/ui/tui/runtime/run-in-terminal.ts';
import type { useSessionManager } from '@src/application/ui/tui/runtime/sessions-context.tsx';
import type { useStorage } from '@src/application/ui/tui/runtime/storage-context.tsx';
import type { SessionScratchApi } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import type { useIsMounted } from '@src/application/ui/tui/runtime/use-is-mounted.ts';
import { glyphs } from '@src/application/ui/tui/theme/tokens.ts';
import { runCustomizePicker } from '@src/application/ui/tui/views/flows-customize-picker.ts';
import { buildLaunchExtras } from '@src/application/ui/tui/views/flows-launch-extras.ts';

export interface LaunchDetectFlowCtx {
  readonly deps: ReturnType<typeof useDeps>;
  readonly queue: ReturnType<typeof usePromptQueue>;
  readonly storage: ReturnType<typeof useStorage>;
  readonly sessions: ReturnType<typeof useSessionManager>;
  readonly router: ReturnType<typeof useRouter>;
  readonly mountedRef: ReturnType<typeof useIsMounted>;
  readonly setFeedback: (message: string | undefined) => void;
  readonly scratch: SessionScratchApi;
}

export type DetectFlowId = 'detect-scripts' | 'detect-skills';

/**
 * Launch the `detect-scripts` / `detect-skills` one-shot flow scoped to a single repository, behind
 * the same Start / Customize / Cancel question the Flows menu asks. The operator can navigate away
 * while the launcher resolves — the mounted-ref guard skips the view-local writes (setFeedback /
 * session open) so neither fires into an unmounted tree.
 */
export const launchDetectFlow = async (
  ctx: LaunchDetectFlowCtx,
  project: Project | undefined,
  flowId: DetectFlowId,
  target: Repository
): Promise<void> => {
  const { deps, queue, storage, sessions, router, mountedRef, setFeedback } = ctx;
  const entry = flowRegistry.find((e) => e.manifest.id === flowId);
  if (project === undefined || entry === undefined) return;
  setFeedback(undefined);
  const snapshot = await loadAppStateSnapshot(deps, { projectId: project.id });
  const freshSettings = await deps.settingsRepo.load();
  const settings = freshSettings.ok ? freshSettings.value : deps.settings;
  if (!mountedRef.current) return;
  const interactive = createInkInteractivePrompt(queue, deps.eventBus);
  const picker = await runCustomizePicker({
    interactive,
    flowId,
    flowTitle: `${entry.manifest.title} in ${target.name}`,
    settings,
    availableModelsFor: deps.availableModelsFor,
  });
  if (picker.kind === 'cancel' || !mountedRef.current) return;
  const result = await launchFlow(
    { app: deps, interactive, storage, runInTerminal: getRunInTerminal() },
    flowId,
    snapshot,
    buildLaunchExtras(picker, entry, target.id, ctx.scratch, settings)
  );
  if (!mountedRef.current) return;
  if (!result.ok) {
    setFeedback(`${glyphs.cross} ${result.reason}`);
    return;
  }
  openFlowSession({ sessions, router }, result, flowId);
};
