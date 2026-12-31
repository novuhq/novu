import { useEffect, useMemo, useRef, useState } from 'react';
import { RiCheckboxCircleFill, RiFileCopyLine } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { type PayloadLine, type PayloadTokenKind, payloadLines } from './audit-event-payload-lines';
import { MoreItems } from './audit-show-more';

/** Lines of the payload the drawer shows before "Show N more lines": the event's id, action, time and organization. */
const VISIBLE_LINES = 5;

/** The design's JSON colors: keys dark grey, strings purple, numbers and literals orange, punctuation light grey. */
const TOKEN_COLORS: Record<PayloadTokenKind, string> = {
  key: 'text-fg-subtle',
  string: 'text-feature-base',
  number: 'text-warning-base',
  literal: 'text-warning-base',
  punctuation: 'text-fg-muted',
  space: '',
};

/**
 * The event as JSON with line numbers, its changes marked the way the design shows them. The first lines always show;
 * the others wait behind "Show N more lines".
 */
export function AuditEventPayload({ payload }: { payload: string }) {
  const lines = useMemo(() => payloadLines(payload), [payload]);

  return (
    <div className="flex flex-col pt-2.5">
      <PayloadLines lines={lines.slice(0, VISIBLE_LINES)} />
      <MoreItems label={`Show ${lines.length - VISIBLE_LINES} more lines`} className="mb-2.5">
        <PayloadLines lines={lines.slice(VISIBLE_LINES)} />
      </MoreItems>
    </div>
  );
}

function PayloadLines({ lines }: { lines: PayloadLine[] }) {
  return (
    <div className="font-code text-label-xsmall-plus tracking-[-0.24px]">
      {lines.map((line) => (
        <div key={line.number} className="relative flex gap-3 px-3">
          {line.isChange && (
            <>
              <span className="bg-feature-lighter absolute inset-0 opacity-55" aria-hidden />
              <span className="bg-feature-base absolute inset-y-0 left-0 w-0.5" aria-hidden />
            </>
          )}
          <span className="text-fg-disabled relative w-5 shrink-0 select-none text-right">{line.number}</span>
          <span className="relative min-w-0 flex-1 whitespace-pre-wrap break-all">
            {line.tokens.map((token) => (
              <span key={token.start} className={TOKEN_COLORS[token.kind]}>
                {token.text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The payload card's "Copy" button: the icon turns into a check for a moment once the JSON is copied. */
export function CopyPayloadButton({ payload }: { payload: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(payload);
      setIsCopied(true);
      clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setIsCopied(false), 1500);
    } catch {
      setIsCopied(false);
    }
  };

  return (
    <Button
      variant="secondary"
      mode="ghost"
      size="2xs"
      className="h-6 gap-1 rounded-[6px] pl-1.5 pr-2"
      aria-label="Copy payload"
      onClick={() => void copy()}
    >
      {/* The icon zooms in as it swaps, by CSS: Motion's fades end on a frame that blinks. */}
      <span
        key={isCopied ? 'copied' : 'copy'}
        className="flex animate-in fade-in-0 zoom-in-50 duration-150 ease-out motion-reduce:animate-none"
      >
        {isCopied ? (
          <RiCheckboxCircleFill className="text-success size-3.5" />
        ) : (
          <RiFileCopyLine className="text-fg-subtle size-3.5" />
        )}
      </span>
      Copy
    </Button>
  );
}
