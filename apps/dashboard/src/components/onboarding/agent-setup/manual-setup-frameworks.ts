import { type IEnvironment, isSubscriberTokensRequired } from '@novu/shared';
import { type GuideIdentity, INBOX_IDENTITY, type InboxAuth } from '@/utils/subscriber-token-setup';

/** The frameworks of the manual setup, in the order the picker shows them. */
export const MANUAL_SETUP_FRAMEWORKS = [
  { id: 'nextjs', label: 'Next.js', packageName: '@novu/nextjs', fileName: 'Inbox.tsx' },
  { id: 'react', label: 'React', packageName: '@novu/react', fileName: 'Inbox.tsx' },
  { id: 'remix', label: 'Remix', packageName: '@novu/react', fileName: 'Inbox.tsx' },
  { id: 'svelte', label: 'Svelte', packageName: '@novu/js', fileName: 'Inbox.svelte' },
  { id: 'angular', label: 'Angular', packageName: '@novu/js', fileName: 'app.component.ts' },
  { id: 'javascript', label: 'JavaScript', packageName: '@novu/js', fileName: 'app.js' },
] as const;

export type ManualSetupFramework = (typeof MANUAL_SETUP_FRAMEWORKS)[number];
export type ManualSetupFrameworkId = ManualSetupFramework['id'];

export const PACKAGE_MANAGERS = ['npm', 'yarn', 'pnpm'] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

const INSTALL_COMMANDS: Record<PackageManager, string> = {
  npm: 'npm install',
  yarn: 'yarn add',
  pnpm: 'pnpm add',
};

/** The backend package that creates subscriber tokens. It is installed only when the Inbox signs users in with them. */
const TOKEN_PACKAGE = '@novu/api';

export function buildInstallCommand(
  framework: ManualSetupFramework,
  packageManager: PackageManager,
  identity: GuideIdentity['kind']
): string {
  const packages = identity === 'token' ? `${framework.packageName} ${TOKEN_PACKAGE}` : framework.packageName;

  return `${INSTALL_COMMANDS[packageManager]} ${packages}`;
}

/**
 * The setup runs on Development, which accepts a plain subscriber id. The token route is a step only when the
 * environment refuses a plain subscriber id: it requires tokens, or its Inbox integration requires a hash.
 */
export function manualSetupIdentity(
  auth: InboxAuth,
  environment: Pick<IEnvironment, 'subscriberTokens'> | undefined,
  requiresHash = false
): GuideIdentity {
  const needsToken = auth === 'token' && (requiresHash || isSubscriberTokensRequired(environment));

  return INBOX_IDENTITY[needsToken ? 'token' : 'none'].guide;
}

export type InboxSnippetInput = {
  applicationIdentifier: string;
  subscriberId: string;
  /** How the Inbox knows the user: a subscriber id, or a token from the app's own route. */
  identity: Pick<GuideIdentity, 'kind' | 'jsxProp' | 'objectProp'>;
  /** Present only when the API is not Novu's default one, for example in the EU region. */
  backendUrl?: string;
  /** Present only when the WebSocket host is not Novu's default one. */
  socketUrl?: string;
};

export type InboxSnippet = {
  code: string;
  /** The values Novu filled in. The screen shows them brighter than the rest of the code. */
  filledValues: string[];
};

const SUBSCRIBER_ID_PLACEHOLDER = 'YOUR_SUBSCRIBER_ID';

function jsxSnippet(packageName: string, input: InboxSnippetInput, router?: { importFrom: string }): string {
  const props = [
    `applicationIdentifier="${input.applicationIdentifier}"`,
    input.identity.jsxProp(input.subscriberId),
    ...(input.backendUrl ? [`backendUrl="${input.backendUrl}"`] : []),
    ...(input.socketUrl ? [`socketUrl="${input.socketUrl}"`] : []),
    ...(router ? ['routerPush={(path: string) => navigate(path)}'] : []),
  ];
  // Two props fit on one line. More than that go one to a line.
  const inbox =
    props.length <= 2
      ? `    <Inbox ${props.join(' ')} />`
      : ['    <Inbox', ...props.map((prop) => `      ${prop}`), '    />'].join('\n');

  return [
    `import { Inbox } from '${packageName}';`,
    ...(router ? [`import { useNavigate } from '${router.importFrom}';`] : []),
    '',
    'export function Novu() {',
    ...(router ? ['  const navigate = useNavigate();', ''] : []),
    '  return (',
    inbox,
    '  );',
    '}',
  ].join('\n');
}

// The options of `new NovuUI(...)`, each on its own line.
function novuUiOptions(input: InboxSnippetInput, indent: string): string {
  return [
    `applicationIdentifier: '${input.applicationIdentifier}',`,
    input.identity.objectProp.replace(SUBSCRIBER_ID_PLACEHOLDER, input.subscriberId),
    ...(input.backendUrl ? [`backendUrl: '${input.backendUrl}',`] : []),
    ...(input.socketUrl ? [`socketUrl: '${input.socketUrl}',`] : []),
  ]
    .map((option) => `${indent}${option}`)
    .join('\n');
}

function javascriptSnippet(input: InboxSnippetInput): string {
  return `import { NovuUI } from '@novu/js/ui';

const novu = new NovuUI({
  options: {
${novuUiOptions(input, '    ')}
  },
});

novu.mountComponent({
  name: 'Inbox',
  props: {},
  element: document.getElementById('notification-inbox'),
});`;
}

