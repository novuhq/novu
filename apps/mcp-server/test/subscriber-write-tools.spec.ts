import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerSubscriberCredentialRequestTool } from "../src/tools/subscriber-credential-request";
import { respond, stubApi } from "./fake-api";
import { rawSubscriber } from "./fixtures/subscriber";
import { callTool, connect, connectAllTools, textOf, tokenAccessors } from "./support";

const LEAKS = ["+15550001234", "enterprise-secret-data", "fcm-token-secret-1", "hooks.slack.com"];

async function credentialClient() {
	const server = new McpServer({ name: "credential-test", version: "1.0.0" });
	registerSubscriberCredentialRequestTool(server, tokenAccessors("api-key"));

	return connect(server);
}

describe("subscriber write results", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each([
		[
			"create_subscriber",
			"/v2/subscribers",
			{ email: "jane@acme.com", subscriberId: "sub_8f21" },
		],
		[
			"update_subscriber",
			"/v2/subscribers/sub_8f21",
			{ firstName: "Jane", subscriberId: "sub_8f21" },
		],
	])(
		"%s returns who the subscriber is and their page, without their phone number, custom data or credentials",
		async (tool, path, args) => {
			stubApi({ [path]: rawSubscriber({ locale: "en-US" }) });
			const client = await connectAllTools(tokenAccessors("api-key"));

			const text = textOf(await callTool(client, tool, args));

			expect(JSON.parse(text.slice(text.indexOf("{")))).toEqual({
				dashboardPath: "/subscribers/sub_8f21",
				email: "jane@acme.com",
				firstName: "Jane",
				hasPhone: true,
				lastName: "Alvarez",
				locale: "en-US",
				subscriberId: "sub_8f21",
				timezone: null,
			});
			for (const leak of LEAKS) expect(text, leak).not.toContain(leak);
		},
	);
});

describe("request_subscriber_credential", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const subscriberWithCredentials = rawSubscriber({
		channels: [
			{
				credentials: { deviceTokens: ["fcm-token-secret-1", "fcm-token-secret-2"] },
				integrationIdentifier: "fcm-main",
				providerId: "fcm",
			},
			{
				credentials: { webhookUrl: "https://hooks.slack.com/services/SECRET" },
				providerId: "slack",
			},
			{ credentials: { deviceTokens: [] }, providerId: "apns" },
		],
	});

	it("counts the push tokens per provider, without reading chat endpoints", async () => {
		const fetchMock = stubApi({ "/v2/subscribers/sub_8f21": subscriberWithCredentials });

		const result = await callTool(await credentialClient(), "request_subscriber_credential", {
			channel: "push",
			providerId: "fcm",
			subscriberId: "sub_8f21",
		});
		const text = textOf(result);

		expect(JSON.parse(text)).toEqual({
			channel: "push",
			credentials: [{ count: 2, integrationIdentifier: "fcm-main", providerId: "fcm" }],
			dashboardPath: "/subscribers/sub_8f21",
			subscriberId: "sub_8f21",
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		for (const leak of LEAKS) expect(text, leak).not.toContain(leak);
	});

	it("counts the chat webhooks per provider: the ones on the subscriber and the webhook endpoints", async () => {
		const fetchMock = stubApi({
			"/v1/channel-endpoints": respond(200, {
				data: [
					{
						endpoint: { url: "https://discord.com/api/webhooks/SECRET-1" },
						integrationIdentifier: "discord-main",
						providerId: "discord",
						type: "webhook",
					},
					{
						endpoint: { url: "https://discord.com/api/webhooks/SECRET-2" },
						integrationIdentifier: "discord-main",
						providerId: "discord",
						type: "webhook",
					},
					{
						endpoint: { channelId: "C123" },
						integrationIdentifier: "slack-app",
						providerId: "slack",
						type: "slack_channel",
					},
				],
				next: null,
			}),
			"/v2/subscribers/sub_8f21": subscriberWithCredentials,
		});

		const result = await callTool(await credentialClient(), "request_subscriber_credential", {
			channel: "chat",
			subscriberId: "sub_8f21",
		});
		const text = textOf(result);

		expect(JSON.parse(text).credentials).toEqual([
			{ count: 1, integrationIdentifier: null, providerId: "slack" },
			{ count: 2, integrationIdentifier: "discord-main", providerId: "discord" },
		]);
		const endpointsUrl = new URL(String(fetchMock.mock.calls[1][0]));
		expect(endpointsUrl.pathname).toBe("/v1/channel-endpoints");
		expect(Object.fromEntries(endpointsUrl.searchParams)).toEqual({
			channel: "chat",
			limit: "100",
			subscriberId: "sub_8f21",
		});
		for (const leak of [...LEAKS, "SECRET-1", "C123"]) expect(text, leak).not.toContain(leak);
	});

	it("says it couldn't check when the chat endpoints can't be read, rather than reporting none", async () => {
		stubApi({
			"/v1/channel-endpoints": respond(403, { message: "Forbidden" }),
			"/v2/subscribers/sub_8f21": subscriberWithCredentials,
		});

		const result = await callTool(await credentialClient(), "request_subscriber_credential", {
			channel: "chat",
			subscriberId: "sub_8f21",
		});

		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("Couldn't check the credentials of subscriber sub_8f21");
		expect(result.structuredContent).toEqual({
			error: expect.objectContaining({ status: 403 }),
		});
	});

	it("says the chat count stops at the first page when the subscriber has more endpoints", async () => {
		stubApi({
			"/v1/channel-endpoints": respond(200, { data: [], next: "cursor-2" }),
			"/v2/subscribers/sub_8f21": subscriberWithCredentials,
		});

		const result = await callTool(await credentialClient(), "request_subscriber_credential", {
			channel: "chat",
			subscriberId: "sub_8f21",
		});

		expect(JSON.parse(textOf(result)).note).toBe("Counted the first 100 chat endpoints only.");
	});

	it("says it couldn't check, with the status, when the subscriber can't be read", async () => {
		stubApi({ "/v2/subscribers/sub_8f21": respond(404, { message: "Subscriber not found" }) });

		const result = await callTool(await credentialClient(), "request_subscriber_credential", {
			channel: "chat",
			subscriberId: "sub_8f21",
		});

		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("Couldn't check the credentials of subscriber sub_8f21");
		expect(textOf(result)).toContain("Subscriber not found");
		expect(result.structuredContent).toEqual({
			error: expect.objectContaining({ status: 404 }),
		});
	});

	it("isn't on the hosted server, whose clients have no form to enter the value in", async () => {
		const hosted = await connectAllTools(tokenAccessors("api-key"), "us");
		const { tools } = await hosted.listTools();

		expect(tools.map((tool) => tool.name)).not.toContain("request_subscriber_credential");
	});
});
