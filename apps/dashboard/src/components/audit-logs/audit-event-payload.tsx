import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RiCheckboxCircleFill, RiFileCopyLine } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { type PayloadTokenKind, payloadLines } from './audit-event-payload-lines';

/** The design's JSON colors: keys dark grey, strings purple, numbers and literals orange, punctuation light grey. */
const TOKEN_COLORS: Record<PayloadTokenKind, string> = {
  key: 'text-text-sub',
  string: 'text-feature-base',
  number: 'text-warning-base',
  literal: 'text-warning-base',
  punctuation: 'text-text-soft',
  space: '',
};

/** The event as JSON with line numbers, its changes marked the way the design shows them. */
export function AuditEventPayload({ payload }: { payload: string }) {
  const lines = useMemo(() => payloadLines(payload), [payload]);

  return (
    <div className="font-code text-label-xs pb-3 pt-2.5 tracking-[-0.24px]">
      {lines.map((line) => (
        <div key={line.number} className="relative flex gap-3 px-3">
          {line.isChange && (
            <>
              <span className="bg-feature-lighter absolute inset-0 opacity-55" aria-hidden />
              <span className="bg-feature-base absolute inset-y-0 left-0 w-0.5" aria-hidden />
            </>
          )}
          <span className="text-text-disabled relative w-5 shrink-0 select-none text-right">{line.number}</span>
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
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={isCopied ? 'copied' : 'copy'}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.6 }}
          transition={{ duration: 0.12, ease: 'easeOut' }}
          className="flex"
        >
          {isCopied ? (
            <RiCheckboxCircleFill className="text-success size-3.5" />
          ) : (
            <RiFileCopyLine className="text-icon-sub size-3.5" />
          )}
        </motion.span>
      </AnimatePresence>
      Copy
    </Button>
  );
}
