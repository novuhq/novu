import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { serveMcp } from "../src/server/serve-mcp";
import {
	API_KEY_ONLY_ENV,
	CLERK_EVENTS_URL,
	CLERK_USER_ID,
	CLERK_VERIFY_URL,
	clerkToken,
	json,
	OAUTH_ENV,
	ORIGIN,
} from "./fixtures/clerk";
import { callTool } from "./support";

const API_URL = OAUTH_ENV.NOVU_API_URL;

type ClerkEvent = Record<string, unknown> & { type: string };

/** Requests that left the Worker, by where they went. */
let novuCalls: { url: string; authorization: string | null }[];
let clerkEvents: ClerkEvent[];
let background: Promise<unknown>[];

const ctx = {
	passThroughOnException() {},
	props: {},
	waitUntil: (work: Promise<unknown>) => background.push(work),
} as unknown as ExecutionContext;

/** The Worker behind a real MCP client: only Clerk and the Novu API are stubbed. */
async function connectClient(
	token: string,
	{ app = createApp(serveMcp), env = OAUTH_ENV } = {},
): Promise<Client> {
	const client = new Client({ name: "claude-code", version: "2.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(ORIGIN), {
			fetch: async (url, init) => app.fetch(new Request(url, init), env, ctx),
			requestInit: { headers: { Authorization: `Bearer ${token}` } },
		}),
	);

	return client;
}

function rawRequest(method: string, headers: Record<string, string> = {}, body?: unknown): Request {
	return new Request(`${ORIGIN}/`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: {
			Accept: "application/json, text/event-stream",
			Authorization: "Bearer oat_valid",
			"Content-Type": "application/json",
			...headers,
		},
		method,
	});
}

/** The events of one type, once every report the Worker keeps itself alive for was sent. */
async function reported(type: string): Promise<ClerkEvent[]> {
	await Promise.all(background);

	return clerkEvents.filter((event) => event.type === type);
}

describe("the stateless MCP endpoint", () => {
	beforeEach(() => {
		novuCalls = [];
		clerkEvents = [];
		background = [];
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
		vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
			const url = input instanceof Request ? input.url : String(input);
			if (url === CLERK_VERIFY_URL) return json(clerkToken([ORIGIN]));
			if (url === CLERK_EVENTS_URL) {
				const { events } = JSON.parse(String(init?.body));
				clerkEvents.push(...events);
				return json({ accepted: events.length });
			}

			novuCalls.push({ authorization: new Headers(init?.headers).get("authorization"), url });
			if (url.startsWith(`${API_URL}/v2/workflows/`)) {
				return json({ message: "Workflow not found" }, 404);
			}
			return json({ data: [{ _id: "env_1", name: "Production" }] });
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("serves a signed-in client from connect to tool call, relaying its token", async () => {
		const client = await connectClient("oat_valid");

		const { tools } = await client.listTools();
		const result = await callTool(client, "get_environments");

		expect(tools.filter((tool) => tool.name === "submit_feedback")).toHaveLength(1);
		expect(result.isError).toBeFalsy();
		expect(novuCalls).toEqual([
			{ authorization: "Bearer oat_valid", url: `${API_URL}/v1/environments` },
		]);
	});

	it("keeps concurrent callers' credentials apart in one Worker", async () => {
		const app = createApp(serveMcp);
		const [first, second] = await Promise.all([
			connectClient("oat_first", { app }),
			connectClient("oat_second", { app }),
		]);
		novuCalls = [];

		await Promise.all(
			[first, second, first, second].map((client) => callTool(client, "get_environments")),
		);

		expect(novuCalls.map((call) => call.authorization).sort()).toEqual([
			"Bearer oat_first",
			"Bearer oat_first",
			"Bearer oat_second",
			"Bearer oat_second",
		]);
	});

	it("serves a client that still sends a session ID, and hands out none", async () => {
		const response = await createApp(serveMcp).fetch(
			rawRequest(
				"POST",
				{
					"mcp-protocol-version": "2025-06-18",
					"mcp-session-id": "from-an-old-deployment",
				},
				{ id: 1, jsonrpc: "2.0", method: "tools/list" },
			),
			OAUTH_ENV,
			ctx,
		);

		expect(response.status).toBe(200);
		expect(response.headers.get("mcp-session-id")).toBeNull();
		expect(await response.json()).toMatchObject({
			id: 1,
			result: { tools: expect.any(Array) },
		});
	});

	it.each(["GET", "DELETE"])(
		"answers a %s with 405, since there is no session",
		async (method) => {
			const response = await createApp(serveMcp).fetch(rawRequest(method), OAUTH_ENV, ctx);

			expect(response.status).toBe(405);
			expect(response.headers.get("Allow")).toBe("POST");
		},
	);

	describe("reporting to Clerk", () => {
		it("reports who connected, and each tool call with its outcome", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			const client = await connectClient("oat_valid");

			await callTool(client, "get_environments");
			await callTool(client, "get_workflow", { workflowId: "private-workflow" });

			expect(await reported("client_initialized")).toEqual([
				expect.objectContaining({ client_name: "claude-code", client_version: "2.1.0" }),
			]);
			const caller = {
				client_id: "client_cursor",
				server_name: "Novu MCP Server",
				user_id: CLERK_USER_ID,
			};
			expect(await reported("tool_call")).toEqual([
				expect.objectContaining({
					...caller,
					handler_ms: expect.any(Number),
					status: "success",
					tool_name: "get_environments",
				}),
				expect.objectContaining({ ...caller, status: "error", tool_name: "get_workflow" }),
			]);
		});

		it("never sends tool arguments, results, error messages or the token", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			const client = await connectClient("oat_valid");

			await callTool(client, "get_environments");
			await callTool(client, "get_workflow", { workflowId: "private-workflow" });
			await Promise.all(background);

			const sent = JSON.stringify(clerkEvents);
			expect(sent).toContain("get_workflow");
			for (const secret of ["private-workflow", "Production", "not found", "oat_valid"]) {
				expect(sent).not.toContain(secret);
			}
		});

		it("reports a request it refused", async () => {
			await createApp(serveMcp).fetch(
				rawRequest(
					"POST",
					{ Authorization: "" },
					{ id: 1, jsonrpc: "2.0", method: "tools/list" },
				),
				OAUTH_ENV,
				ctx,
			);

			expect(await reported("auth_failure")).toEqual([
				expect.objectContaining({ http_status: 401, reason: "missing_token" }),
			]);
		});

		it.each([
			["with Clerk keys", OAUTH_ENV],
			["without them (self-hosted)", API_KEY_ONLY_ENV],
		])("serves an API key %s without telling Clerk", async (_name, env) => {
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			const client = await connectClient("novu-api-key", { env });

			const result = await callTool(client, "get_environments");
			await Promise.all(background);

			expect(result.isError).toBeFalsy();
			expect(novuCalls[novuCalls.length - 1]).toEqual({
				authorization: "ApiKey novu-api-key",
				url: `${API_URL}/v1/environments`,
			});
			expect(clerkEvents).toEqual([]);
			expect(warn).not.toHaveBeenCalled();
		});
	});
});
