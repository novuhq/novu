import { assertHiddenValuesRestored, containsHiddenValue, type IRedactionService } from '@novu/application-generic';
import {
  type ISubscribersDefine,
  type TriggerRecipient,
  type TriggerRecipientSubscriber,
  type TriggerRecipientsPayload,
  TriggerRecipientsTypeEnum,
  type UserSessionData,
} from '@novu/shared';

/** The recipients of one trigger, as its request body names them. A broadcast names no `to`. */
export type TriggerRecipientFields = { to?: TriggerRecipientsPayload; actor?: TriggerRecipientSubscriber };

type HiddenRecipientValuesOptions = {
  user: UserSessionData;
  /** The Enterprise policy service; none in Community, where nobody is restricted. */
  redactionService?: IRedactionService;
  /** Where a bulk request keeps its triggers, to name them in the 400 (`events.0.to`). */
  listPath?: string;
};

/**
 * The triggers without the recipient and actor fields that a caller Hide restricts sent back as `••••••`. The worker
 * saves a trigger's `to` and `actor` onto the subscriber, so a request copied from a masked response (Requests, or the
 * Copilot acting for an Author) would overwrite the stored values; left out, the stored values stay. A recipient with
 * no subscriber ID left, or a topic holding a `••••••`, is a 400. An unrestricted caller's `••••••` is their own
 * value, and the caller's policy is looked up only when a recipient holds one.
 */
export async function withoutHiddenRecipientValues<T extends TriggerRecipientFields>(
  triggers: T[],
  { user, redactionService, listPath }: HiddenRecipientValuesOptions
): Promise<T[]> {
  const holdsHiddenValue = triggers.some(({ to, actor }) => containsHiddenValue(to) || containsHiddenValue(actor));

  if (!holdsHiddenValue || !redactionService || !(await redactionService.getPolicy(user)).restricted) {
    return triggers;
  }

  const unresolvedPaths: string[] = [];
  const value = triggers.map((trigger, index) => {
    if (!containsHiddenValue(trigger.to) && !containsHiddenValue(trigger.actor)) {
      return trigger;
    }

    const path = (field: string) => (listPath ? `${listPath}.${index}.${field}` : field);

    return {
      ...trigger,
      to: withoutHiddenFields(trigger.to, path('to'), unresolvedPaths),
      actor: withoutHiddenFields(trigger.actor, path('actor'), unresolvedPaths),
    };
  });

  return assertHiddenValuesRestored({ value, unresolvedPaths });
}

function withoutHiddenFields<V extends TriggerRecipientsPayload | undefined>(
  recipients: V,
  path: string,
  unresolvedPaths: string[]
): V {
  const kept = Array.isArray(recipients)
    ? recipients.map(withoutHiddenRecipientFields)
    : withoutHiddenRecipientFields(recipients);

  if (Array.isArray(kept) ? kept.includes(null) : kept === null) {
    unresolvedPaths.push(path);
  }

  return kept as V;
}

/**
 * A subscriber without the fields that hold a `••••••` (custom `data` and `channels` go whole), or `null` when
 * nothing is left to send to: a masked subscriber ID, or a topic holding a `••••••`, whose key or excluded
 * subscribers can't be left out without reaching someone else.
 */
function withoutHiddenRecipientFields(recipient: TriggerRecipient | undefined): TriggerRecipient | undefined | null {
  if (!containsHiddenValue(recipient)) {
    return recipient;
  }

  if (typeof recipient !== 'object' || !isSubscriber(recipient)) {
    return null;
  }

  const kept = Object.fromEntries(Object.entries(recipient).filter(([, field]) => !containsHiddenValue(field)));

  return typeof kept.subscriberId === 'string' && kept.subscriberId !== '' ? (kept as ISubscribersDefine) : null;
}

// Recipients are read by their shape at run time, as the trigger reads them.
function isSubscriber(recipient: object): recipient is ISubscribersDefine {
  return 'subscriberId' in recipient && (recipient as { type?: unknown }).type !== TriggerRecipientsTypeEnum.TOPIC;
}
