import { type ReactNode, useState } from 'react';
import { ConfirmationModal } from '@/components/confirmation-modal';
import { openInNewTab } from '@/utils/url';

/** A link from the Copilot to another site, in its reply or on its card: it opens in a new tab once the user confirms. */
export function CopilotExternalLink({
  href,
  className,
  title,
  children,
}: {
  href: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={title}
        className={className}
        onClick={(event) => {
          event.preventDefault();
          setIsConfirmOpen(true);
        }}
      >
        {children}
      </a>
      <ConfirmationModal
        open={isConfirmOpen}
        onOpenChange={setIsConfirmOpen}
        onConfirm={() => {
          openInNewTab(href);
          setIsConfirmOpen(false);
        }}
        title="Open external link?"
        description={
          <>
            You're about to visit an external website:{' '}
            <span className="break-all font-mono text-xs text-text-strong">{href}</span>
          </>
        }
        confirmButtonText="Open link"
      />
    </>
  );
}
