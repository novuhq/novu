import type { ReactNode } from 'react';
import { RiInformationFill } from 'react-icons/ri';
import { ToastClose, ToastIcon } from '@/components/primitives/sonner';
import { showToast } from '@/components/primitives/sonner-helpers';
import type { CopilotSwitch } from './copilot-settings-utils';

function showCopilotToast({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  showToast({
    variant: 'md',
    children: ({ close }) => (
      <>
        {icon}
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

export function showCopilotEnabledToast(organizationName: string, copilotSwitch: CopilotSwitch = 'dashboard') {
  showCopilotToast({
    icon: <ToastIcon variant="success" />,
    ...(copilotSwitch === 'slack'
      ? {
          title: `Copilot enabled in Slack for ${organizationName}`,
          body: 'Members can now @Novu in channels where the app is installed.',
        }
      : {
          title: `Copilot enabled for ${organizationName}`,
          body: 'Everyone can now ask about runs, workflows and subscribers.',
        }),
  });
}

export function showCopilotTurnedOffToast(organizationName: string, copilotSwitch: CopilotSwitch = 'dashboard') {
  showCopilotToast({
    icon: <RiInformationFill className="size-5 min-w-5 fill-icon-sub p-[2px]" aria-hidden />,
    ...(copilotSwitch === 'slack'
      ? { title: `Copilot turned off in Slack for ${organizationName}`, body: 'It no longer answers @Novu in Slack.' }
      : {
          title: `Copilot turned off for ${organizationName}`,
          body: 'In the dashboard, it now only helps in the workflow editor.',
        }),
  });
}
