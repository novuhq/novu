import type { AgentApprovalPart } from '@novu/js';
import { ChannelTypeEnum, type IIntegration } from '@novu/shared';
import { takesWebhookUrlAlone } from '@/components/subscribers/credentials/chat-endpoint-types';
import { normalizeToolName } from './copilot-web-chat-utils';

type CredentialChannel = ChannelTypeEnum.PUSH | ChannelTypeEnum.CHAT;

/** What `request_subscriber_credential` asks the user to enter, from the arguments the Copilot chose. */
export type CopilotCredentialRequest = {
  subscriberId: string;
  channel: CredentialChannel;
  /** The provider the user named, which the form starts on; the user can pick another. */
  providerId?: string;
};

/** Where the dashboard is with saving one approval's value. */
export type CredentialSaveState = 'saving' | 'saved';

/**
 * Each approval's save, kept outside the card: it mounts again when the popover reopens, even mid-save. While saving,
 * the card can't save again (a second token or webhook); once saved, it only approves, since denying would tell the
 * Copilot nothing changed. Saved approvals also go to session storage, since a reload resumes the pending approval.
 */
let saveStates: Map<string, CredentialSaveState> | undefined;
const saveListeners = new Set<() => void>();
const SAVED_APPROVALS_STORAGE_KEY = 'novu-copilot-saved-credential-approvals';
const MAX_REMEMBERED_SAVES = 50;

/** The saves, filled from session storage once: only this module writes the key. */
function getSaveStates(): Map<string, CredentialSaveState> {
  if (!saveStates) {
    saveStates = new Map<string, CredentialSaveState>();
    for (const approvalId of readRememberedSaves()) saveStates.set(approvalId, 'saved');
  }

  return saveStates;
}

