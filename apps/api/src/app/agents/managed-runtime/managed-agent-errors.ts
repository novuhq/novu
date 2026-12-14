import { AGENT_CONTENT_FLAGGED_MESSAGE } from '@novu/shared';
import { CredentialExpiredError, McpServerError } from '@novu/thalamus';

/**
 * User-facing copy and detectors for managed-agent turn failures that must
 * reach Slack/email/etc. instead of silently aborting the inbound turn.
 *
 * Errors that cross the Thalamus observer webhook boundary arrive as plain
 * `{ message, name }` objects (JSON-serialized), so detectors must match on
 * message text rather than `instanceof`.
 */

export const MISSING_READ_TOOL_FOR_SKILLS_REPLY =
  'This agent has skills enabled but the **Read** tool is disabled. ' +
  'Enable the Read tool in the agent settings, then send your message again.';

/**
 * Anthropic Managed Agents reject sessions/agents when skills are attached
 * without a usable `read` builtin on `agent_toolset`:
 *   "Missing required tool: skills require the read tool to be usable
 *    (enabled and not always_deny) on the session's `agent_toolset`"
 */
export function isMissingReadToolForSkillsError(err: unknown): boolean {
  const message = extractErrorMessage(err);

  if (!message) {
    return false;
  }

  return /skills require the read tool/i.test(message);
}

export const LINKED_AGENT_NOT_FOUND_REPLY =
  'The Claude agent linked to this agent no longer exists in the connected Anthropic workspace. ' +
  'It may have been deleted in Claude Console, or the integration now uses an API key from another workspace. ' +
  'Re-link the agent or create it again, then send your message again.';

/**
 * Anthropic Managed Agents return 404 when the stored `externalAgentId` is not in the
 * workspace behind the integration's credentials:
 *   404 {"type":"error","error":{"type":"not_found_error","message":"Agent not found: agent_..."}}
 * Matching the `agent_` id prefix keeps Novu's own "agent not found" errors out.
 */
export function isLinkedAgentNotFoundError(err: unknown): boolean {
  const message = extractErrorMessage(err);

  if (!message) {
    return false;
  }

  return /Agent not found: agent_/i.test(message);
}

export const CONTENT_FLAGGED_REPLY =
  'Your message was flagged by our content safety check. Try rephrasing it and send it again.';

/**
 * OpenAI's moderation can flag benign prompts (for example "write a very long,
 * detailed description"), so the user should be told to rephrase rather than
 * that the agent is down.
 */
export function isContentFlaggedError(err: unknown): boolean {
  const message = extractErrorMessage(err);

  return message === AGENT_CONTENT_FLAGGED_MESSAGE;
}

function extractErrorMessage(err: unknown): string | undefined {
  if (err instanceof Error) {
    return err.message;
  }

  // Errors that cross the webhook boundary are JSON-serialized and arrive as
  // plain objects, so `instanceof Error` is false — read `message` directly.
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const message = (err as { message?: unknown }).message;

    return typeof message === 'string' ? message : undefined;
  }

  return undefined;
}

export function buildErrorMessage(err: unknown): string {
  if (err instanceof CredentialExpiredError) {
    return `Agent error: Credentials for "${err.serverName}" have expired. Please update them in your integration settings.`;
  }
  if (err instanceof McpServerError) {
    return `Agent error: MCP server "${err.serverName}" is unavailable (${err.statusCode ?? 'unknown status'}).`;
  }

  if (isMissingReadToolForSkillsError(err)) {
    return MISSING_READ_TOOL_FOR_SKILLS_REPLY;
  }

  if (isLinkedAgentNotFoundError(err)) {
    return LINKED_AGENT_NOT_FOUND_REPLY;
  }

  if (isContentFlaggedError(err)) {
    return CONTENT_FLAGGED_REPLY;
  }

  return 'The agent is temporarily unavailable. Please try again later.';
}
