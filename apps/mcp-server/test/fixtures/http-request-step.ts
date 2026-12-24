/** For the workflow-secrets specs: an HTTP request step that holds credentials in its headers, body and URL. */

import { workflowResponseFixture } from "./workflow-response";

export const TOKEN = "sk_live_51NvQx8Lk2Jd9PzQ4";
export const SLACK_SECRET = "A1b2C3d4E5f6G7h8I9j0K1l2";

export function httpControlValues() {
	return {
		body: JSON.stringify({
			apiKey: TOKEN,
			count: 3,
			nested: { orderId: "{{payload.orderId}}", password: "hunter2" },
		}),
		headers: [
			{ key: "Content-Type", value: "application/json" },
			{ key: "Authorization", value: `Bearer ${TOKEN}` },
			{ key: "X-Signature", value: "Bearer {{env.SIGNING_KEY}}" },
			{ key: "X-Api-Key", value: "plain-key-123" },
		],
		method: "POST",
		timeout: 5000,
		url: `https://ops:${TOKEN}@hooks.slack.com/services/T0001/B0001/${SLACK_SECRET}?channel=alerts&token={{env.SLACK_TOKEN}}#frag`,
	};
}

export function httpStep(controlValues: Record<string, unknown> = httpControlValues()) {
	return {
		_id: "6650f0c2a1b2c3d4e5f60804",
		controls: { dataSchema: {}, uiSchema: {}, values: controlValues },
		controlValues,
		issues: {},
		name: "Notify Ops",
		origin: "novu-cloud",
		slug: "notify-ops_st_6650f0c2a1b2c3d4e5f60804",
		stepId: "notify-ops",
		type: "http_request",
		variables: { properties: {}, type: "object" },
		workflowDatabaseId: "6650f0c2a1b2c3d4e5f60718",
		workflowId: "welcome",
	};
}

export function workflowWithHttpStep(step = httpStep()) {
	const workflow = workflowResponseFixture();

	return { ...workflow, steps: [...workflow.steps, step] };
}

/**
 * `values` with its keys in `keys` order. The dashboard stores a step's control values in its form's order (method,
 * url, headers, body), and an object literal here is kept sorted, as the tools' schema parses them.
 */
export function inKeyOrder(
	keys: string[],
	values: Record<string, unknown>,
): Record<string, unknown> {
	return Object.fromEntries(keys.map((key) => [key, values[key]]));
}
