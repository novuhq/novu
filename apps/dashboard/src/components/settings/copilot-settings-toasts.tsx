import { RiInformationFill } from 'react-icons/ri';
import { ToastClose, ToastIcon } from '@/components/primitives/sonner';
import { showToast } from '@/components/primitives/sonner-helpers';
import { type CopilotToastKind, getCopilotToastCopy } from './copilot-settings-utils';

/** Confirms that Copilot was turned on or off for the whole organization. */
export function showCopilotSwitchToast(kind: CopilotToastKind, organizationName: string) {
  const { title, body } = getCopilotToastCopy(kind, organizationName);

  showToast({
    variant: 'md',
    children: ({ close }) => (
      <>
        {kind === 'enabled' ? (
          <ToastIcon variant="success" />
        ) : (
          <RiInformationFill className="size-5 min-w-5 fill-icon-sub p-[2px]" aria-hidden />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-1">
          <span className="text-label-sm text-text-strong">{title}</span>
          <span className="text-paragraph-xs text-text-sub">{body}</span>
        </div>
        <ToastClose onClick={close} />
      </>
    ),
    options: { position: 'bottom-right' },
  });
}
