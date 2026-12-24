import packageJson from '../../../package.json';

/**
 * Names the CLI to the Novu API on every call, such as `novu-cli/2.21.5`. The API's audit log reads it to show a change
 * as made with the CLI rather than through the API.
 */
export const NOVU_USER_AGENT_HEADERS: Readonly<Record<string, string>> = {
  'Novu-User-Agent': `novu-cli/${packageJson.version}`,
};
