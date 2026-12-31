import { CredentialsKeyEnum } from '@novu/shared';
import { type ClipboardEvent, useCallback, useMemo, useRef, useState } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiCheckLine, RiClipboardLine, RiCloseLine, RiEyeOffLine, RiInformationLine } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { Textarea } from '@/components/primitives/textarea';
import { cn } from '@/utils/ui';
import type { IntegrationFormData } from '../types';
import {
  getSlackFieldDisplayName,
  isLikelySlackCredentialsBlock,
  type ParsedSlackCredentials,
  parseSlackCredentialsBlock,
  type SlackCredentialField,
} from './parse-slack-credentials-block';

const SLACK_FIELDS: SlackCredentialField[] = [
  CredentialsKeyEnum.ApplicationId,
  CredentialsKeyEnum.ClientId,
  CredentialsKeyEnum.SecretKey,
  CredentialsKeyEnum.SigningSecret,
];

const PREVIEW_GIF_SRC = '/images/agents/slack-credentials-preview.gif';

type ApplyOutcome = {
  filled: SlackCredentialField[];
  overwritten: SlackCredentialField[];
  invalid: SlackCredentialField[];
  /** Fields whose Slack value was still masked behind dots when pasted. */
  masked: SlackCredentialField[];
  unknownLines: string[];
};

type SlackCredentialsPasteProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  isReadOnly?: boolean;
};

/**
 * Smart-paste affordance for the Slack agent onboarding credentials form.
 *
 * Renders an inline tip card that recognizes the freeform "App Credentials"
 * block from Slack's app settings page and routes the parsed fields back into
 * the existing react-hook-form state. Clicking the card opens a paste box
 * below; pasting straight into any individual credential field also works
 * thanks to {@link useSlackCredentialsPasteFallback}.
 */
