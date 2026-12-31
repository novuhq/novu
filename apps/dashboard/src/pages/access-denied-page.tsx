import { RiArrowLeftLine, RiLock2Line } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';

export function AccessDeniedPage() {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center" data-error="true">
      <div className="flex w-full flex-col items-center gap-6">
        <div className="border-base bg-base text-fg-base flex size-10 items-center justify-center rounded-lg border">
          <RiLock2Line className="size-5" />
        </div>

        <div className="flex flex-col items-center gap-1 text-center">
          <h2 className="text-fg-base text-label-large-plus">You don’t have access to this page</h2>
          <p className="text-fg-muted text-label-xsmall-plus max-w-[367px]">
            Ask an owner or admin to change your role.
          </p>
        </div>

        <Button
          variant="secondary"
          mode="outline"
          size="xs"
          leadingIcon={RiArrowLeftLine}
          onClick={() => window.history.back()}
        >
          Go back
        </Button>
      </div>
    </div>
  );
}
