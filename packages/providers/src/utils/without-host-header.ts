/**
 * Headers from a subscriber's endpoint or a trigger must not pick the site a request reaches: a `Host` header can
 * send the credentials next to it to another site behind the same address.
 */
export function withoutHostHeader(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  return headers && Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'host'));
}
