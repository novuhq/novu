import type { ReactNode } from 'react';
import { Button } from '@/components/primitives/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/primitives/dialog';

type DataPrivacyConfirmDialogProps = {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
  description: ReactNode;
  confirmButtonText: string;
  /** The dialog opens without a trigger, so focus goes back to this element when it closes. */
  returnFocusId: string;
};

/** The compact confirm of the Data privacy settings: title and description over a grey Cancel / confirm bar. */
export function DataPrivacyConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmButtonText,
  returnFocusId,
}: DataPrivacyConfirmDialogProps) {
  return (
    <Dialog modal open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <DialogContent
        hideCloseButton
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(returnFocusId)?.focus();
        }}
        className="bg-base w-[420px] gap-0 overflow-hidden rounded-xl border-0 p-0 shadow-[0_8px_24px_0_#0d121a14]"
      >
        <div className="flex flex-col gap-1.5 p-5">
          <DialogTitle className="text-label-medium-plus text-fg-base font-medium tracking-[-0.084px]">
            {title}
          </DialogTitle>
          <DialogDescription className="text-paragraph-xsmall text-fg-subtle">{description}</DialogDescription>
        </div>
        {/* DialogFooter's negative margins and spacing are built for the default p-4 content. */}
        <div className="bg-subtle border-base flex justify-end gap-2 border-t p-3">
          <DialogClose asChild>
            <Button
              type="button"
              variant="secondary"
              mode="outline"
              size="2xs"
              className="rounded-6 px-[15px]"
              onClick={(e) => e.stopPropagation()}
            >
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="primary"
            mode="gradient"
            size="2xs"
            className="rounded-6 after:rounded-6 px-[11px]"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onConfirm();
            }}
          >
            {confirmButtonText}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
