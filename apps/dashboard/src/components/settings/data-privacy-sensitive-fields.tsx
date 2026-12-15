import { type DataPrivacySettings, getSensitiveFieldListFullError } from '@novu/shared';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { RiAddFill, RiCloseFill, RiCornerDownLeftLine } from 'react-icons/ri';
import { COPILOT_RAISED_SURFACE_SHADOW } from '@/components/copilot-web-chat/copilot-web-chat-utils';
import { CARD_SHADOW } from '@/components/integrations/components/utils/store-styles';
import { Button } from '@/components/primitives/button';
import {
  DismissButton as TagDismissButton,
  DismissIcon as TagDismissIcon,
  Root as TagRoot,
} from '@/components/primitives/tag';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { cn } from '@/utils/ui';
import { Code, DataPrivacyInfo, DataPrivacyTooltipContent } from './data-privacy-info';
import { getNewSensitiveFieldError, getSensitiveFieldListUsage } from './data-privacy-settings-utils';

// A word fades and grows in or out while the words after it slide to their new places. The fade lasts as long as the
// slide: a removed word leaving the list mid-slide would restart the others' slide.
const WORD_MOTION = {
  initial: { opacity: 0, scale: 0.9 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.9 },
  transition: { duration: 0.2, ease: 'easeOut', layout: { duration: 0.2, ease: 'easeInOut' } },
} as const;

// Add and its input crossfade in place.
const ADD_SWAP_MOTION = {
  initial: { opacity: 0, scale: 0.98 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.98 },
  transition: { duration: 0.15, ease: 'easeOut' },
} as const;

const NO_MOTION = { duration: 0 } as const;

/** Word chips and the new-word input share this shape. */
const WORD_CHIP_CLASS = cn(
  'bg-bg-weak font-code text-code-xs text-text-strong h-5.5 rounded-[5px] font-normal tracking-normal',
  CARD_SHADOW
);

