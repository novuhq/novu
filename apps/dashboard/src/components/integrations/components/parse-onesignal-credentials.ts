import { CredentialsKeyEnum } from '@novu/shared';
import { ASSIGNMENT_PATTERN, unquote } from './parse-resend-credentials';

type OneSignalCredentialField = CredentialsKeyEnum.ApplicationId | CredentialsKeyEnum.ApiKey;

type ParsedOneSignalCredentials = Partial<Record<OneSignalCredentialField, string>>;

/** OneSignal app ids are UUIDs. */
const APP_ID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
/** App API keys start with `os_v2_app_`. Organization keys can't send, so they are never read as the key. */
const APP_KEY_PATTERN = /\bos_v2_app_[A-Za-z0-9]{16,}/;
/** A variable named for OneSignal (`ONESIGNAL_…`, `NEXT_PUBLIC_ONE_SIGNAL_…`). */
const ONESIGNAL_NAME_PATTERN = /ONE_?SIGNAL/;
/** A variable that names a REST API key (`ONESIGNAL_REST_API_KEY`, `ONESIGNAL_API_KEY`, ...). */
const KEY_NAME_PATTERN = /API_?KEY|REST_?KEY/;
/** Variables for keys that can't send: the organization key and the legacy user auth key. */
const NOT_APP_KEY_NAME_PATTERN = /ORG|USER_?AUTH/;

type Assignment = { name: string; value: string };

/** The `KEY=value` lines of a block, skipping commented-out ones, which often hold an old app or key. */
function readAssignments(text: string): { lines: string[]; assignments: Assignment[] } {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const assignments = lines.flatMap((line) => {
    const assignment = line.match(ASSIGNMENT_PATTERN);
    if (!assignment) return [];
    const value = unquote(assignment[2]);

    return value ? [{ name: assignment[1].toUpperCase(), value }] : [];
  });

  return { lines, assignments };
}

/**
 * A legacy REST API key, which has no prefix of its own: only from a OneSignal variable that names an App API key,
 * so another provider's `…_API_KEY` in the same block is never taken.
 */
function isLegacyKeyAssignment({ name, value }: Assignment): boolean {
  return (
    ONESIGNAL_NAME_PATTERN.test(name) &&
    KEY_NAME_PATTERN.test(name) &&
    !NOT_APP_KEY_NAME_PATTERN.test(name) &&
    !/\s/.test(value)
  );
}

/**
 * True when pasted text is more than a bare value: an app id or App API key next to other things, as in a block
 * copied from a .env file, or a single OneSignal key variable. An id or a key on its own is left for the field it
 * was pasted into.
 */
export function isLikelyOneSignalCredentialsBlock(text: string): boolean {
  const trimmed = text.trim();
  if ((APP_ID_PATTERN.test(trimmed) || APP_KEY_PATTERN.test(trimmed)) && /[=:\n]/.test(trimmed)) return true;

  return readAssignments(trimmed).assignments.some(isLegacyKeyAssignment);
}

/**
 * Best-effort read of a block of environment variables: the app id and the App API key. A `os_v2_app_` key is found
 * wherever it is; a legacy REST API key only from a OneSignal variable that names it. The app id comes from a
 * OneSignal app variable first, then any app variable holding a UUID, then any UUID in the block.
 */
export function parseOneSignalCredentials(text: string): ParsedOneSignalCredentials {
  const parsed: ParsedOneSignalCredentials = {};
  const { lines, assignments } = readAssignments(text);

  const appKey = lines.join('\n').match(APP_KEY_PATTERN)?.[0] ?? assignments.find(isLegacyKeyAssignment)?.value;
  if (appKey) parsed[CredentialsKeyEnum.ApiKey] = appKey;

  const appIdFrom = (candidates: Assignment[]) =>
    candidates.find(({ name }) => /APP/.test(name))?.value.match(APP_ID_PATTERN)?.[0];
  const withAppId = assignments.filter(({ value }) => APP_ID_PATTERN.test(value));
  const appId =
    appIdFrom(withAppId.filter(({ name }) => ONESIGNAL_NAME_PATTERN.test(name))) ??
    appIdFrom(withAppId) ??
    // An app id outside a named variable, such as a line copied from OneSignal's Keys & IDs page.
    lines.join('\n').match(APP_ID_PATTERN)?.[0];
  if (appId) parsed[CredentialsKeyEnum.ApplicationId] = appId;

  return parsed;
}
