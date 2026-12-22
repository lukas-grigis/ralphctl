/**
 * Create-project view — from a repository to a saved {@link Project} in one keystroke.
 *
 *   1. The git repository ralphctl was started in (or a picked folder) is offered as the project, named after its folder.
 *   2. ↵ saves it. "Change name and details" walks name → slug → description → path → repo name → confirm instead,
 *      prefilled with the same values. esc goes back a step and keeps everything typed so far.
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
  draftFromFolder,
  firstStep,
  saveProject,
  withRepoPath,
  withSlug,
  type DetailStep,
  type Draft,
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

  const submit = async (draft: Draft): Promise<void> => {
    setStep({ kind: 'saving' });
    const outcome = await saveProject(deps, draft);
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
  readonly onSubmit: (draft: Draft) => Promise<void>;
}

const renderPickFolderStep = (onChange: StepViewProps['onChange'], onCancel: () => void): React.JSX.Element => (
  <PathPickerPrompt
    key="pick-folder"
    message="Which repository do you want to work on?"
    onSubmit={(value) => {
      void isGitRoot(expandHome(value.trim())).then((isGitRepo) =>
        onChange({ kind: 'offer', repoPath: value, isGitRepo })
      );
    }}
    onCancel={onCancel}
  />
);

const NotGitWarning = (): React.JSX.Element => (
  <Text color={inkColors.warning}>
    {glyphs.warningGlyph} Not a git repository yet. Run `git init` there first: ralphctl commits each finished task.
  </Text>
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
          {!step.isGitRepo && <NotGitWarning />}
        </Box>
      </Card>
      <Box marginTop={spacing.section}>
        <SelectPrompt
          key="offer"
          message="Work on this repository?"
          options={options}
          onSubmit={(answer) => {
            if (answer === 'use') void onSubmit(draft);
            else if (answer === 'other') onChange({ kind: 'pick-folder' });
            else onChange({ kind: 'name', draft: step.kept ?? draft });
          }}
          onCancel={onCancel}
        />
      </Box>
    </Box>
  );
};

interface DetailStepProps {
  readonly draft: Draft;
  readonly onChange: StepViewProps['onChange'];
  /** Goes back a step, keeping `draft` with whatever is typed right now folded in. */
  readonly onBack: (draft: Draft) => void;
}

const NameStep = ({ draft, onChange, onBack }: DetailStepProps): React.JSX.Element => (
  <TextPrompt
    message="Project display name"
    initial={draft.name}
    escLabel="back"
    onSubmit={(value) => {
      const name = value.trim();
      if (name.length === 0) return;
      onChange({ kind: 'slug', draft: { ...draft, name } });
    }}
    onCancel={(value) => onBack({ ...draft, name: value })}
  />
);

const SlugStep = ({ draft, onChange, onBack }: DetailStepProps): React.JSX.Element => (
  <TextPrompt
    message="Project slug (kebab-case, blank for default)"
    initial={draft.slug.trim() || toKebabCase(draft.name)}
    escLabel="back"
    onSubmit={(value) => onChange({ kind: 'description', draft: withSlug(draft, value) })}
    onCancel={(value) => onBack(withSlug(draft, value))}
  />
);

const DescriptionStep = ({ draft, onChange, onBack }: DetailStepProps): React.JSX.Element => (
  <TextPrompt
    message="Description (optional, Enter to skip)"
    initial={draft.description}
    escLabel="back"
    onSubmit={(value) => onChange({ kind: 'repo-path', draft: { ...draft, description: value } })}
    onCancel={(value) => onBack({ ...draft, description: value })}
  />
);

const RepoPathStep = ({ draft, onChange, onBack }: DetailStepProps): React.JSX.Element => (
  <PathPickerPrompt
    message="Repository directory"
    initial={draft.repoPath}
    escLabel="back"
    onSubmit={(value) => {
      void isGitRoot(expandHome(value.trim())).then((isGitRepo) =>
        onChange({ kind: 'repo-name', draft: withRepoPath(draft, value, isGitRepo) })
      );
    }}
    onCancel={() => onBack(draft)}
  />
);

const repoNameOf = (draft: Draft): string => draft.repoName.trim() || basename(expandHome(draft.repoPath));

const RepoNameStep = ({ draft, onChange, onBack }: DetailStepProps): React.JSX.Element => (
  <TextPrompt
    message="Repository name (blank for default)"
    initial={repoNameOf(draft)}
    escLabel="back"
    onSubmit={(value) => onChange({ kind: 'confirm', draft: { ...draft, repoName: value } })}
    onCancel={(value) => onBack({ ...draft, repoName: value })}
  />
);

const ConfirmStep = ({
  draft,
  onSubmit,
  onBack,
}: Pick<DetailStepProps, 'draft' | 'onBack'> & Pick<StepViewProps, 'onSubmit'>): React.JSX.Element => (
  <Box flexDirection="column">
    <FieldList
      fields={[
        { label: 'Name', value: <Text bold>{draft.name}</Text> },
        { label: 'Slug', value: draft.slug.trim() || toKebabCase(draft.name) },
        ...(draft.description.trim().length > 0 ? [{ label: 'Description', value: draft.description }] : []),
        { label: 'Repo path', value: <Text dimColor>{expandHome(draft.repoPath)}</Text> },
        { label: 'Repo name', value: repoNameOf(draft) },
      ]}
    />
    {!draft.isGitRepo && (
      <Box paddingX={spacing.indent} marginTop={spacing.section}>
        <NotGitWarning />
      </Box>
    )}
    <Box marginTop={spacing.section}>
      <ConfirmPrompt
        message="Save this project?"
        escLabel="back"
        onSubmit={(value) => {
          if (value) void onSubmit(draft);
          else onBack(draft);
        }}
        onCancel={() => onBack(draft)}
      />
    </Box>
  </Box>
);

/** Each step is its own component type, so moving between two text steps never shares a buffer. */
const DetailStepView = ({
  step,
  onChange,
  onSubmit,
}: Pick<StepViewProps, 'onChange' | 'onSubmit'> & { readonly step: DetailStep }): React.JSX.Element => {
  const props: DetailStepProps = {
    draft: step.draft,
    onChange,
    onBack: (draft) => {
      const previous = backStep({ kind: step.kind, draft });
      if (previous !== undefined) onChange(previous);
    },
  };
  switch (step.kind) {
    case 'name':
      return <NameStep {...props} />;
    case 'slug':
      return <SlugStep {...props} />;
    case 'description':
      return <DescriptionStep {...props} />;
    case 'repo-path':
      return <RepoPathStep {...props} />;
    case 'repo-name':
      return <RepoNameStep {...props} />;
    case 'confirm':
      return <ConfirmStep draft={props.draft} onBack={props.onBack} onSubmit={onSubmit} />;
  }
};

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
  switch (step.kind) {
    case 'detecting':
      return <Spinner label="looking for a repository…" />;
    case 'pick-folder':
      return renderPickFolderStep(onChange, onCancel);
    case 'offer':
      // esc leaves: the picker is one of the options, not something the user came from.
      return renderOfferStep(step, onChange, onSubmit, onCancel);
    case 'saving':
      return <Spinner label="saving project…" />;
    case 'error':
      return <ErrorNotice message={step.message} onBack={() => onChange(step.back)} />;
    default:
      return <DetailStepView step={step} onChange={onChange} onSubmit={onSubmit} />;
  }
};
