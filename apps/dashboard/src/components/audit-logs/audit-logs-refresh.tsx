import { useState } from 'react';
import { UpdatedAgo } from '@/components/updated-ago';
import { useRefreshAuditLog } from '@/hooks/use-fetch-audit-events';

/**
 * When the list was last read, and a button that reads it again, as Workflow runs has. Only the button reads it again:
 * the list isn't read again when the browser tab gets focus back, since each read also asks Clerk and Svix what is gone.
 * Where the bar is narrow, as on a phone, only the button shows.
 */
export function AuditLogsRefresh({ updatedAt }: { updatedAt: number }) {
  const refresh = useRefreshAuditLog();
  // While another filter's first page loads, the list still shows the last page, and the label keeps that page's time.
  const [shownAt, setShownAt] = useState(updatedAt);

  if (updatedAt && updatedAt !== shownAt) {
    setShownAt(updatedAt);
  }

  if (!shownAt) {
    return null;
  }

  return <UpdatedAgo lastUpdated={new Date(shownAt)} onRefresh={refresh} labelClassName="@max-xl:hidden" />;
}
