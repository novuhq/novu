import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { asRecord } from "../utils/activity-format";
import { ENDPOINTS_READ_LIMIT } from "../utils/reachability-model";
import { subscriberDashboardPath } from "../utils/subscriber-reachability";
import { toCredentialPresence } from "../utils/subscriber-results";
import type { ToolAccessors } from "../utils/tool-accessors";
import { apiMessage, type FailedApiCall, ToolFactory } from "../utils/tool-factory";
import { SUBSCRIBER_CREDENTIAL_TOOL_NAMES } from "./tool-names";

const [REQUEST_SUBSCRIBER_CREDENTIAL_TOOL_NAME] = SUBSCRIBER_CREDENTIAL_TOOL_NAMES;

const requestCredentialSchema = z.object({
	channel: z
		.enum(["push", "chat"])
		.describe("push for a device token, chat for a chat webhook URL"),
	providerId: z
		.string()
		.optional()
		.describe(
			"Provider to set it for, such as fcm or discord; leave out to let the user choose",
		),
	subscriberId: z.string().describe("The subscriberId of the subscriber"),
});

/**
 * `request_subscriber_credential`: the Copilot's approval card for this tool is a masked form. The
 * dashboard saves what the user enters with their own session and only then approves the call, so
 * the call carries no value: it reads back how many push tokens, or chat webhooks, the subscriber
 * has per provider. Copilot only, since no other client draws the form.
 */
export function registerSubscriberCredentialRequestTool(
	server: McpServer,
	accessors: ToolAccessors,
) {
	ToolFactory.createTool(server, accessors, {
		description:
			"Ask the user to enter a push token or a chat webhook URL for one subscriber in a masked form, which the dashboard saves; you never see or send the value. Runs once the user has saved it, and returns how many push tokens, or chat webhooks, the subscriber has per provider, never the values. Slack and Microsoft Teams connected through OAuth aren't set here.",
		handler: async (input, context) => {
			const subscriberId = encodeURIComponent(input.subscriberId);
			const endpointsQuery = new URLSearchParams({
				channel: "chat",
				limit: String(ENDPOINTS_READ_LIMIT),
				subscriberId: input.subscriberId,
			});
			const [subscriber, endpoints] = await Promise.all([
				ToolFactory.callApi(context, {
					endpoint: `/v2/subscribers/${subscriberId}`,
					method: "GET",
				}),
				// The dashboard adds a chat webhook as a channel endpoint; the page keeps its envelope.
				input.channel === "chat"
					? ToolFactory.callApi(context, {
							endpoint: `/v1/channel-endpoints?${endpointsQuery.toString()}`,
							method: "GET",
							unwrapData: false,
						})
					: undefined,
			]);
			if (!subscriber.ok) return couldNotCheck(input.subscriberId, subscriber);
			if (endpoints && !endpoints.ok) return couldNotCheck(input.subscriberId, endpoints);

			const endpointsPage = asRecord(endpoints?.data);
			const result = {
				channel: input.channel,
				credentials: toCredentialPresence(
					input.channel,
					subscriber.data,
					Array.isArray(endpointsPage?.data) ? endpointsPage.data : [],
				),
				dashboardPath: subscriberDashboardPath(input.subscriberId),
				subscriberId: input.subscriberId,
				// A next page means more endpoints exist than were counted.
				...(endpointsPage?.next
					? { note: `Counted the first ${ENDPOINTS_READ_LIMIT} chat endpoints only.` }
					: {}),
			};

			return {
				content: [{ text: JSON.stringify(result), type: "text" as const }],
				structuredContent: { subscriberCredentials: result },
			};
		},
		name: REQUEST_SUBSCRIBER_CREDENTIAL_TOOL_NAME,
		schema: requestCredentialSchema,
		title: "Request a subscriber credential",
	});
}

function couldNotCheck(subscriberId: string, failure: FailedApiCall) {
	return ToolFactory.errorResult({
		message: `Error: Couldn't check the credentials of subscriber ${subscriberId}. Status: ${failure.status}, Message: ${apiMessage(failure)}`,
		retryAfter: failure.retryAfter,
		status: failure.status,
	});
}
