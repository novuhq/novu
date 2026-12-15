import { type DataPrivacySettings, getSensitiveFieldListFullError } from '@novu/shared';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { RiAddLine, RiCloseFill } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { InputPure, InputRoot, InputWrapper } from '@/components/primitives/input';
import { Kbd } from '@/components/primitives/kbd';
import {
  DismissButton as TagDismissButton,
  DismissIcon as TagDismissIcon,
  Root as TagRoot,
} from '@/components/primitives/tag';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { cn } from '@/utils/ui';
import { Code, DataPrivacyInfo } from './data-privacy-info';
import { getNewSensitiveFieldError, getSensitiveFieldListUsage } from './data-privacy-settings-utils';

/** The `~` before a word: it matches anywhere in a field name, as a whole word. */
function Wildcard() {
  return (
    <span aria-hidden className="text-text-disabled">
      ~
    </span>
  );
}

const MATCHING_EXAMPLES = [
  { fieldName: 'otpCode', matches: true },
  { fieldName: 'user_otp', matches: true },
  { fieldName: 'footprint', matches: false },
];

function HowMatchingWorks() {
  return (
    <DataPrivacyInfo title="How matching works">
      <p>
        A field matches when one of the words is a whole word in its name. Case is ignored. Values are never checked.
      </p>
      <div className="bg-bg-weak flex flex-col gap-1 rounded-md px-2 py-1.5">
        <span className="text-text-soft">
          With <Code>otp</Code> in the list
        </span>
        {MATCHING_EXAMPLES.map(({ fieldName, matches }) => (
          <span key={fieldName} className="flex items-center justify-between gap-4">
            <Code>{fieldName}</Code>
            <span className={matches ? 'text-text-sub' : 'text-text-soft'}>{matches ? 'Matches' : 'No match'}</span>
          </span>
        ))}
      </div>
    </DataPrivacyInfo>
  );
}

function UsedBySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-label-xs text-text-strong">{title}</span>
      {children}
    </div>
  );
}

function WhatUsesTheList() {
  return (
    <DataPrivacyInfo label="What uses Sensitive fields">
      <UsedBySection title="Hide">
        <span>Authors and Viewers see ••••••</span>
        <span>Payloads set to Sensitive fields only</span>
      </UsedBySection>
      <div className="border-stroke-soft border-t pt-2">
        <UsedBySection title="Filter">
          <span>
            <Code>[filtered]</Code> once each workflow run finishes
          </span>
          <span>For everyone, Owners included</span>
        </UsedBySection>
      </div>
    </DataPrivacyInfo>
  );
}

/** A word in the list. Without `onRemove` it has no remove button, for members who can't change the list. */
function SensitiveFieldTag({ word, disabled, onRemove }: { word: string; disabled: boolean; onRemove?: () => void }) {
  // The root passes `disabled` to the remove button, which only styles it, so the click checks it too.
  return (
    <TagRoot
      variant="stroke"
      disabled={disabled}
      className={cn('font-code text-code-xs h-5.5 gap-0.5 pl-1.5', onRemove ? 'pr-0.5' : 'pr-1.5')}
    >
      <span>
        <Wildcard />
        <span className="text-text-strong">{word}</span>
      </span>
      {onRemove && (
        <TagDismissButton
          aria-label={`Remove ${word}`}
          className="mx-0 flex items-center justify-center rounded"
          onClick={disabled ? undefined : onRemove}
        >
          <TagDismissIcon as={RiCloseFill} className="size-3" />
        </TagDismissButton>
      )}
    </TagRoot>
  );
}

/**
 * Add, then an inline input. As the word is typed, a hint over the input says why it can't be added or, while Filter
 * is on, what Filter will do with it; Enter adds a word without an error and keeps the input open for the next one
 * while the list has room. Escape drops what was typed; leaving the input closes it only when it's empty, so a word
 * typed but not added stays in view.
 */