function readRememberedSaves(): string[] {
  try {
    const stored = JSON.parse(globalThis.sessionStorage?.getItem(SAVED_APPROVALS_STORAGE_KEY) ?? '[]');

    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function rememberSave(approvalId: string): void {
  try {
    const ids = [...readRememberedSaves().filter((id) => id !== approvalId), approvalId];
    globalThis.sessionStorage?.setItem(SAVED_APPROVALS_STORAGE_KEY, JSON.stringify(ids.slice(-MAX_REMEMBERED_SAVES)));
  } catch {
    // Storage is blocked: the save is still remembered until the page reloads.
  }
}

export function getCredentialSaveState(approvalId: string): CredentialSaveState | undefined {
  return getSaveStates().get(approvalId);
}

function setCredentialSaveState(approvalId: string, state: CredentialSaveState | undefined): void {
  if (state) getSaveStates().set(approvalId, state);
  else getSaveStates().delete(approvalId);
  if (state === 'saved') rememberSave(approvalId);

  for (const listener of saveListeners) listener();
}

export function subscribeCredentialSaves(listener: () => void): () => void {
  saveListeners.add(listener);

  return () => saveListeners.delete(listener);
}

/**
 * Runs `save` once per approval and tells every card that shows it. A call while a save runs, or after it saved, does
 * nothing and returns false. A failed save clears the state so the user can try again, and rethrows.
 */
export async function runCredentialSave(approvalId: string, save: () => Promise<void>): Promise<boolean> {
  if (getCredentialSaveState(approvalId)) return false;

  setCredentialSaveState(approvalId, 'saving');
  try {
    await save();
  } catch (error) {
    setCredentialSaveState(approvalId, undefined);
    throw error;
  }
  setCredentialSaveState(approvalId, 'saved');

  return true;
}

/** Whether an approval is the Copilot asking for a credential, which the dashboard saves before approving. */
export function isCredentialRequest(toolName: string): boolean {
  return normalizeToolName(toolName) === 'request_subscriber_credential';
}

/** The request in `input`, or nothing when the Copilot's arguments don't name a subscriber and a channel. */
export function readCredentialRequest(input: Record<string, unknown> = {}): CopilotCredentialRequest | undefined {
  const { subscriberId, channel, providerId } = input;
  if (typeof subscriberId !== 'string' || !subscriberId) return undefined;
  if (channel !== ChannelTypeEnum.PUSH && channel !== ChannelTypeEnum.CHAT) return undefined;

  return { subscriberId, channel, ...(typeof providerId === 'string' && providerId ? { providerId } : {}) };
}

/**
 * The integrations the value can go to: the channel's active ones in the environment. For chat, only those that take
 * a webhook, as the Credentials tab offers them; Slack and Teams channels or users need their OAuth connection there.
 */
export function getCredentialIntegrations(
  integrations: IIntegration[] | undefined,
  environmentId: string | undefined,
  channel: CredentialChannel
): IIntegration[] {
  return (integrations ?? []).filter(
    (integration) =>
      integration._environmentId === environmentId &&
      integration.active &&
      !integration.deleted &&
      integration.channel === channel &&
      (channel === ChannelTypeEnum.PUSH || takesWebhookUrlAlone(integration.providerId))
  );
}

/**
 * The integration the form starts on: the primary one of the provider the Copilot named, else the primary or first
 * one. None when the environment lacks the named provider, so a token is never saved to another provider unasked.
 */
export function pickInitialIntegration(options: IIntegration[], providerId?: string): IIntegration | undefined {
  const candidates = providerId ? options.filter((integration) => integration.providerId === providerId) : options;

  return candidates.find((integration) => integration.primary) ?? candidates[0];
}

/**
 * Why the card shows no form, or nothing when it can. The card saves in the browser before the approval, so the
 * resumed turn's checks never see that save: it holds back itself while edits from Copilot are off, and until the
 * setting is known (`'loading'`, `'error'`).
 */
export function describeCredentialFormBlocker({
  request,
  editsEnabled,
  integrations,
  hasOptions,
  environmentName = 'This environment',
}: {
  request: CopilotCredentialRequest;
  editsEnabled: boolean | 'loading' | 'error';
  /** Whether any integrations are in; a failed refetch keeps the ones it had, which count as loaded. */
  integrations: 'loading' | 'error' | 'loaded';
  hasOptions: boolean;
  environmentName?: string;
}): string | undefined {
  if (editsEnabled === 'loading') return 'Checking the Copilot settings…';
  if (editsEnabled === 'error')
    return "Couldn't check whether edits from Copilot are on. Reopen the Copilot to try again.";
  if (!editsEnabled) {
    return "An admin turned off edits from Copilot in Organization settings. Add it on the subscriber's page.";
  }
  if (integrations === 'loading') return 'Loading integrations…';
  if (integrations === 'error') return "Couldn't load the integrations. Reopen the Copilot to try again.";
  if (hasOptions) return undefined;

  return request.channel === ChannelTypeEnum.PUSH
    ? `${environmentName} has no active push integration. Connect one in Integrations first.`
    : `${environmentName} has no active chat integration that takes a webhook URL alone. Add the webhook on the subscriber's page.`;
}

/**
 * The record a decided card leaves. "Not saved", not "Skipped": a request left unanswered by a new message expires as
 * denied. A value saved, or still saving, by then counts as such, though the Copilot was told nothing changed.
 */
export function describeCredentialDecision(
  state: AgentApprovalPart['state'],
  saveState: CredentialSaveState | undefined
): string {
  if (state === 'approved') return 'Saved';
  if (saveState === 'saved') return "Saved, but the Copilot wasn't told";

  return saveState === 'saving' ? "Saving, but the Copilot wasn't told" : 'Not saved';
}

/** The form's words for a push token or a chat webhook URL. */
export function getCredentialCopy(channel: CredentialChannel, providerName?: string) {
  return channel === ChannelTypeEnum.PUSH
    ? {
        label: 'Push token',
        noun: 'push token',
        placeholder: `Paste ${providerName ?? 'push'} token`,
        save: 'Save token',
        invalid: 'Enter the push token.',
      }
    : {
        label: 'Webhook URL',
        noun: 'webhook URL',
        placeholder: 'https://…',
        save: 'Save webhook',
        invalid: 'Enter the full webhook URL, such as https://…',
      };
}

/** Whether what the user typed can be saved: any token, or an http(s) webhook URL. */
export function isValidCredentialValue(channel: CredentialChannel, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (channel === ChannelTypeEnum.PUSH) return true;

  try {
    const { protocol } = new URL(trimmed);

    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}
