import { forwardRef, useState } from 'react';
import { isInCopilotSurface } from '@/components/copilot-web-chat/copilot-surface';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/primitives/sheet';
import { VisuallyHidden } from '@/components/primitives/visually-hidden';
import { SubscriberTabs } from '@/components/subscribers/subscriber-tabs';
import { useCombinedRefs } from '@/hooks/use-combined-refs';
import { useFormProtection } from '@/hooks/use-form-protection';
import { cn } from '../../utils/ui';

type SubscriberDrawerProps = {
  modal?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscriberId: string;
  readOnly?: boolean;
  closeOnSave?: boolean;
};

export const SubscriberDrawer = forwardRef<HTMLDivElement, SubscriberDrawerProps>((props, forwardedRef) => {
  const { modal = false, open, onOpenChange, subscriberId, readOnly = false, closeOnSave = false } = props;

  const {
    protectedOnValueChange,
    ProtectionAlert,
    ref: protectionRef,
  } = useFormProtection({
    onValueChange: onOpenChange,
  });

  const combinedRef = useCombinedRefs(forwardedRef, protectionRef);

  return (
    <>
      <Sheet open={open} modal={modal} onOpenChange={protectedOnValueChange}>
        {!modal && (
          <div
            className={cn('fade-in animate-in fixed inset-0 z-50 bg-black/20 transition-opacity duration-300', {
              'pointer-events-none opacity-0': !open,
            })}
          />
        )}
        {/* Ask Copilot keeps the focus in the Copilot composer, not in the drawer. */}
        <SheetContent
          ref={combinedRef}
          onOpenAutoFocus={(event) => {
            if (isInCopilotSurface(document.activeElement)) event.preventDefault();
          }}
        >
          <VisuallyHidden>
            <SheetTitle />
            <SheetDescription />
          </VisuallyHidden>
          <SubscriberTabs
            subscriberId={subscriberId}
            readOnly={readOnly}
            onCloseDrawer={() => onOpenChange(false)}
            closeOnSave={closeOnSave}
          />
        </SheetContent>
      </Sheet>

      {ProtectionAlert}
    </>
  );
});

type SubscriberDrawerButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  subscriberId: string;
  readOnly?: boolean;
  closeOnSave?: boolean;
  modal?: boolean;
};

export const SubscriberDrawerButton = (props: SubscriberDrawerButtonProps) => {
  const { subscriberId, onClick, readOnly = false, closeOnSave = false, modal = false, ...rest } = props;
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        {...rest}
        onClick={(e) => {
          setOpen(true);
          onClick?.(e);
        }}
      />
      <SubscriberDrawer
        modal={modal}
        open={open}
        onOpenChange={setOpen}
        subscriberId={subscriberId}
        readOnly={readOnly}
        closeOnSave={closeOnSave}
      />
    </>
  );
};