export function SlackCredentialsPaste({ control, setValue, isReadOnly }: SlackCredentialsPasteProps) {
  const credentials = useWatch({ control, name: 'credentials' });
  const [outcome, setOutcome] = useState<ApplyOutcome | null>(null);
  const [draft, setDraft] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);
  const [isPreviewLoaded, setIsPreviewLoaded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Synchronously mark the preview as loaded if the browser already has it
  // cached when the <img> mounts (the `onLoad` event would otherwise race).
  const handlePreviewRef = useCallback((node: HTMLImageElement | null) => {
    if (node?.complete && node.naturalWidth > 0) {
      setIsPreviewLoaded(true);
    }
  }, []);

  const handlePreviewLoaded = useCallback(() => {
    setIsPreviewLoaded(true);
  }, []);

  const apply = useCallback(
    (parsed: ParsedSlackCredentials): ApplyOutcome => {
      const filled: SlackCredentialField[] = [];
      const overwritten: SlackCredentialField[] = [];

      for (const key of parsed.matched) {
        const value = parsed.values[key];
        if (value === undefined) continue;

        const previous = credentials?.[key];
        if (previous && previous !== value) {
          overwritten.push(key);
        }

        setValue(`credentials.${key}`, value, {
          shouldDirty: true,
          shouldTouch: true,
          shouldValidate: true,
        });
        filled.push(key);
      }

      return {
        filled,
        overwritten,
        invalid: parsed.invalid,
        masked: parsed.masked,
        unknownLines: parsed.unknownLines,
      };
    },
    [credentials, setValue]
  );

  const handleParse = useCallback(
    (text: string) => {
      const parsed = parseSlackCredentialsBlock(text);

      if (parsed.matched.length === 0 && parsed.masked.length === 0) {
        setOutcome({
          filled: [],
          overwritten: [],
          invalid: [],
          masked: [],
          unknownLines: parsed.unknownLines,
        });

        return;
      }

      const result = apply(parsed);
      setOutcome(result);
      setDraft('');
      // Keep the paste box open when there are masked fields so the user can
      // re-paste after unmasking; collapse it on a clean fill.
      setIsExpanded(parsed.masked.length > 0);
    },
    [apply]
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const text = event.clipboardData.getData('text/plain');
      if (!isLikelySlackCredentialsBlock(text)) {
        return;
      }

      event.preventDefault();
      handleParse(text);
    },
    [handleParse]
  );

  const handleManualParse = useCallback(() => {
    handleParse(draft);
  }, [draft, handleParse]);

  const dismiss = useCallback(() => {
    setOutcome(null);
  }, []);

  const toggleExpanded = useCallback(() => {
    setIsExpanded((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => textareaRef.current?.focus());
      }

      return next;
    });
  }, []);

  if (isReadOnly) {
    return null;
  }

  return (
    <div className="border-neutral-100 bg-base mb-3 flex flex-col overflow-hidden rounded-lg border">
      <button
        type="button"
        onClick={toggleExpanded}
        aria-expanded={isExpanded}
        className={cn(
          'group flex w-full items-start gap-3 px-2 py-2 text-left transition-colors',
          'hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none'
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <span className="text-fg-muted" aria-hidden="true">
            <RiClipboardLine className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-fg-base text-label-xsmall-plus leading-4">Skip the back and forth.</p>
            <p className="text-fg-subtle text-label-xsmall-plus leading-4">
              Copy your credentials block from Slack and paste it in the first input below, we&apos;ll auto-fill the
              fields.
            </p>
          </div>
        </div>
        <div className="relative -mr-1 ml-auto h-[110px] w-[165px] shrink-0 self-center">
          <PreviewSkeleton isHidden={isPreviewLoaded} />
          <img
            ref={handlePreviewRef}
            src={PREVIEW_GIF_SRC}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={handlePreviewLoaded}
            onError={handlePreviewLoaded}
            className={cn(
              'border-neutral-100 absolute inset-0 block h-full w-full rounded border bg-base',
              'object-contain object-right transition-opacity duration-300 ease-out',
              isPreviewLoaded ? 'opacity-100' : 'opacity-0'
            )}
          />
        </div>
      </button>

      {isExpanded && (
        <div className="border-neutral-100 flex flex-col gap-2 border-t p-2">
          <Textarea
            ref={textareaRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={handlePaste}
            placeholder={
              'Paste the App Credentials section from Slack here.\nPasting straight into any field below works too.'
            }
            rows={6}
            className="font-mono text-xs"
          />
          <div className="flex justify-end">
            <Button type="button" size="2xs" mode="outline" disabled={!draft.trim()} onClick={handleManualParse}>
              Fill fields
            </Button>
          </div>
        </div>
      )}

      {outcome && (
        <div className="border-neutral-100 border-t p-2">
          <PasteOutcomeSummary outcome={outcome} onDismiss={dismiss} />
        </div>
      )}
    </div>
  );
}

function PreviewSkeleton({ isHidden }: { isHidden: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'border-neutral-100 bg-subtle absolute inset-0 block overflow-hidden rounded border',
        'transition-opacity duration-300 ease-out',
        isHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
      )}
    >
      <div className="flex h-full w-full flex-col gap-1.5 p-2">
        <div className="bg-neutral-200 h-2 w-1/3 animate-pulse rounded-sm" />
        <div className="bg-neutral-200 h-2 w-2/3 animate-pulse rounded-sm [animation-delay:120ms]" />
        <div className="bg-neutral-200 mt-1 h-3 w-full animate-pulse rounded-sm [animation-delay:240ms]" />
        <div className="bg-neutral-200 h-2 w-1/2 animate-pulse rounded-sm [animation-delay:360ms]" />
        <div className="bg-neutral-200 mt-auto h-3 w-full animate-pulse rounded-sm [animation-delay:480ms]" />
      </div>
    </div>
  );
}

type OutcomeTone = 'success' | 'warning' | 'info';

function getOutcomeTone({ masked, filled }: ApplyOutcome): OutcomeTone {
  if (masked.length > 0) return 'warning';
  if (filled.length === 0) return 'info';

  return 'success';
}

