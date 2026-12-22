/**
 * Per-step body for the add-ticket wizard. Owns the prompt renderers and the small fetch
 * shim that maps an `IssueFetcher` result onto the next step. The orchestrator passes the
 * active `Step`, the state-transition callback, and the cancel + submit handlers; everything
 * else (which prompt, which label) is decided here based on `step.kind`.
 */

import React from 'react';
import { Box, Text } from 'ink';
import type { Choice } from '@src/business/interactive/prompt.ts';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { Spinner } from '@src/application/ui/tui/components/spinner.tsx';
import { TextPrompt } from '@src/application/ui/tui/prompts/text-prompt.tsx';
import { TextAreaPrompt } from '@src/application/ui/tui/prompts/text-area-prompt.tsx';
import { ConfirmPrompt } from '@src/application/ui/tui/prompts/confirm-prompt.tsx';
import { SelectPrompt } from '@src/application/ui/tui/prompts/select-prompt.tsx';
import { usePromptInput } from '@src/application/ui/tui/prompts/use-prompt-input.ts';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { IssueFetcher } from '@src/business/scm/issue-fetcher.ts';
import {
  applyIssue,
  backStep,
  leaveStart,
  START,
  startText,
  type Step,
  submitStart,
  type TicketDraft,
} from '@src/application/ui/tui/views/add-ticket-internals/types.ts';
import { ReviewScrollableDescription } from '@src/application/ui/tui/views/add-ticket-internals/review-scrollable-description.tsx';

interface StepViewProps {
  readonly step: Step;
  readonly onChange: (next: Step) => void;
  readonly onCancel: () => void;
  readonly onSubmit: (s: TicketDraft) => Promise<void>;
}

type StepOf<K extends Step['kind']> = Extract<Step, { kind: K }>;

const startProblem = (value: string): string | undefined =>
  value.trim().length === 0 ? 'Type what you want built, or paste an issue link.' : undefined;

const titleProblem = (value: string): string | undefined =>
  value.trim().length === 0 ? 'Title is required.' : undefined;

const StartStep = ({
  step,
  onChange,
  onCancel,
}: Pick<StepViewProps, 'onChange' | 'onCancel'> & { readonly step: StepOf<'start'> }): React.JSX.Element => (
  <TextPrompt
    message="What do you want built? (or paste an issue link)"
    initial={startText(step.draft)}
    validate={startProblem}
    onSubmit={(value) => onChange(submitStart(step.draft, value))}
    onCancel={(value) => {
      const discard = leaveStart(step.draft, value);
      if (discard === undefined) onCancel();
      else onChange(discard);
    }}
  />
);

const DiscardStep = ({ onBack, onCancel }: { readonly onBack: () => void; readonly onCancel: () => void }) => (
  <ConfirmPrompt
    message="Leave without adding this ticket? What you typed will be lost."
    defaultYes={false}
    escLabel="back"
    onSubmit={(value) => (value ? onCancel() : onBack())}
    onCancel={onBack}
  />
);

const FetchingStep = ({ link, onBack }: { readonly link: string; readonly onBack: () => void }): React.JSX.Element => {
  // No prompt is mounted while the issue loads, so Esc needs a listener of its own.
  usePromptInput((_input, key) => {
    if (key.escape) onBack();
  });
  return (
    <Box flexDirection="column">
      <Spinner label={`Getting ${link}…`} />
      <Box paddingX={spacing.indent}>
        <Text dimColor>esc back</Text>
      </Box>
    </Box>
  );
};

const FetchFailedStep = ({
  step,
  onChange,
  onBack,
}: {
  readonly step: StepOf<'fetch-failed'>;
  readonly onChange: StepViewProps['onChange'];
  readonly onBack: () => void;
}): React.JSX.Element => (
  <Box flexDirection="column" paddingX={spacing.indent}>
    <Text color={inkColors.warning}>
      {glyphs.warningGlyph} Couldn&apos;t get that issue: {step.reason}
    </Text>
    <Text dimColor>You can write the ticket yourself. The link stays on it.</Text>
    <Box marginTop={spacing.section}>
      <ConfirmPrompt
        message="Write it yourself?"
        escLabel="back"
        onSubmit={(value) => (value ? onChange({ kind: 'title', draft: step.draft }) : onBack())}
        onCancel={onBack}
      />
    </Box>
  </Box>
);

