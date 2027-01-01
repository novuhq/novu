import type { ReactNode } from 'react';
import { SetupButton, SetupStep, SetupStepperRail } from '@/components/agents/setup-guide-primitives';

const META_APPS_URL = 'https://developers.facebook.com/apps';
const META_SYSTEM_USERS_URL = 'https://business.facebook.com/settings/system-users';
const META_GET_STARTED_DOCS_URL = 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started';
const META_ACCESS_TOKENS_DOCS_URL =
  'https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens';

function DocsLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-fg-subtle underline">
      {children}
    </a>
  );
}

type WhatsAppManualSetupProps = {
  /** The WhatsApp Business credential fields. */
  credentialFields: ReactNode;
};

/** Manual setup for WhatsApp: create a Meta app, paste its credentials, then swap in a token that doesn't expire. */
export function WhatsAppManualSetup({ credentialFields }: WhatsAppManualSetupProps) {
  return (
    <SetupStepperRail className="-ml-3 pb-4">
      <SetupStep
        index={1}
        status="current"
        title="Create a Meta app"
        description={
          <span>
            Click <strong className="text-fg-subtle">Create App</strong> and select the{' '}
            <strong className="text-fg-subtle">Connect with customers through WhatsApp</strong> use case. See{' '}
            <DocsLink href={META_GET_STARTED_DOCS_URL}>Meta&apos;s get started guide</DocsLink>.
          </span>
        }
        extraContent={<SetupButton href={META_APPS_URL}>Meta App Dashboard</SetupButton>}
      />
      <SetupStep
        index={2}
        status="current"
        title="Paste your API credentials"
        description={
          <span>
            These live in your app on the Meta App Dashboard, not in Meta Business Suite. Open the app, go to{' '}
            <strong className="text-fg-subtle">Use cases &gt; Customize &gt; API Setup</strong> and copy the access
            token, Phone Number ID and WhatsApp Business Account ID. The App Secret is under{' '}
            <strong className="text-fg-subtle">App settings &gt; Basic</strong>.
          </span>
        }
        extraContent={credentialFields}
      />
      <SetupStep
        index={3}
        status="current"
        title="Use a never-expiring token"
        description={
          <span>
            The token from API Setup is temporary. Before you go live, create a System User token in Meta Business
            Settings. See <DocsLink href={META_ACCESS_TOKENS_DOCS_URL}>Meta&apos;s access tokens guide</DocsLink>.
          </span>
        }
        extraContent={<SetupButton href={META_SYSTEM_USERS_URL}>Open Business Settings</SetupButton>}
      />
    </SetupStepperRail>
  );
}