const ADD_BUTTON_CLASS = 'text-text-strong rounded-6 h-7 gap-1 px-2 [&>svg]:size-[15px]';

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
    <DataPrivacyInfo
      title="How matching works"
      description="A field matches when one of the words is a whole word in its name. Case is ignored. Values are never checked."
    >
      <div className="bg-bg-weak rounded-6 flex flex-col gap-1.5 whitespace-nowrap p-2 leading-4">
        <span className="text-text-soft flex gap-1">
          <span>With</span>
          <Code className="text-text-strong">otp</Code>
          <span>in the list</span>
        </span>
        {MATCHING_EXAMPLES.map(({ fieldName, matches }) => (
          <span key={fieldName} className="flex items-center justify-between gap-4">
            <Code className="text-text-strong">{fieldName}</Code>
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
function SensitiveFieldTag({
  word,
  disabled,
  onRemove,
}: {
  word: string;
  disabled: boolean;
  onRemove?: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  // The root passes `disabled` to the remove button, which only styles it, so the click checks it too.
  return (
    <TagRoot variant="stroke" disabled={disabled} className={cn(WORD_CHIP_CLASS, 'gap-0.5 pl-1.5 pr-0.5 ring-0')}>
      <span className="whitespace-nowrap">
        <Wildcard />
        <span className="text-text-strong">{word}</span>
      </span>
      {onRemove && (
        <TagDismissButton
          aria-label={`Remove ${word}`}
          data-remove-word={word}
          className="rounded-4 focus-visible:ring-stroke-strong mx-0 flex items-center justify-center focus-visible:ring-1"
          onClick={disabled ? undefined : onRemove}
        >
          <TagDismissIcon
            as={RiCloseFill}
            className="text-icon-soft group-hover/dismiss-button:text-icon-sub group-focus/dismiss-button:text-icon-sub size-3"
          />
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
  addButtonRef,
  boundaryRef,
  onAdd,
}: {
  words: string[];
  isFilterOn: boolean;
  disabled: boolean;
  addButtonRef: RefObject<HTMLButtonElement | null>;
  boundaryRef: RefObject<HTMLDivElement | null>;
  onAdd: (word: string) => void;
}) {
  const [isAdding, setIsAdding] = useState(false);
  const [value, setValue] = useState('');
  const messageId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const shouldReduceMotion = useReducedMotion();
  const error = getNewSensitiveFieldError(value, words);
  const isDuplicate = !!error && words.some((word) => word.toLowerCase() === value.toLowerCase());
  const showFilterHint = value !== '' && !error && isFilterOn;
  const disabledReason = getSensitiveFieldListFullError(words);

  let message: ReactNode = null;

  if (isDuplicate) {
    message = (
      <>
        <Code>{value}</Code>
        {error.slice(value.length)}
      </>
    );
  } else if (error) {
    message = error;
  } else if (showFilterHint) {
    message = (
      <>
        Matching values become <Code>[filtered]</Code> once each workflow run finishes.
      </>
    );
  }

  // Closed from the keyboard, focus goes back to Add rather than being dropped with the input.
  const close = ({ refocus }: { refocus: boolean }) => {
    setIsAdding(false);
    setValue('');

    if (refocus) {
      requestAnimationFrame(() => addButtonRef.current?.focus());
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close({ refocus: true });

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
      close({ refocus: true });
    }
  };

  useEffect(() => {
    if (isAdding) {
      inputRef.current?.focus();
    }
  }, [isAdding]);

  let control: ReactNode;

  if (isAdding) {
    control = (
      <Tooltip open={!!message}>
        <label
          className={cn(
            WORD_CHIP_CLASS,
            'flex min-w-[139px] cursor-text items-center py-[3px] pl-1.5 pr-[3px]',
            error && 'outline-error-base outline-1'
          )}
        >
          <Wildcard />
          <input
            ref={inputRef}
            size={1}
            aria-label="New sensitive field"
            aria-invalid={!!error}
            aria-describedby={message ? messageId : undefined}
            data-add-word
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={() => value === '' && close({ refocus: false })}
            className="outline-hidden field-sizing-content min-w-[100px] max-w-60 flex-1 bg-transparent"
          />
          <TooltipTrigger asChild>
            <span
              aria-hidden
              className="rounded-4 bg-bg-white text-text-sub ml-1.5 flex size-4 shrink-0 items-center justify-center border border-black/2 opacity-75"
            >
              <RiCornerDownLeftLine className="size-3" />
            </span>
          </TooltipTrigger>
        </label>
        {/*
          Points at the Enter hint, with its right edge on the input's. When the input wraps to the start of a row, the
          card keeps the message inside it instead of past its left edge.
        */}
        <DataPrivacyTooltipContent
          id={messageId}
          side="top"
          align="end"
          alignOffset={-3}
          sideOffset={5}
          collisionBoundary={boundaryRef.current}
          collisionPadding={8}
          className="max-w-none"
        >
          {message}
        </DataPrivacyTooltipContent>
      </Tooltip>
    );
  } else if (!disabledReason) {
    control = (
      <Button
        ref={addButtonRef}
        variant="secondary"
        mode="ghost"
        size="2xs"
        className={ADD_BUTTON_CLASS}
        trailingIcon={RiAddFill}
        data-add-word
        disabled={disabled}
        onClick={() => setIsAdding(true)}
      >
        Add
      </Button>
    );
  } else {
    // `aria-disabled`, not `disabled`, so the button still takes the hover and focus that show why.
    control = (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ref={addButtonRef}
            variant="secondary"
            mode="ghost"
            size="2xs"
            className={cn(ADD_BUTTON_CLASS, 'cursor-not-allowed opacity-50')}
            trailingIcon={RiAddFill}
            data-add-word
            aria-disabled
          >
            Add
          </Button>
        </TooltipTrigger>
        <TooltipContent>{disabledReason}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={isAdding ? 'input' : 'add'}
        {...ADD_SWAP_MOTION}
        transition={shouldReduceMotion ? NO_MOTION : ADD_SWAP_MOTION.transition}
        className="flex"
      >
        {control}
      </motion.div>
    </AnimatePresence>
  );
}

/**
 * The Sensitive fields word list in `settings`, the form's: which settings use it, the words with a remove each, and
 * Add. Changes stay in the form until Save changes. Read only, the words show without remove buttons or Add;
 * `disabled` holds changes while a save runs.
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
  const usage = getSensitiveFieldListUsage(settings);
  const shouldReduceMotion = useReducedMotion();
  const cardRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  // A removed word's button leaves with it, so keyboard focus moves on to the next word's, or to Add.
  const remove = (index: number, event: MouseEvent<HTMLButtonElement>) => {
    const hadFocus = event.currentTarget === document.activeElement;
    const next = words[index + 1];
    onChange(words.filter((_, position) => position !== index));

    if (!hadFocus) {
      return;
    }

    requestAnimationFrame(() => {
      const targets = listRef.current?.querySelectorAll<HTMLElement>('[data-remove-word], [data-add-word]') ?? [];
      const target = [...targets].find((element) =>
        next === undefined ? element.hasAttribute('data-add-word') : element.dataset.removeWord === next
      );
      target?.focus();
    });
  };

  return (
    <>
      <span className="font-code text-code-xs text-text-sub px-1 pb-1 pt-3 uppercase">Sensitive fields</span>
      <div
        ref={cardRef}
        className={cn('bg-bg-white flex flex-col gap-3 rounded-md px-4 py-3.5', COPILOT_RAISED_SURFACE_SHADOW)}
      >
        <div className="flex flex-col">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-0.5">
              <span className="text-label-xs text-text-strong">Matched by name</span>
              <HowMatchingWorks />
            </span>
            <span className="ml-auto flex items-center gap-1">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={usage}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.15 }}
                  className="text-paragraph-xs text-text-sub leading-[1.4]"
                >
                  {usage}
                </motion.span>
              </AnimatePresence>
              <WhatUsesTheList />
            </span>
          </div>
          <p className="text-paragraph-xs text-text-sub leading-[1.4]">Matches whole words in field names.</p>
        </div>
        {/*
          Words slide relative to the list, not the page: when the list loses a row at the bottom of the page, the page's
          scroll moves everything at once and the list jumps with it.
        */}
        <motion.div
          ref={listRef}
          layout="position"
          layoutRoot
          transition={NO_MOTION}
          className="relative flex flex-wrap items-center gap-1.5"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {words.map((word, index) => (
              <motion.div
                key={word}
                layout={shouldReduceMotion ? false : 'position'}
                {...WORD_MOTION}
                transition={shouldReduceMotion ? NO_MOTION : WORD_MOTION.transition}
                className="flex"
              >
                <SensitiveFieldTag
                  word={word}
                  disabled={disabled}
                  onRemove={isReadOnly ? undefined : (event) => remove(index, event)}
                />
              </motion.div>
            ))}
            {!isReadOnly && (
              <motion.div
                key="add"
                layout={shouldReduceMotion ? false : 'position'}
                transition={shouldReduceMotion ? NO_MOTION : WORD_MOTION.transition}
                className="relative flex h-7 items-center"
              >
                <AddSensitiveField
                  words={words}
                  isFilterOn={settings.filter.enabled}
                  disabled={disabled}
                  addButtonRef={addButtonRef}
                  boundaryRef={cardRef}
                  onAdd={(word) => onChange([...words, word])}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
    </>
  );
}