const TitleStep = ({
  draft,
  onChange,
}: {
  readonly draft: TicketDraft;
  readonly onChange: StepViewProps['onChange'];
}): React.JSX.Element => (
  <TextPrompt
    message="Title"
    initial={draft.title}
    escLabel="back"
    validate={titleProblem}
    onSubmit={(value) => onChange({ kind: 'description', draft: { ...draft, title: value.trim() } })}
    onCancel={(value) => onChange({ kind: 'start', draft: { ...draft, title: value } })}
  />
);

const DescriptionStep = ({
  step,
  onChange,
  onBack,
}: {
  readonly step: StepOf<'description'>;
  readonly onChange: StepViewProps['onChange'];
  readonly onBack: (step: Step) => void;
}): React.JSX.Element => (
  <TextAreaPrompt
    message="Description (optional)"
    hint="Rough is fine. Refine asks you questions about it later."
    initial={step.draft.description}
    escLabel="back"
    onSubmit={(value) => onChange({ kind: 'confirm', draft: { ...step.draft, description: value } })}
    onCancel={(value) => onBack({ kind: 'description', draft: { ...step.draft, description: value } })}
  />
);

type SaveFailedChoice = 'retry' | 'edit' | 'leave';

const SAVE_FAILED_CHOICES: ReadonlyArray<Choice<SaveFailedChoice>> = [
  { label: 'Try again', value: 'retry' },
  { label: 'Edit the ticket', value: 'edit' },
  { label: 'Leave without saving', value: 'leave' },
];

/** The save-failed line and three-way choice need this many more rows than the plain Yes / No. */
const SAVE_FAILED_EXTRA_ROWS = 4;

const ReviewCard = ({
  draft,
  extraRows,
}: {
  readonly draft: TicketDraft;
  readonly extraRows: number;
}): React.JSX.Element => {
  const description = draft.description.trim();
  return (
    <Card title="Review ticket" tone="info">
      <Box flexDirection="column" paddingX={spacing.indent}>
        <FieldList
          fields={[
            { label: 'Title', value: <Text bold>{draft.title}</Text> },
            {
              label: 'Description',
              value:
                description.length > 0 ? (
                  <ReviewScrollableDescription text={description} extraRows={extraRows} />
                ) : (
                  <Text dimColor>none yet, Refine will ask you</Text>
                ),
            },
            ...(draft.link.length > 0 ? [{ label: 'Link', value: <Text dimColor>{draft.link}</Text> }] : []),
          ]}
        />
      </Box>
    </Card>
  );
};

const ConfirmStep = ({
  step,
  onBack,
  onCancel,
  onSubmit,
}: {
  readonly step: StepOf<'confirm'>;
  readonly onBack: () => void;
  readonly onCancel: () => void;
  readonly onSubmit: StepViewProps['onSubmit'];
}): React.JSX.Element => {
  if (step.problem === undefined) {
    return (
      <Box flexDirection="column">
        <ReviewCard draft={step.draft} extraRows={0} />
        <Box marginTop={spacing.section}>
          <ConfirmPrompt
            message="Add this ticket?"
            escLabel="back"
            onSubmit={(value) => (value ? void onSubmit(step.draft) : onBack())}
            onCancel={onBack}
          />
        </Box>
      </Box>
    );
  }
  const choose = (choice: unknown): void => {
    if (choice === 'retry') void onSubmit(step.draft);
    else if (choice === 'edit') onBack();
    else onCancel();
  };
  return (
    <Box flexDirection="column">
      <ReviewCard draft={step.draft} extraRows={SAVE_FAILED_EXTRA_ROWS} />
      <Box flexDirection="column" marginTop={spacing.section}>
        <Box paddingX={spacing.indent}>
          <Text color={inkColors.error}>
            {glyphs.cross} Couldn&apos;t save the ticket: {step.problem}
          </Text>
        </Box>
        <SelectPrompt
          message="Nothing is lost. What now?"
          options={SAVE_FAILED_CHOICES}
          escLabel="edit"
          onSubmit={choose}
          onCancel={onBack}
        />
      </Box>
    </Box>
  );
};

