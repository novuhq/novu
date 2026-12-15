// Personal mailbox providers: an address there says nothing about the user's company, so the domain field starts
// empty for them. The API keeps the full list it refuses to enrich (`enrich-organization-brand.usecase.ts`).
const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'zoho.com',
  'yandex.com',
  'mail.ru',
  'qq.com',
  '163.com',
]);

const DOMAIN_PATTERN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const STORAGE_KEY = 'pendingOrganizationDomain';

/** `https://www.Acme.com/pricing` -> `acme.com`. Returns the input trimmed and lowercased when it has no such parts. */
export function normalizeOrganizationDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '');
}

export function isValidOrganizationDomain(domain: string): boolean {
  return DOMAIN_PATTERN.test(domain);
}

/** The company domain an email address suggests, or an empty string for a personal mailbox or a malformed address. */
export function getOrganizationDomainFromEmail(email: string | null | undefined): string {
  const parts = (email ?? '').trim().toLowerCase().split('@');

  if (parts.length !== 2) return '';

  const domain = parts[1];

  if (!isValidOrganizationDomain(domain) || PERSONAL_EMAIL_DOMAINS.has(domain)) return '';

  return domain;
}

// Second-level labels of country domains such as `acme.co.uk`, which are not the company's name.
const SECOND_LEVEL_LABELS = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);

/**
 * The organization name an email address suggests: `dana@acme.com` -> `Acme`, `dana@blue-sky.co.uk` -> `Blue Sky`.
 * An empty string for a personal mailbox or a malformed address.
 */
export function getOrganizationNameFromEmail(email: string | null | undefined): string {
  const labels = getOrganizationDomainFromEmail(email).split('.').slice(0, -1);

  if (labels.length > 1 && SECOND_LEVEL_LABELS.has(labels[labels.length - 1])) {
    labels.pop();
  }

  const label = labels[labels.length - 1] ?? '';

  return label
    .split('-')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

// The domain is saved on the organization by the API, which only knows the organization once it is provisioned.
// So it is kept here, with the organization it was typed for, and `useSavePendingOrganizationDomain` sends it.
export function storePendingOrganizationDomain(domain: string, externalOrganizationId: string): void {
  if (typeof window === 'undefined') return;

  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ domain, externalOrganizationId }));
}

/** The pending domain of this organization, or `null` when there is none or it belongs to another one. */
export function readPendingOrganizationDomain(externalOrganizationId: string): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const pending = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');

    if (pending?.externalOrganizationId !== externalOrganizationId || typeof pending.domain !== 'string') {
      return null;
    }

    return pending.domain;
  } catch {
    return null;
  }
}

export function clearPendingOrganizationDomain(): void {
  if (typeof window === 'undefined') return;

  sessionStorage.removeItem(STORAGE_KEY);
}
