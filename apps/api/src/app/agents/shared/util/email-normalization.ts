const NO_WHITESPACE_OR_AT = /^[^\s@]+$/;

export function normalizeEmailForLookup(platformUserId: string): string {
  return platformUserId.trim().toLowerCase();
}

/**
 * `local@domain.tld`: one `@`, no whitespace, and a dot inside the domain. Checked piece by piece rather than with one
 * pattern, so a caller-supplied string can't make it backtrack.
 */
export function isValidEmailForLookup(email: string): boolean {
  const at = email.indexOf('@');
  if (at <= 0) {
    return false;
  }

  const local = email.slice(0, at);
  const domain = email.slice(at + 1);

  return NO_WHITESPACE_OR_AT.test(local) && NO_WHITESPACE_OR_AT.test(domain) && domain.slice(1, -1).includes('.');
}
