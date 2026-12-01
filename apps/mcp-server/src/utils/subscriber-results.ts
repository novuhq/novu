/**
 * What the subscriber write tools return: who the subscriber is and which credentials they have,
 * never a phone number, custom data or a credential value.
 */

import { asRecord, asString } from "./activity-format";
import { subscriberDashboardPath } from "./subscriber-reachability";

export interface SubscriberWriteResult {
	subscriberId: string;
	firstName: string | null;
	lastName: string | null;
	email: string | null;
	hasPhone: boolean;
	locale: string | null;
	timezone: string | null;
	/** The subscriber's page, as a path under `/env/<environment>` in the dashboard. */
	dashboardPath: string;
}

/** How many push tokens, or chat webhooks, a subscriber has for one provider; never the values. */
export interface SubscriberCredentialPresence {
	providerId: string;
	integrationIdentifier: string | null;
	count: number;
}

/** A created or updated subscriber, from the API response with or without its `{ data }` envelope. */
export function toSubscriberWriteResult(response: unknown): SubscriberWriteResult {
	const subscriber = unwrapSubscriber(response);
	const subscriberId = asString(subscriber.subscriberId) ?? "";

	return {
		dashboardPath: subscriberDashboardPath(subscriberId),
		email: asString(subscriber.email) ?? null,
		firstName: asString(subscriber.firstName) ?? null,
		hasPhone: typeof subscriber.phone === "string" && subscriber.phone.trim().length > 0,
		lastName: asString(subscriber.lastName) ?? null,
		locale: asString(subscriber.locale) ?? null,
		subscriberId,
		timezone: asString(subscriber.timezone) ?? null,
	};
}

/**
 * The push tokens a subscriber has, or their chat webhooks, one entry per provider and integration
 * that has any. Push tokens and older chat webhooks sit on the subscriber (`channels[].credentials`);
 * the dashboard adds a chat webhook as a `webhook` channel endpoint, so `endpoints` count for chat.
 */
export function toCredentialPresence(
	channel: "push" | "chat",
	subscriber: unknown,
	endpoints: unknown[] = [],
): SubscriberCredentialPresence[] {
	const counts = new Map<string, SubscriberCredentialPresence>();
	const add = (providerId: string, integrationIdentifier: string | null, count: number) => {
		if (count === 0) return;
		const key = JSON.stringify([providerId, integrationIdentifier]);
		const entry = counts.get(key);
		if (entry) entry.count += count;
		else counts.set(key, { count, integrationIdentifier, providerId });
	};

	for (const entry of asArray(unwrapSubscriber(subscriber).channels)) {
		const record = asRecord(entry);
		const credentials = asRecord(record?.credentials);
		const providerId = asString(record?.providerId);
		if (!record || !credentials || !providerId) continue;

		const integrationIdentifier = asString(record.integrationIdentifier) ?? null;
		const count =
			channel === "push"
				? asArray(credentials.deviceTokens).filter((token) => asString(token)).length
				: Number(Boolean(asString(credentials.webhookUrl)));
		add(providerId, integrationIdentifier, count);
	}

	if (channel === "chat") {
		for (const entry of endpoints) {
			const endpoint = asRecord(entry);
			const providerId = asString(endpoint?.providerId);
			if (endpoint?.type !== "webhook" || !providerId) continue;

			add(providerId, asString(endpoint.integrationIdentifier) ?? null, 1);
		}
	}

	return [...counts.values()];
}

function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

/** The subscriber inside a `{ data }` envelope, or the response itself; a subscriber's own `data` is custom data. */
function unwrapSubscriber(response: unknown): Record<string, unknown> {
	const body = asRecord(response) ?? {};
	const enveloped = asRecord(body.data);

	return enveloped && typeof body.subscriberId !== "string" ? enveloped : body;
}
