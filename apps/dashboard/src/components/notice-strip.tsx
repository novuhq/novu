import { Fragment, type ReactNode } from 'react';
import { RiCloseLine } from 'react-icons/ri';
import { CompactButton } from '@/components/primitives/button-compact';
import { cn } from '@/utils/ui';

export type NoticeTone = 'error' | 'warning' | 'information';

const NOTICE_TONE_CLASS_NAME: Record<NoticeTone, { strip: string; action: string }> = {
  error: {
    strip: 'bg-error-base text-static-white',
    action: 'text-static-white',
  },
  warning: {
    strip: 'bg-warning-base text-static-black',
    action: 'text-static-black',
  },
  information: {
    strip: 'bg-information-base text-static-white',
    action: 'text-static-white',
  },
};

export function noticeActionClassName(tone: NoticeTone): string {
  return cn('text-label-xs gap-0.5', NOTICE_TONE_CLASS_NAME[tone].action);
}

type NoticeStripProps = {
  tone: NoticeTone;
  children: ReactNode;
  actions?: ReactNode[];
  onDismiss?: () => void;
};

export function NoticeStrip({ tone, children, actions, onDismiss }: NoticeStripProps) {
  return (
    <div
      className={cn(
        NOTICE_TONE_CLASS_NAME[tone].strip,
        'text-label-xs flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 bg-[linear-gradient(180deg,rgba(255,255,255,0.24)_0%,rgba(255,255,255,0)_100%)] px-3 py-1.5 text-center'
      )}
    >
      <span>{children}</span>
      {actions && actions.length > 0 && (
        <div className="flex items-center gap-1.5">
          {actions.map((action, index) => (
            <Fragment key={index}>
              {index > 0 && <span aria-hidden="true">·</span>}
              {action}
            </Fragment>
          ))}
        </div>
      )}
      {onDismiss && (
        <CompactButton
          variant="modifiable"
          size="sm"
          icon={RiCloseLine}
          className={NOTICE_TONE_CLASS_NAME[tone].action}
          aria-label="Dismiss"
          onClick={onDismiss}
        />
      )}
    </div>
  );
}
