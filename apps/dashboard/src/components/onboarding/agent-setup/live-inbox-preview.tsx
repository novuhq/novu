import { Inbox, InboxContent, type InboxProps, NovuProvider, useNovu } from '@novu/react';
import type { InboxTheme } from '@novu/shared';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { SOCKET_OPTIONS } from '@/config';
import { apiHostnameManager } from '@/utils/api-hostname-manager';
import type { LiveInbox } from './live-inbox';

// The Inbox fills the frame of the drawing instead of growing with its list.
const FRAME_ELEMENTS = {
  inboxContent: { maxHeight: '100%' },
  notificationListContainer: { minHeight: '100%' },
  notificationListEmptyNoticeContainer: { height: '100%' },
} as const;

const LOCALIZATION = { 'notifications.emptyNotice': 'Listening for your first notification' } as const;

type SessionStatus = 'pending' | 'ready' | 'refused';

function useSessionStatus(): SessionStatus {
  const novu = useNovu();
  const [status, setStatus] = useState<SessionStatus>(() => (novu.session ? 'ready' : 'pending'));

  useEffect(() => {
    setStatus(novu.session ? 'ready' : 'pending');

    return novu.on('session.initialize.resolved', ({ data }) => setStatus(data ? 'ready' : 'refused'));
  }, [novu]);

  return status;
}

// The preview is a picture of the user's Inbox: it cannot be clicked or focused, so nothing in it is marked as read.
function setInert(element: HTMLDivElement | null) {
  element?.setAttribute('inert', '');
}

function SessionGate({ theme, fallback }: { theme?: InboxTheme; fallback: ReactNode }) {
  const status = useSessionStatus();
  const appearance = useMemo<InboxProps['appearance']>(
    () => ({ variables: theme?.variables, elements: FRAME_ELEMENTS }),
    [theme?.variables]
  );

  // An environment that asks for a subscriber hash or token refuses this session. The drawing stays then.
  if (status !== 'ready') return <>{fallback}</>;

  return (
    <div
      ref={setInert}
      className="nv-no-scrollbar h-[480px] w-[375px] overflow-hidden rounded-lg border border-[#e1e4ea] bg-white"
      style={{ fontFamily: theme?.fontFamily, backgroundColor: theme?.variables?.colorBackground }}
    >
      <Inbox appearance={appearance} localization={LOCALIZATION}>
        <InboxContent />
      </Inbox>
    </div>
  );
}

/**
 * The real `<Inbox />`, signed in as the subscriber of the user's app and with the look that app reported. It shows
 * what the app shows, and a new notification arrives here as it does there. `fallback` is drawn until the session
 * starts, and stays when the session is refused.
 */
export function LiveInboxPreview({ inbox, fallback }: { inbox: LiveInbox; fallback: ReactNode }) {
  return (
    <NovuProvider
      applicationIdentifier={inbox.applicationIdentifier}
      subscriber={inbox.subscriberId}
      context={inbox.context}
      backendUrl={apiHostnameManager.getHostname()}
      socketUrl={apiHostnameManager.getWebSocketHostname()}
      socketOptions={SOCKET_OPTIONS}
    >
      <SessionGate theme={inbox.theme} fallback={fallback} />
    </NovuProvider>
  );
}