const AskCreateStep = ({
  draft,
  onBack,
  onSubmit,
}: {
  readonly draft: TicketDraft;
  readonly onBack: () => void;
  readonly onSubmit: StepViewProps['onSubmit'];
}): React.JSX.Element => (
  <ConfirmPrompt
    message="Create a tracker issue?"
    defaultYes={false}
    escLabel="back"
    onSubmit={(value) => void onSubmit({ ...draft, createTrackerIssue: value })}
    onCancel={onBack}
  />
);

/** The wizard claims the prompt channel, so both endings own their exit through this confirm. */
const AddAnotherPrompt = ({ onChange, onCancel }: Pick<StepViewProps, 'onChange' | 'onCancel'>): React.JSX.Element => (
  <Box marginTop={spacing.section}>
    <ConfirmPrompt
      message="Add another ticket?"
      defaultYes={false}
      escLabel="done"
      onSubmit={(value) => (value ? onChange(START) : onCancel())}
      onCancel={onCancel}
    />
  </Box>
);

const AddedStep = ({
  step,
  children,
}: {
  readonly step: StepOf<'added'>;
  readonly children: React.ReactNode;
}): React.JSX.Element => (
  <Box flexDirection="column" paddingX={spacing.indent}>
    <Text color={inkColors.success}>
      {glyphs.check} added &quot;{step.title}&quot; {glyphs.inlineDot} {step.count}{' '}
      {step.count === 1 ? 'ticket' : 'tickets'} added this session
    </Text>
    {children}
  </Box>
);

/** The tracker step failed after the local save. */
const CreateFailedStep = ({
  step,
  children,
}: {
  readonly step: StepOf<'create-failed'>;
  readonly children: React.ReactNode;
}): React.JSX.Element => (
  <Box flexDirection="column" paddingX={spacing.indent}>
    <Text color={inkColors.error}>
      {glyphs.cross} {step.message}
    </Text>
    <Text dimColor>{step.hint}</Text>
    {children}
  </Box>
);

/** Each step is its own component type, so moving between two text steps never shares a buffer. */
export const StepView = ({ step, onChange, onCancel, onSubmit }: StepViewProps): React.JSX.Element => {
  const backFrom = (from: Step): void => {
    const prev = backStep(from);
    if (prev === undefined) onCancel();
    else onChange(prev);
  };
  const onBack = (): void => backFrom(step);
  switch (step.kind) {
    case 'start':
      return <StartStep step={step} onChange={onChange} onCancel={onCancel} />;
    case 'discard':
      return <DiscardStep onBack={onBack} onCancel={onCancel} />;
    case 'fetching':
      return <FetchingStep link={step.draft.link} onBack={onBack} />;
    case 'fetch-failed':
      return <FetchFailedStep step={step} onChange={onChange} onBack={onBack} />;
    case 'title':
      return <TitleStep draft={step.draft} onChange={onChange} />;
    case 'description':
      return <DescriptionStep step={step} onChange={onChange} onBack={backFrom} />;
    case 'confirm':
      return <ConfirmStep step={step} onBack={onBack} onCancel={onCancel} onSubmit={onSubmit} />;
    case 'ask-create':
      return <AskCreateStep draft={step.draft} onBack={onBack} onSubmit={onSubmit} />;
    case 'saving':
      return <Spinner label="Saving ticket…" />;
    case 'added':
      return (
        <AddedStep step={step}>
          <AddAnotherPrompt onChange={onChange} onCancel={onCancel} />
        </AddedStep>
      );
    case 'create-failed':
      return (
        <CreateFailedStep step={step}>
          <AddAnotherPrompt onChange={onChange} onCancel={onCancel} />
        </CreateFailedStep>
      );
  }
};

/**
 * Fetch the linked issue and map the result onto the next wizard step: an issue becomes a `title`
 * step with its text filled in; `ok(null)` and `Result.error` become a `fetch-failed` step that
 * keeps the draft, link included.
 */
export const runFetch = async (fetcher: IssueFetcher, draft: TicketDraft): Promise<Step> => {
  const result = await fetcher(draft.link);
  if (result.ok && result.value !== null) return { kind: 'title', draft: applyIssue(draft, result.value) };
  const reason = !result.ok ? result.error.message : 'not an issue page, or you have no access to it.';
  return { kind: 'fetch-failed', draft, reason };
};
