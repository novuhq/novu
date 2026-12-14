import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { RiAddLine, RiInformation2Line } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { InputPure, InputRoot, InputWrapper } from '@/components/primitives/input';
import { Kbd } from '@/components/primitives/kbd';
import { DismissButton as TagDismissButton, Root as TagRoot } from '@/components/primitives/tag';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { getAddSensitiveFieldDisabledReason, getNewSensitiveFieldError } from './data-privacy-settings-utils';

/** An ⓘ that explains a setting on hover, with a title over the explanation. */
export function DataPrivacyInfo({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={title} className="text-icon-soft hover:text-icon-sub shrink-0">
          <RiInformation2Line className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent variant="light" size="lg" className="text-paragraph-xs text-text-sub flex flex-col gap-2">
        <span className="text-label-xs text-text-strong">{title}</span>
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

/** A word or a field name, in code type. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="font-code text-code-xs text-text-sub">{children}</code>;
}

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

function SensitiveFieldTag({ word, disabled, onRemove }: { word: string; disabled: boolean; onRemove: () => void }) {
  return (
    <TagRoot variant="stroke" className="font-code text-code-xs gap-1 px-1.5">
      <Wildcard />
      <span className="text-text-strong">{word}</span>
      <TagDismissButton aria-label={`Remove ${word}`} disabled={disabled} onClick={onRemove} />
    </TagRoot>
  );
}

/**
 * Add, then an inline input. The error shows as the word is typed; Enter adds a word that has none and keeps the input
 * open for the next one while the list has room. Escape or leaving the input drops what was typed.
 */
function AddSensitiveField({
  words,
  disabled,
  onAdd,
}: {
  words: string[];
  disabled: boolean;
  onAdd: (word: string) => void;
}) {
  const [isAdding, setIsAdding] = useState(false);
  const [value, setValue] = useState('');
  const error = getNewSensitiveFieldError(value, words);
  const disabledReason = getAddSensitiveFieldDisabledReason(words);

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

    if (value === '' || error) {
      return;
    }

    onAdd(value);
    setValue('');

    if (getAddSensitiveFieldDisabledReason([...words, value])) {
      setIsAdding(false);
    }
  };

  if (isAdding) {
    return (
      <Tooltip open={!!error}>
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
                onBlur={close}
                className="font-code text-code-xs h-6"
              />
              <Kbd variant="flat" aria-hidden>
                ↵
              </Kbd>
            </InputWrapper>
          </InputRoot>
        </TooltipTrigger>
        <TooltipContent variant="light" side="top" className="text-paragraph-xs text-text-sub">
          {error}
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
 * The Sensitive fields word list: what it does with the settings in the form, the words with a remove each, and Add.
 * Changes stay in the form until Save changes.
 */
export function DataPrivacySensitiveFields({
  words,
  badge,
  disabled,
  onChange,
}: {
  words: string[];
  badge: string;
  disabled: boolean;
  onChange: (words: string[]) => void;
}) {
  return (
    <>
      <span className="font-code text-code-xs text-text-sub px-1 pb-1.5 pt-3 uppercase">Sensitive fields</span>
      <div className="bg-bg-white shadow-box-xs flex flex-col gap-3 rounded-md px-4 py-3.5">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1">
            <span className="text-label-xs text-text-strong">Matched by name</span>
            <HowMatchingWorks />
            <span className="text-paragraph-xs text-text-soft ml-auto">{badge}</span>
          </div>
          <p className="text-paragraph-xs text-text-soft">
            Matches whole words in field names. <Code>otp</Code> matches <Code>otpCode</Code> and <Code>user_otp</Code>,
            not <Code>footprint</Code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {words.map((word) => (
            <SensitiveFieldTag
              key={word}
              word={word}
              disabled={disabled}
              onRemove={() => onChange(words.filter((entry) => entry !== word))}
            />
          ))}
          <AddSensitiveField words={words} disabled={disabled} onAdd={(word) => onChange([...words, word])} />
        </div>
      </div>
    </>
  );
}
