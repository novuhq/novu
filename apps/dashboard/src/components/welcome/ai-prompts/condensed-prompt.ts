import { type GuideIdentity, INBOX_IDENTITY, type InboxAuth, type InboxPlatform } from '@/utils/subscriber-token-setup';

const FRAMEWORK_PACKAGES: Record<string, string> = {
  'Next.js': '@novu/nextjs',
  React: '@novu/react',
  Remix: '@novu/react',
  Native: '@novu/react-native',
  Angular: '@novu/js',
  JavaScript: '@novu/js',
  Vue: '@novu/js',
};

const FRAMEWORK_DOCS: Record<string, string> = {
  'Next.js': 'https://docs.novu.co/platform/quickstart/nextjs',
  React: 'https://docs.novu.co/platform/quickstart/react',
  Remix: 'https://docs.novu.co/platform/quickstart/remix',
  Native: 'https://docs.novu.co/platform/sdks/react-native',
  Angular: 'https://docs.novu.co/platform/quickstart/angular',
  JavaScript: 'https://docs.novu.co/platform/quickstart/vanilla-js',
  Vue: 'https://docs.novu.co/platform/quickstart/vue',
};

type CondensedSetup = { frameworkName: string; applicationIdentifier: string; subscriberId: string; auth: InboxAuth };

function getFrameworkCodeSnippet(
  { frameworkName, applicationIdentifier, subscriberId }: CondensedSetup,
  identity: GuideIdentity,
  platform: InboxPlatform
): string {
  switch (frameworkName) {
    case 'Next.js':
      return `'use client';
import { Inbox } from '@novu/nextjs';

export default function NotificationInbox() {
  return (
    <Inbox
      applicationIdentifier="${applicationIdentifier}"
      ${identity.jsxProp(subscriberId)}
    />
  );
}`;
    case 'React':
      return `import { Inbox } from '@novu/react';
import { useNavigate } from 'react-router-dom';

export default function NotificationInbox() {
  const navigate = useNavigate();

  return (
    <Inbox
      applicationIdentifier="${applicationIdentifier}"
      ${identity.jsxProp(subscriberId)}
      routerPush={(path) => navigate(path)}
    />
  );
}`;
    default:
      return `import { Inbox } from '${FRAMEWORK_PACKAGES[frameworkName] ?? '@novu/js'}';

// applicationIdentifier: "${applicationIdentifier}"
${identity.condensed.comment(subscriberId, platform)}`;
  }
}

/** The short prompt behind the guide's "Open in Cursor" link. */
export function buildCondensedPrompt(setup: CondensedSetup): string {
  const { frameworkName, subscriberId } = setup;
  const identity = INBOX_IDENTITY[setup.auth].guide;
  const pkg = FRAMEWORK_PACKAGES[frameworkName] ?? '@novu/js';
  const docs = FRAMEWORK_DOCS[frameworkName] ?? 'https://docs.novu.co';
  const platform: InboxPlatform = frameworkName === 'Native' ? 'native' : 'web';
  const snippet = getFrameworkCodeSnippet(setup, identity, platform);

  return `# Add Novu Inbox to ${frameworkName} App

Install \`${pkg}\`. Add the \`<Inbox />\` component to your header, navbar, or sidebar.

Latest docs: ${docs}

## Install

\`\`\`bash
npm install ${pkg}
\`\`\`

## Component

\`\`\`tsx
${snippet}
\`\`\`

${identity.condensed.section(subscriberId, platform)}

## Appearance

Extract design tokens from the host app (Tailwind config, CSS variables, theme objects) and apply via the appearance prop:

\`\`\`tsx
<Inbox
  appearance={{
    variables: {
      colorPrimary: '',
      colorForeground: '',
      colorBackground: '',
    },
  }}
/>
\`\`\`

Only set values extracted from the host app's design system. Do not add empty or placeholder values.

## Rules

ALWAYS:

- Detect the project's package manager and use it for installation
- Extract design tokens and apply via the appearance prop
- Place <Inbox /> inline in existing UI - no new pages or wrappers
- Use TypeScript, no comments, no empty props
- Follow ${frameworkName} conventions
- ${identity.condensed.rule}

NEVER:

- Add empty appearance values or placeholder props
- Create wrapper components or new pages just for the inbox
- Add code comments
- Introduce styles not in the host app
- Add unused props or imports

## Verify Before Responding

1. Is \`${pkg}\` installed with the project's package manager?
2. Is <Inbox /> placed inline in existing UI?
3. Are design tokens extracted and applied?
4. Are all props non-empty and properly typed?
5. ${identity.condensed.check}

If any fails, revise.`;
}
