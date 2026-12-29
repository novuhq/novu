import { BadRequestException } from '@nestjs/common';
import {
  assertHiddenValuesRestored,
  containsHiddenValue,
  findHiddenValuePaths,
  type IRedactionService,
} from '@novu/application-generic';
import {
  type ISubscribersDefine,
  type TriggerRecipient,
  type TriggerRecipientSubscriber,
  type TriggerRecipientsPayload,
  TriggerRecipientsTypeEnum,
  type UserSessionData,
} from '@novu/shared';

/** The fields of one trigger a caller may have copied from a masked response. A broadcast names no `to`. */
export type TriggerFields = {
  to?: TriggerRecipientsPayload;
  actor?: TriggerRecipientSubscriber;
  payload?: object;
  overrides?: object;
};

type HiddenTriggerValuesOptions = {
  user: UserSessionData;
  /** The Enterprise policy service; none in Community, where nobody is restricted. */
  redactionService?: IRedactionService;
  /** Where a bulk request keeps its triggers, to name them in the 400 (`events.0.to`). */
  listPath?: string;
};

/**
 * The triggers a caller Hide restricts may send, when they copied a `••••••` from a masked response (Requests, or the
 * Copilot acting for an Author):
 *
 * - `to` and `actor` lose the masked fields. The worker saves both onto the subscriber, so a `••••••` would overwrite
 *   the stored value; left out, it stays. A recipient with no subscriber ID left, or a topic holding a `••••••`, is a
 *   400.
 * - `payload` and `overrides` holding one are a 400. They have nothing stored to restore, and the message would show
 *   the dots.
 *
 * An unrestricted caller's `••••••` is their own value. Every trigger passes here, so the caller's policy is looked up
 * only when one holds a `••••••`.
 */
export async function withoutHiddenTriggerValues<T extends TriggerFields>(
  triggers: T[],
  options: HiddenTriggerValuesOptions
): Promise<T[]> {
  const { user, redactionService, listPath } = options;

  if (!redactionService || !triggers.some(holdsHiddenValue) || !(await redactionService.getPolicy(user)).restricted) {
    return triggers;
  }

  const kept = withoutHiddenRecipients(triggers, listPath);
  assertNoHiddenContent(triggers, listPath);

  return kept;
}

function holdsHiddenValue({ to, actor, payload, overrides }: TriggerFields): boolean {
  return [to, actor, payload, overrides].some(containsHiddenValue);
}

/** Refuses a `payload` or `overrides` holding a `••••••`, naming each path as the request has it. */
function assertNoHiddenContent(triggers: TriggerFields[], listPath?: string): void {
  const content = triggers.map(({ payload, overrides }) => ({ payload, overrides }));
  const paths = findHiddenValuePaths(listPath ? { [listPath]: content } : content[0]);

  if (paths.length > 0) {
    throw new BadRequestException(`Hidden values can't be sent: ${paths.join(', ')}. Send the real value instead.`);
  }
}

function withoutHiddenRecipients<T extends TriggerFields>(triggers: T[], listPath?: string): T[] {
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