function angularSnippet(input: InboxSnippetInput): string {
  return `import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild } from '@angular/core';
import { NovuUI } from '@novu/js/ui';

@Component({
  selector: 'app-root',
  standalone: true,
  template: '<div #notificationInbox></div>',
})
export class AppComponent implements AfterViewInit, OnDestroy {
  @ViewChild('notificationInbox') notificationInbox!: ElementRef<HTMLElement>;
  private novu?: NovuUI;

  ngAfterViewInit() {
    this.novu = new NovuUI({
      options: {
${novuUiOptions(input, '        ')}
      },
    });

    this.novu.mountComponent({
      name: 'Inbox',
      props: {},
      element: this.notificationInbox.nativeElement,
    });
  }

  ngOnDestroy() {
    this.novu?.unmount();
  }
}`;
}

function svelteSnippet(input: InboxSnippetInput): string {
  return `<script lang="ts">
  import { onMount } from 'svelte';
  import { NovuUI } from '@novu/js/ui';

  let element: HTMLElement;

  onMount(() => {
    const novu = new NovuUI({
      options: {
${novuUiOptions(input, '        ')}
      },
    });

    novu.mountComponent({ name: 'Inbox', props: {}, element });

    return () => novu.unmount();
  });
</script>

<div bind:this={element}></div>`;
}

/** The Inbox code of a framework, with the keys of the user's Development environment in it. */
export function buildInboxSnippet(frameworkId: ManualSetupFrameworkId, input: InboxSnippetInput): InboxSnippet {
  const code = {
    nextjs: () => jsxSnippet('@novu/nextjs', input),
    react: () => jsxSnippet('@novu/react', input, { importFrom: 'react-router-dom' }),
    remix: () => jsxSnippet('@novu/react', input, { importFrom: '@remix-run/react' }),
    svelte: () => svelteSnippet(input),
    angular: () => angularSnippet(input),
    javascript: () => javascriptSnippet(input),
  }[frameworkId]();

  return {
    code,
    filledValues: [
      input.applicationIdentifier,
      ...(input.identity.kind === 'subscriberId' ? [input.subscriberId] : []),
    ],
  };
}

const HOW_IT_OPENS_LINKS: Record<ManualSetupFrameworkId, string> = {
  nextjs: 'It uses the Next.js router to open links from notifications.',
  react:
    'It uses React Router to open links from notifications. With another router, give its navigate function to routerPush.',
  remix: 'It uses the Remix router to open links from notifications.',
  svelte: 'It mounts the Inbox into an element of your component.',
  angular: 'It mounts the Inbox into an element of your component.',
  javascript: 'It mounts the Inbox into an element of your page.',
};

/** What the Inbox code step says under its title. */
export function describeInboxSnippet(frameworkId: ManualSetupFrameworkId, identity: GuideIdentity['kind']): string {
  const filledIn =
    identity === 'token'
      ? 'Your Development application identifier is filled in, and the Inbox signs users in through the token route below.'
      : 'Your Development keys are filled in.';

  return `${filledIn} ${HOW_IT_OPENS_LINKS[frameworkId]}`;
}

const BACKEND_TOKEN_ROUTE = {
  fileName: 'novu-token.ts',
  note: 'Serve this handler from your backend as POST /api/novu-token. A browser-only app has no place for it: the secret key must stay on a server.',
};

const TOKEN_ROUTES: Record<ManualSetupFrameworkId, { fileName: string; note: string }> = {
  nextjs: {
    fileName: 'app/api/novu-token/route.ts',
    note: 'Add this file to your app. Next.js then serves it as POST /api/novu-token.',
  },
  remix: {
    fileName: 'app/routes/api.novu-token.ts',
    note: 'Add this file to your app, and export the handler as the action of the route: export const action = ({ request }) => POST(request). Remix then serves it as POST /api/novu-token.',
  },
  react: BACKEND_TOKEN_ROUTE,
  svelte: BACKEND_TOKEN_ROUTE,
  angular: BACKEND_TOKEN_ROUTE,
  javascript: BACKEND_TOKEN_ROUTE,
};

/** Where the token route goes in an app of this framework, and how the app serves it at the path the Inbox calls. */
export function describeTokenRoute(frameworkId: ManualSetupFrameworkId): { fileName: string; note: string } {
  return TOKEN_ROUTES[frameworkId];
}

/** The Prism language of a snippet's file. Svelte has no grammar of its own there, and is close to HTML. */
export function languageOfFile(fileName: string): 'markup' | 'jsx' | 'tsx' {
  if (fileName.endsWith('.svelte')) return 'markup';
  if (fileName.endsWith('.js')) return 'jsx';

  return 'tsx';
}

export type CodeSegment = { text: string; isFilled: boolean };

/** The code cut at the filled-in values, so the screen can show them brighter. */
export function splitAtFilledValues(code: string, filledValues: string[]): CodeSegment[] {
  const values = filledValues.filter(Boolean);

  if (values.length === 0) return [{ text: code, isFilled: false }];

  const segments: CodeSegment[] = [];
  let rest = code;

  while (rest) {
    const next = values
      .map((value) => ({ value, index: rest.indexOf(value) }))
      .filter((match) => match.index !== -1)
      .sort((a, b) => a.index - b.index)[0];

    if (!next) {
      segments.push({ text: rest, isFilled: false });
      break;
    }

    if (next.index > 0) segments.push({ text: rest.slice(0, next.index), isFilled: false });

    segments.push({ text: next.value, isFilled: true });
    rest = rest.slice(next.index + next.value.length);
  }

  return segments;
}
