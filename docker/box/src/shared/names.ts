export const HOST = 'novu-box-hub';
// The hub's own address, whose Custom Domain carries the certificate for *.box.novu-staging.co.
export const DOMAIN = 'box.novu-staging.co';
export const SLACK_HOST = `slack.${DOMAIN}`;
const API = '-api';
const APP = '-app';
const SUFFIXES = [API, APP];

export function boxOrigin(box: string): string {
  return `https://${box}.${DOMAIN}`;
}

export function apiOrigin(box: string): string {
  return `https://${box}${API}.${DOMAIN}`;
}

export function appOrigin(box: string): string {
  return `https://${box}${APP}.${DOMAIN}`;
}

// A box name can't be `slack` or end in -api or -app, so every host under DOMAIN is the hub, Slack, or one box.
export function isBoxName(box: string): boolean {
  return (
    /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(box) &&
    box !== 'slack' &&
    !SUFFIXES.some((suffix) => box.endsWith(suffix))
  );
}

// A PR forces flags on in its box with a line in its description: `Box flags: IS_A_ENABLED, IS_B_ENABLED`.
export function boxFlagsOf(description: string | null | undefined): Array<string> {
  const line = /^Box flags:(.*)$/im.exec(description ?? '')?.[1] ?? '';

  return line.split(/[\s,`]+/).filter(Boolean);
}

export function prBox(number: number): string {
  return `pr-${number}`;
}

export function prOfBox(box: string): number | null {
  const number = /^pr-(\d+)$/.exec(box)?.[1];

  return number ? Number(number) : null;
}

export function boxOfHost(hostname: string): string | null {
  if (!hostname.endsWith(`.${DOMAIN}`)) return null;
  const label = hostname.slice(0, -DOMAIN.length - 1);
  const suffix = SUFFIXES.find((end) => label.endsWith(end));
  const box = suffix ? label.slice(0, -suffix.length) : label;

  return isBoxName(box) ? box : null;
}

export function boxOfOrigin(origin: string): string {
  return boxOfHost(new URL(origin).hostname) ?? '';
}

export const SEED_EMAIL = 'agent@novu.co';

// Clerk's development instance holds 100 users, everyone's included, and every box shares it. At this many the
// cleanup makes room, which leaves some for sign-ups, which it can't run before.
export const CLERK_USERS_LIMIT = 70;

// Box names have no dots, so the box is everything between `+` and the last dot.
const TEST_USER = /^agent\+([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.([a-z0-9]{6})@novu\.co$/;

export function testUserEmail(box: string, id: string): string {
  return `agent+${box}.${id}@novu.co`;
}

export function boxOfTestUser(email: string): string | null {
  return email.match(TEST_USER)?.[1] ?? null;
}

export const SECRETS = [
  'CLERK_SECRET_KEY',
  'BOX_SEED_PASSWORD',
  'STRIPE_API_KEY',
  'LAUNCH_DARKLY_SDK_KEY',
  'NOVU_MANAGED_CLAUDE_API_KEY',
  'BULL_MQ_PRO_NPM_TOKEN',
  'NX_CLOUD_ACCESS_TOKEN',
] as const;
export type SecretName = (typeof SECRETS)[number];

export const EXIT_MARK = '__BOX_EXIT__';

export const BOX_CLI = ['node', '/opt/box/src/box/main.ts'];

export function detached(cmd: ReadonlyArray<string>, log: string): Array<string> {
  return ['sh', '-c', 'mkdir -p /data/logs && setsid nohup "$@" > "$0" 2>&1 < /dev/null &', log, ...cmd];
}

export function bearer(request: Request): string | undefined {
  return request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
}

export const OIDC_AUDIENCE = 'novu-box';
