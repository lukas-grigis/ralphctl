/**
 * Create-project view — from a repository to a saved {@link Project} in one keystroke.
 *
 *   1. The git repository ralphctl was started in (or a picked folder) is offered as the project, named after its folder.
 *   2. ↵ saves it. "Change name and details" walks name → slug → description → path → repo name → confirm instead,
 *      prefilled with the same values.
 *
 * On a failure, esc returns to the step the error points at (confirm for storage), answers kept. Prompts render inline
 * rather than through the prompt queue: this view is a sequence of prompts and nothing competes for the keyboard.
 */

import React, { useEffect, useState } from 'react';
import { Box, Text } from 'ink';
import { basename } from 'node:path';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { Spinner } from '@src/application/ui/tui/components/spinner.tsx';
import { usePromptInput } from '@src/application/ui/tui/prompts/use-prompt-input.ts';
import { TextPrompt } from '@src/application/ui/tui/prompts/text-prompt.tsx';
import { ConfirmPrompt } from '@src/application/ui/tui/prompts/confirm-prompt.tsx';
import { SelectPrompt } from '@src/application/ui/tui/prompts/select-prompt.tsx';
import { PathPickerPrompt } from '@src/application/ui/tui/prompts/path-picker-prompt.tsx';
import { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { isGitRoot } from '@src/application/ui/tui/runtime/find-git-root.ts';
import { expandHome } from '@src/application/ui/tui/runtime/expand-home.ts';
import { useRouter } from '@src/application/ui/tui/runtime/router.tsx';
import { useSelection } from '@src/application/ui/tui/runtime/selection-context.tsx';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { Choice } from '@src/business/interactive/prompt.ts';
import {
  backStep,
  carry,
  draftFromFolder,
  firstStep,
  saveProject,
  type ConfirmStep,
  type Step,
} from '@src/application/ui/tui/views/create-project-internals/steps.ts';
import { toKebabCase } from '@src/domain/value/kebab-case.ts';

export const CreateProjectView = (): React.JSX.Element => {
  const deps = useDeps();
  const router = useRouter();
  const selection = useSelection();
  const ui = useOverlayState();
  const [step, setStep] = useState<Step>({ kind: 'detecting' });

  const { projectRepo } = deps;
  useEffect(() => {
    let cancelled = false;
    void firstStep(projectRepo).then((next) => {
      if (!cancelled) setStep(next);
    });
    return (): void => {
      cancelled = true;
    };
  }, [projectRepo]);

  // The wizard owns input focus end-to-end; suspend global keybindings so `n`/`s`/etc don't
  // hijack characters the user is typing into the prompt.
  const claimPrompt = ui.claimPrompt;
  useEffect(() => claimPrompt(), [claimPrompt]);

  // On a first run this view is the stack's root, where a pop goes nowhere.
  const cancel = (): void => (router.stack.length > 1 ? router.pop() : router.reset({ id: 'home' }));

  const submit = async (s: ConfirmStep): Promise<void> => {
    setStep({ kind: 'saving' });
    const outcome = await saveProject(deps, s);
    if (outcome.kind === 'error') {
      setStep(outcome);
      return;
    }
    selection.setProject(outcome.project.id, outcome.project.displayName);
    router.reset({ id: 'home' });
  };

  return (
    <ViewShell title="Create project" subtitle="point ralphctl at the code you want to work on">
      <Box flexDirection="column">
        <StepView step={step} onChange={setStep} onCancel={cancel} onSubmit={submit} />
      </Box>
    </ViewShell>
  );
};

interface StepViewProps {
  readonly step: Step;
  readonly onChange: (next: Step) => void;
  readonly onCancel: () => void;
  readonly onSubmit: (s: ConfirmStep) => Promise<void>;
}

const renderPickFolderStep = (onChange: StepViewProps['onChange'], cancelOrBack: () => void): React.JSX.Element => (
  <PathPickerPrompt
    key="pick-folder"
    message="Which repository do you want to work on?"
    onSubmit={(value) => {
      void isGitRoot(expandHome(value.trim())).then((isGitRepo) =>
        onChange({ kind: 'offer', repoPath: value, isGitRepo })
      );
    }}
    onCancel={cancelOrBack}
  />
);

type OfferAnswer = 'use' | 'other' | 'details';

const renderOfferStep = (
  step: Extract<Step, { kind: 'offer' }>,
  onChange: StepViewProps['onChange'],
  onSubmit: StepViewProps['onSubmit'],
  onCancel: () => void
): React.JSX.Element => {
  const draft = draftFromFolder(step.repoPath, step.isGitRepo);
  const options: ReadonlyArray<Choice<OfferAnswer>> = [
    { label: `Yes, set up ${draft.name}`, value: 'use' },
    { label: 'Choose another folder', value: 'other' },
    { label: 'Change name and details', value: 'details' },
  ];
  return (
    <Box flexDirection="column">
      <Card title={draft.name} tone="primary">
        <Box flexDirection="column" paddingX={spacing.indent}>
          <Text dimColor>{expandHome(step.repoPath)}</Text>
          {!step.isGitRepo && (
            <Text color={inkColors.warning}>
              {glyphs.warningGlyph} Not a git repository yet. Run `git init` there first: ralphctl commits each finished
              task.
            </Text>
          )}
        </Box>
      </Card>
      <Box marginTop={spacing.section}>
        <SelectPrompt
          key="offer"
          message="Work on this repository?"
          options={options}
          onSubmit={(answer) => {
            if (answer === 'use') void onSubmit({ kind: 'confirm', ...draft });
            else if (answer === 'other') onChange({ kind: 'pick-folder' });
            else onChange({ kind: 'name', prefill: draft });
          }}
          onCancel={onCancel}
        />
      </Box>
    </Box>
  );
};

const renderNameStep = (
  step: Extract<Step, { kind: 'name' }>,
  onChange: StepViewProps['onChange'],
  cancelOrBack: () => void
): React.JSX.Element => (
  <TextPrompt
    key="name"
    message="Project display name"
    initial={step.prefill?.name ?? ''}
    onSubmit={(value) => {
      const trimmed = value.trim();
      if (trimmed.length === 0) return;
      onChange({ kind: 'slug', name: trimmed, ...carry(step.prefill) });
    }}
    onCancel={cancelOrBack}
  />
);

const renderSlugStep = (
  step: Extract<Step, { kind: 'slug' }>,
  onChange: StepViewProps['onChange'],
  cancelOrBack: () => void
): React.JSX.Element => (
  <TextPrompt
    key="slug"
    message="Project slug (kebab-case, blank for default)"
    initial={(step.prefill?.slug.trim() ?? '') || toKebabCase(step.name)}
    onSubmit={(value) => onChange({ kind: 'description', name: step.name, slug: value, ...carry(step.prefill) })}
    onCancel={cancelOrBack}
  />
);

const renderDescriptionStep = (
  step: Extract<Step, { kind: 'description' }>,
  onChange: StepViewProps['onChange'],
  cancelOrBack: () => void
): React.JSX.Element => (
  <TextPrompt
    key="description"
    message="Description (optional, Enter to skip)"
    initial={step.prefill?.description ?? ''}
    onSubmit={(value) =>
      onChange({ kind: 'repo-path', name: step.name, slug: step.slug, description: value, ...carry(step.prefill) })
    }
    onCancel={cancelOrBack}
  />
);

const renderRepoPathStep = (
  step: Extract<Step, { kind: 'repo-path' }>,
  onChange: StepViewProps['onChange'],
  cancelOrBack: () => void
): React.JSX.Element => (
  <PathPickerPrompt
    key="repo-path"
    message="Repository directory"
    {...(step.prefill !== undefined ? { initial: step.prefill.repoPath } : {})}
    onSubmit={(value) =>
      onChange({
        kind: 'repo-name',
        name: step.name,
        slug: step.slug,
        description: step.description,
        repoPath: value,
        ...carry(step.prefill),
      })
    }
    onCancel={cancelOrBack}
  />
);

const renderRepoNameStep = (
  step: Extract<Step, { kind: 'repo-name' }>,
  onChange: StepViewProps['onChange'],
  cancelOrBack: () => void
): React.JSX.Element => {
  // A kept repo name only applies to the directory it was typed for.
  const kept = step.prefill?.repoPath === step.repoPath ? step.prefill.repoName.trim() : '';
  const fallback = kept || basename(expandHome(step.repoPath));
  return (
    <TextPrompt
      key="repo-name"
      message="Repository name (blank for default)"
      initial={fallback}
      onSubmit={(value) =>
        onChange({
          kind: 'confirm',
          name: step.name,
          slug: step.slug,
          description: step.description,
          repoPath: step.repoPath,
          repoName: value,
          isGitRepo: step.prefill?.isGitRepo ?? true,
        })
      }
      onCancel={cancelOrBack}
    />
  );
};

const renderConfirmStep = (
  step: ConfirmStep,
  onSubmit: StepViewProps['onSubmit'],
  cancelOrBack: () => void
): React.JSX.Element => (
  <Box flexDirection="column">
    <FieldList
      fields={[
        { label: 'Name', value: <Text bold>{step.name}</Text> },
        { label: 'Slug', value: step.slug.trim().length > 0 ? step.slug : toKebabCase(step.name) },
        ...(step.description.trim().length > 0 ? [{ label: 'Description', value: step.description }] : []),
        { label: 'Repo path', value: <Text dimColor>{expandHome(step.repoPath)}</Text> },
        {
          label: 'Repo name',
          value: step.repoName.trim().length > 0 ? step.repoName : basename(expandHome(step.repoPath)),
        },
      ]}
    />
    <Box marginTop={spacing.section}>
      <ConfirmPrompt
        message="Save this project?"
        onSubmit={(value) => {
          if (value) void onSubmit(step);
          else cancelOrBack();
        }}
        onCancel={cancelOrBack}
      />
    </Box>
  </Box>
);

interface ErrorNoticeProps {
  readonly message: string;
  readonly onBack: () => void;
}

// The view's prompt claim mutes the global esc, so the error step answers it itself.
const ErrorNotice = ({ message, onBack }: ErrorNoticeProps): React.JSX.Element => {
  usePromptInput((_input, key) => {
    if (key.escape) onBack();
  });
  return (
    <Box flexDirection="column" paddingX={spacing.indent}>
      <Text color={inkColors.error}>
        {glyphs.cross} {message}
      </Text>
      <Text dimColor>Press esc to go back.</Text>
    </Box>
  );
};

const StepView = ({ step, onChange, onCancel, onSubmit }: StepViewProps): React.JSX.Element => {
  // Per-step `key` so each TextPrompt is a fresh instance — otherwise React's reconciliation
  // preserves the previous step's buffer at the same tree position and the next field pre-fills
  // with the prior value.
  //
  // Esc on a non-first step steps back instead of exiting the wizard, so the user can fix a
  // typo at the confirm step without losing earlier input.
  const prev = backStep(step);
  const cancelOrBack = prev !== undefined ? (): void => onChange(prev) : onCancel;
  switch (step.kind) {
    case 'detecting':
      return <Spinner label="looking for a repository…" />;
    case 'pick-folder':
      return renderPickFolderStep(onChange, cancelOrBack);
    case 'offer':
      // esc leaves: the picker is one of the options, not something the user came from.
      return renderOfferStep(step, onChange, onSubmit, onCancel);
    case 'name':
      return renderNameStep(step, onChange, cancelOrBack);
    case 'slug':
      return renderSlugStep(step, onChange, cancelOrBack);
    case 'description':
      return renderDescriptionStep(step, onChange, cancelOrBack);
    case 'repo-path':
      return renderRepoPathStep(step, onChange, cancelOrBack);
    case 'repo-name':
      return renderRepoNameStep(step, onChange, cancelOrBack);
    case 'confirm':
      return renderConfirmStep(step, onSubmit, cancelOrBack);
    case 'saving':
      return <Spinner label="saving project…" />;
    case 'error':
      return <ErrorNotice message={step.message} onBack={cancelOrBack} />;
  }
};