function AddSensitiveField({
  words,
  isFilterOn,
  disabled,
  onAdd,
}: {
  words: string[];
  isFilterOn: boolean;
  disabled: boolean;
  onAdd: (word: string) => void;
}) {
  const [isAdding, setIsAdding] = useState(false);
  const [value, setValue] = useState('');
  const error = getNewSensitiveFieldError(value, words);
  const showFilterHint = value !== '' && !error && isFilterOn;
  const disabledReason = getSensitiveFieldListFullError(words);

  const close = () => {
    setIsAdding(false);
    setValue('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();

      return;
    }

    if (event.key !== 'Enter') {
      return;
    }

    event.preventDefault();

    // A word added while a save runs would be dropped when the saved settings replace the draft.
    if (disabled || value === '' || error) {
      return;
    }

    onAdd(value);
    setValue('');

    if (getSensitiveFieldListFullError([...words, value])) {
      setIsAdding(false);
    }
  };

  if (isAdding) {
    return (
      <Tooltip open={!!error || showFilterHint}>
        <TooltipTrigger asChild>
          <InputRoot size="2xs" hasError={!!error} className="h-6 w-36">
            <InputWrapper className="font-code text-code-xs gap-1 px-1.5">
              <Wildcard />
              <InputPure
                autoFocus
                aria-label="New sensitive field"
                aria-invalid={!!error}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={() => value === '' && close()}
                className="font-code text-code-xs h-6"
              />
              <Kbd variant="flat" aria-hidden>
                ↵
              </Kbd>
            </InputWrapper>
          </InputRoot>
        </TooltipTrigger>
        <TooltipContent variant="light" side="top" className="text-paragraph-xs text-text-sub">
          {error ?? (
            <>
              Matching values become <Code>[filtered]</Code> once each workflow run finishes.
            </>
          )}
        </TooltipContent>
      </Tooltip>
    );
  }

  if (!disabledReason) {
    return (
      <Button
        variant="secondary"
        mode="ghost"
        size="2xs"
        className="h-6 px-1.5"
        trailingIcon={RiAddLine}
        disabled={disabled}
        onClick={() => setIsAdding(true)}
      >
        Add
      </Button>
    );
  }

  // `aria-disabled`, not `disabled`, so the button still takes the hover and focus that show why.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="secondary"
          mode="ghost"
          size="2xs"
          className="h-6 cursor-not-allowed px-1.5 opacity-50"
          trailingIcon={RiAddLine}
          aria-disabled
        >
          Add
        </Button>
      </TooltipTrigger>
      <TooltipContent>{disabledReason}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The Sensitive fields word list in `settings`, the form's: which settings use it, the words with a remove each, and
 * Add. Changes stay in the form until Save changes. Read only, the words show without remove buttons or Add; `disabled` holds
 * changes while a save runs.
 */
export function DataPrivacySensitiveFields({
  settings,
  isReadOnly,
  disabled,
  onChange,
}: {
  settings: DataPrivacySettings;
  isReadOnly: boolean;
  disabled: boolean;
  onChange: (words: string[]) => void;
}) {
  const words = settings.sensitiveFields;

  return (
    <>
      <span className="font-code text-code-xs text-text-sub px-1 pb-1.5 pt-3 uppercase">Sensitive fields</span>
      <div className="bg-bg-white shadow-box-xs flex flex-col gap-3 rounded-md px-4 py-3.5">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1">
            <span className="text-label-xs text-text-strong">Matched by name</span>
            <HowMatchingWorks />
            <span className="text-paragraph-xs text-text-soft ml-auto">{getSensitiveFieldListUsage(settings)}</span>
            <WhatUsesTheList />
          </div>
          <p className="text-paragraph-xs text-text-soft">Matches whole words in field names.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {words.map((word) => (
            <SensitiveFieldTag
              key={word}
              word={word}
              disabled={disabled}
              onRemove={isReadOnly ? undefined : () => onChange(words.filter((entry) => entry !== word))}
            />
          ))}
          {!isReadOnly && (
            <AddSensitiveField
              words={words}
              isFilterOn={settings.filter.enabled}
              disabled={disabled}
              onAdd={(word) => onChange([...words, word])}
            />
          )}
        </div>
      </div>
    </>
  );
}