const TONE_ICON_CLASS: Record<OutcomeTone, string> = {
  success: 'text-success-base',
  warning: 'text-warning-base',
  info: 'text-warning-base',
};

function OutcomeIcon({ tone }: { tone: OutcomeTone }) {
  if (tone === 'warning') return <RiEyeOffLine className="size-4" />;
  if (tone === 'info') return <RiInformationLine className="size-4" />;

  return <RiCheckLine className="size-4" />;
}

function OutcomeHeadline({ tone, outcome }: { tone: OutcomeTone; outcome: ApplyOutcome }) {
  if (tone === 'warning') {
    return <MaskedFieldsHeadline outcome={outcome} />;
  }

  if (tone === 'info') {
    return (
      <p className="text-fg-base text-label-xsmall-plus">
        Couldn&apos;t recognize a Slack credentials block in the pasted text. Fill the fields below manually.
      </p>
    );
  }

  return (
    <p className="text-fg-base text-label-xsmall-plus">
      Filled {outcome.filled.length} of {SLACK_FIELDS.length} fields
      {formatOverwrittenSuffix(outcome.overwritten.length)}.
    </p>
  );
}

function formatOverwrittenSuffix(count: number): string {
  if (count === 0) return '';

  const noun = count === 1 ? 'value' : 'values';

  return ` · replaced ${count} existing ${noun}`;
}

function PasteOutcomeSummary({ outcome, onDismiss }: { outcome: ApplyOutcome; onDismiss: () => void }) {
  const tone = getOutcomeTone(outcome);
  const stillMissing = useMemo(
    () => SLACK_FIELDS.filter((field) => !outcome.filled.includes(field) && !outcome.masked.includes(field)),
    [outcome.filled, outcome.masked]
  );
  const showStillEmpty = tone === 'success' && stillMissing.length > 0;

  return (
    <div className="border-neutral-100 bg-base flex items-start gap-2 rounded-md border p-2">
      <span className={cn('mt-0.5', TONE_ICON_CLASS[tone])}>
        <OutcomeIcon tone={tone} />
      </span>
      <div className="flex flex-1 flex-col gap-1">
        <OutcomeHeadline tone={tone} outcome={outcome} />

        {showStillEmpty && (
          <p className="text-fg-muted text-label-xsmall-plus">
            Still empty: {stillMissing.map(getSlackFieldDisplayName).join(', ')}.
          </p>
        )}

        {outcome.invalid.length > 0 && (
          <p className="text-warning-base text-label-xsmall-plus">
            Double-check format: {outcome.invalid.map(getSlackFieldDisplayName).join(', ')}.
          </p>
        )}
      </div>
      <button
        type="button"
        className="text-fg-muted hover:text-fg-base cursor-pointer"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <RiCloseLine className="size-3.5" />
      </button>
    </div>
  );
}

function MaskedFieldsHeadline({ outcome }: { outcome: ApplyOutcome }) {
  const maskedNames = outcome.masked.map(getSlackFieldDisplayName);
  const filledCount = outcome.filled.length;
  const isSingular = maskedNames.length === 1;

  let headline: string;
  if (filledCount > 0) {
    headline = `Filled ${filledCount} of ${SLACK_FIELDS.length} fields: ${formatList(maskedNames)} still hidden.`;
  } else {
    headline = `${formatList(maskedNames)} ${isSingular ? 'is' : 'are'} still hidden behind dots.`;
  }

  return (
    <>
      <p className="text-fg-base text-label-xsmall-plus">{headline}</p>
      <p className="text-fg-subtle text-label-xsmall-plus leading-4">
        In Slack, click <span className="text-fg-base font-medium">Show</span> next to {formatList(maskedNames)} to
        reveal {isSingular ? 'it' : 'them'}, then paste again.
      </p>
    </>
  );
}

function formatList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;

  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}
