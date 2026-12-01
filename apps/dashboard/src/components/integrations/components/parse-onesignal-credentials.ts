import { CredentialsKeyEnum } from '@novu/shared';
import { ASSIGNMENT_PATTERN, unquote } from './parse-resend-credentials';

type OneSignalCredentialField = CredentialsKeyEnum.ApplicationId | CredentialsKeyEnum.ApiKey;

type ParsedOneSignalCredentials = Partial<Record<OneSignalCredentialField, string>>;

/** OneSignal app ids are UUIDs. */
const APP_ID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
/** App API keys start with `os_v2_app_`. Organization keys can't send, so they are never read as the key. */
const APP_KEY_PATTERN = /\bos_v2_app_[A-Za-z0-9]{16,}/;
/** A variable that names the app's REST API key (`ONESIGNAL_REST_API_KEY`, `ONESIGNAL_API_KEY`, ...). */
const KEY_NAME_PATTERN = /API_?KEY|REST_?KEY/;
/** Variables for keys that can't send: the organization key and the legacy user auth key. */
const NOT_APP_KEY_NAME_PATTERN = /ORG|USER_?AUTH/;

/**
 * True when pasted text is more than a bare value: an app id or App API key next to other things, as in a block
 * copied from a .env file. An id or a key on its own is left for the field it was pasted into.
 */
export function isLikelyOneSignalCredentialsBlock(text: string): boolean {
  const trimmed = text.trim();

  return (APP_ID_PATTERN.test(trimmed) || APP_KEY_PATTERN.test(trimmed)) && /[=:\n]/.test(trimmed);
}

/**
 * Best-effort read of a block of environment variables: the app id and the App API key. A `os_v2_app_` key is found
 * wherever it is; a legacy REST API key only from a variable that names it.
 */
export function parseOneSignalCredentials(text: string): ParsedOneSignalCredentials {
  const parsed: ParsedOneSignalCredentials = {};
  // Commented-out lines often hold an old app or key, so they are not read.
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  const appKey = lines.join('\n').match(APP_KEY_PATTERN)?.[0];
  if (appKey) parsed[CredentialsKeyEnum.ApiKey] = appKey;

  for (const line of lines) {
    const assignment = line.match(ASSIGNMENT_PATTERN);
    if (!assignment) continue;

    const name = assignment[1].toUpperCase();
    const value = unquote(assignment[2]);
    if (!value) continue;

    const appId = value.match(APP_ID_PATTERN)?.[0];
    if (appId && /APP/.test(name)) {
      parsed[CredentialsKeyEnum.ApplicationId] ??= appId;
    } else if (!appKey && KEY_NAME_PATTERN.test(name) && !NOT_APP_KEY_NAME_PATTERN.test(name) && !/\s/.test(value)) {
      parsed[CredentialsKeyEnum.ApiKey] ??= value;
    }
  }

  // An app id outside a named variable, such as a line copied from OneSignal's Keys & IDs page.
  if (!parsed[CredentialsKeyEnum.ApplicationId]) {
    const appId = lines.join('\n').match(APP_ID_PATTERN)?.[0];
    if (appId) parsed[CredentialsKeyEnum.ApplicationId] = appId;
  }

  return parsed;
}
