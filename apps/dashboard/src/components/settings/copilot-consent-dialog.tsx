import type { IconType } from 'react-icons';
import { RiCloseLine, RiDatabase2Line, RiSettings3Line, RiUser3Line } from 'react-icons/ri';
import { COPILOT_RAISED_SURFACE_SHADOW } from '@/components/copilot-web-chat/copilot-web-chat-utils';
import { BroomSparkle } from '@/components/icons/broom-sparkle';
import { Button } from '@/components/primitives/button';
import { CompactButton } from '@/components/primitives/button-compact';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/primitives/dialog';
import { cn } from '@/utils/ui';

const CONSENT_FACTS: { icon: IconType; title: string; detail: string }[] = [
  {
    icon: RiDatabase2Line,
    title: 'Reads workflows, subscribers and activity',
    detail: 'Only when someone asks a question',
  },
  {
    icon: RiUser3Line,
    title: 'Follows each person’s role',
    detail: 'Members can’t see or change more than they already can',
  },
  { icon: RiSettings3Line, title: 'Off anytime', detail: 'One toggle in Organization settings' },
];

type CopilotConsentDialogProps = {
  open: boolean;
  organizationName: string;
  isSaving: boolean;
  onApprove: () => void;
  onCancel: () => void;
};

/** An admin's approval for Copilot to process the organization's data, asked before turning it on. */
export function CopilotConsentDialog({
  open,
  organizationName,
  isSaving,
  onApprove,
  onCancel,
}: CopilotConsentDialogProps) {
  // The save can't be taken back once sent, so the dialog stays until it settles.
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !isSaving) {
      onCancel();
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent hideCloseButton className="flex w-[520px] flex-col gap-0 overflow-hidden rounded-xl! p-0">
        <div className="flex items-center gap-2.5 border-b border-stroke-soft py-3 pl-5 pr-3">
          <BroomSparkle className="size-5 shrink-0" aria-hidden />
          <DialogTitle className="min-w-0 flex-1 text-label-md font-medium tracking-normal text-text-strong">
            Allow Copilot to use {organizationName}’s data
          </DialogTitle>
          <CompactButton size="lg" variant="ghost" icon={RiCloseLine} onClick={onCancel} disabled={isSaving}>
            <span className="sr-only">Close</span>
          </CompactButton>
        </div>

        <div className="flex flex-col gap-5 px-5 pb-5 pt-4">
          <DialogDescription asChild>
            <div className="flex flex-col gap-1.5 text-paragraph-sm text-text-strong">
              <p>
                Copilot needs your approval to process {organizationName}’s data, including subscribers’ personal data,
                with AWS Bedrock.
              </p>
              <p className="font-medium">Your data is never used to train models.</p>
            </div>
          </DialogDescription>

          <div className="flex flex-col rounded-[10px] border border-stroke-white bg-bg-weak p-1">
            <span className="px-2 py-1.5 font-code text-code-xs uppercase text-text-sub">What this means</span>
            <ul className={cn('flex flex-col overflow-hidden rounded-md bg-bg-white', COPILOT_RAISED_SURFACE_SHADOW)}>
              {CONSENT_FACTS.map(({ icon: Icon, title, detail }) => (
                <li
                  key={title}
                  className="flex items-center gap-3 border-t border-stroke-soft px-3 py-2.5 first:border-t-0"
                >
                  <Icon className="size-4 shrink-0 text-icon-sub" aria-hidden />
                  <div className="flex min-w-0 flex-col">
                    <span className="text-label-sm text-text-strong">{title}</span>
                    <span className="text-paragraph-xs text-text-soft">{detail}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-stroke-soft px-5 py-3.5">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-paragraph-xs text-text-soft">
            <RiUser3Line className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Approving as an Admin for all of {organizationName}</span>
          </span>
          <Button
            type="button"
            variant="secondary"
            mode="outline"
            size="2xs"
            className="shrink-0"
            onClick={onCancel}
            disabled={isSaving}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            mode="filled"
            size="2xs"
            className="min-w-0"
            title={`Allow for ${organizationName}`}
            onClick={onApprove}
            isLoading={isSaving}
          >
            <span className="truncate">Allow for {organizationName}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
