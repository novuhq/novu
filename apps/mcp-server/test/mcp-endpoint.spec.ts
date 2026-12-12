import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { serveStatelessMcp } from "../src/server/stateless";

/**
 * The Worker end to end: Hono app, Clerk's `clerkInstrumentHandler`, and a
 * fresh MCP server and transport per request, with Clerk's Backend API and the
 * Novu API answered by a fetch stub.
 */

const ORIGIN = "https://mcp.example.com";
const FAPI_URL = "https://clerk.mcp.example.test";
const PUBLISHABLE_KEY = `pk_test_${btoa("clerk.mcp.example.test$")}`;
const API_URL = "https://api.example.test";
const CLERK_VERIFY_URL = "https://api.clerk.com/oauth_applications/access_tokens/verify";
const CLERK_EVENTS_URL = "https://api.clerk.com/v1/mcp_events";
const PRM_URL = `${ORIGIN}/.well-known/oauth-protected-resource`;
const SCOPES = ["user:org:read", "email", "profile", "offline_access"];

const ENV = {
	CLERK_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
	CLERK_SECRET_KEY: "sk_test_mcp",
	NOVU_API_URL: API_URL,
	NOVU_REGION: "us",
} as Env;

/** Tokens Clerk has issued for this server, by the user they belong to. */
const USERS: Record<string, { id: string; email: string }> = {
	oat_alice: { email: "alice@example.test", id: "user_alice" },
	oat_bob: { email: "bob@example.test", id: "user_bob" },
};

let pending: Promise<unknown>[];
let fetchMock: ReturnType<typeof vi.fn>;
const app = createApp(serveStatelessMcp);

const ctx = {
	passThroughOnException() {},
	props: {},
	waitUntil(promise: Promise<unknown>) {
		pending.push(promise);
	},
} as unknown as ExecutionContext;

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

/** Answers Clerk and the Novu API the way they answer real requests. */
async function fakeUpstream(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const request = new Request(input, init);
	const { href } = new URL(request.url);

	if (href === `${FAPI_URL}/.well-known/oauth-authorization-server`) {
		return json({
			authorization_endpoint: `${FAPI_URL}/oauth/authorize`,
			code_challenge_methods_supported: ["S256"],
			issuer: FAPI_URL,
			registration_endpoint: `${FAPI_URL}/oauth/register`,
			token_endpoint: `${FAPI_URL}/oauth/token`,
		});
	}

	if (href === CLERK_VERIFY_URL) {
		const { access_token: token } = (await request.json()) as { access_token: string };
		const user = USERS[token];
		if (!user) {
			return json({ errors: [{ code: "resource_not_found", message: "not found" }] }, 404);
		}

		return json({
			aud: [`${ORIGIN}/`],
			client_id: "client_claude",
			created_at: 1,
			expiration: null,
			expired: false,
			id: `${token}_id`,
			object: "clerk_idp_oauth_access_token",
			revocation_reason: null,
			revoked: false,
			scopes: SCOPES,
			subject: user.id,
			type: "oauth_token",
			updated_at: 1,
		});
	}

	if (href.startsWith(CLERK_EVENTS_URL)) {
		return json({});
	}

	if (href === `${API_URL}/v1/users/me`) {
		const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
		const user = USERS[token];
		// Answer slowly, so concurrent calls overlap inside the server.
		await new Promise((resolve) => setTimeout(resolve, 10));

		return user
			? json({ data: { _id: user.id, email: user.email, firstName: user.id } })
			: json({ message: "Unauthorized" }, 401);
	}

	throw new Error(`Unexpected fetch to ${href}`);
}

let nextId = 1;

function rpc(
	token: string | undefined,
	method: string,
	params: unknown = {},
	id: number | null = nextId++,
) {
	const headers: Record<string, string> = {
		Accept: "application/json, text/event-stream",
		"Content-Type": "application/json",
		"mcp-protocol-version": "2025-06-18",
	};
	if (token) headers.Authorization = `Bearer ${token}`;
	const body =
		id === null ? { jsonrpc: "2.0", method, params } : { id, jsonrpc: "2.0", method, params };

	return app.fetch(
		new Request(`${ORIGIN}/`, { body: JSON.stringify(body), headers, method: "POST" }),
		ENV,
		ctx,
	);
}

const initialize = (token?: string) =>
	rpc(token, "initialize", {
		capabilities: {},
		clientInfo: { name: "claude", version: "1" },
		protocolVersion: "2025-06-18",
	});

async function callWhoami(token: string): Promise<string> {
	const response = await rpc(token, "tools/call", { arguments: {}, name: "whoami" });
	expect(response.status).toBe(200);
	const body = (await response.json()) as {
		result: { content: { text: string }[]; isError?: boolean };
	};
	expect(body.result.isError).toBeFalsy();

	return body.result.content.map((part) => part.text).join("\n");
}

function novuApiAuthorizations(): (string | null)[] {
	return fetchMock.mock.calls
		.map(([input, init]) => new Request(input, init))
		.filter((request) => request.url === `${API_URL}/v1/users/me`)
		.map((request) => request.headers.get("Authorization"));
}

describe("the MCP endpoint, end to end", () => {
	beforeEach(() => {
		pending = [];
		fetchMock = vi.fn(fakeUpstream);
		vi.stubGlobal("fetch", fetchMock);
		// Hono's env(c), which Clerk reads its keys through, returns the Worker
		// bindings only on Workers; under Node it would read process.env.
		vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
		vi.spyOn(console, "log").mockImplementation(() => {});
	});

	// Not awaiting `pending`: Clerk sends a request's reports once its response
	// body is read, which tests that only check the status never do. Tests about
	// reports read the body and await `pending` themselves.
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("leads a client from the challenge through discovery to Clerk", async () => {
		const challenge = await initialize();
		expect(challenge.status).toBe(401);
		const header = challenge.headers.get("WWW-Authenticate") ?? "";
		const metadataUrl = /resource_metadata="([^"]+)"/.exec(header)?.[1];
		// The metadata URL is derived from the resource: the well-known prefix on its origin.
		expect(metadataUrl).toBe(PRM_URL);

		const resource = await app.fetch(new Request(metadataUrl as string), ENV, ctx);
		const resourceMetadata = (await resource.json()) as {
			resource: string;
			authorization_servers: string[];
		};
		expect(resourceMetadata).toMatchObject({
			authorization_servers: [FAPI_URL],
			resource: ORIGIN,
			scopes_supported: SCOPES,
		});

		// RFC 8414: the client derives the authorization server's metadata URL from its issuer.
		const [issuer] = resourceMetadata.authorization_servers;
		const asMetadata = await fetch(`${issuer}/.well-known/oauth-authorization-server`);
		expect(await asMetadata.json()).toMatchObject({
			issuer: FAPI_URL,
			registration_endpoint: `${FAPI_URL}/oauth/register`,
			token_endpoint: `${FAPI_URL}/oauth/token`,
		});
	});

	it("serves a tool call with the token Clerk issued at sign-in, and reports it to Clerk", async () => {
		// Sign-in happens on Clerk; it ends with Clerk issuing `oat_alice` for this resource.
		const init = await initialize("oat_alice");
		expect(init.status).toBe(200);
		expect(await init.json()).toMatchObject({
			result: { serverInfo: { name: "Novu MCP Server" } },
		});

		const text = await callWhoami("oat_alice");

		expect(text).toContain("credential is valid");
		expect(text).toContain("alice@example.test");
		expect(novuApiAuthorizations()).toEqual(["Bearer oat_alice"]);
		await vi.waitFor(
			() =>
				expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
					CLERK_EVENTS_URL,
				),
			{ timeout: 5000 },
		);
	});

	it("serves repeated calls, each on its own server, without a session", async () => {
		for (let i = 0; i < 3; i++) {
			expect(await callWhoami("oat_alice")).toContain("alice@example.test");
		}

		expect(novuApiAuthorizations()).toEqual(Array(3).fill("Bearer oat_alice"));
	});

	it("keeps concurrent callers' credentials apart", async () => {
		const tokens = ["oat_alice", "oat_bob", "oat_alice", "oat_bob", "oat_bob", "oat_alice"];

		const texts = await Promise.all(tokens.map(callWhoami));

		texts.forEach((text, i) => {
			expect(text).toContain(USERS[tokens[i]].email);
			expect(text).not.toContain(
				USERS[tokens[i] === "oat_alice" ? "oat_bob" : "oat_alice"].email,
			);
		});
		expect(novuApiAuthorizations().sort()).toEqual(
			tokens.map((token) => `Bearer ${token}`).sort(),
		);
	});

	it("still serves a client that sends a session id from the sessionful server", async () => {
		const response = await app.fetch(
			new Request(`${ORIGIN}/`, {
				body: JSON.stringify({ id: 99, jsonrpc: "2.0", method: "tools/list" }),
				headers: {
					Accept: "application/json, text/event-stream",
					Authorization: "Bearer oat_alice",
					"Content-Type": "application/json",
					"mcp-session-id": "old-session",
				},
				method: "POST",
			}),
			ENV,
			ctx,
		);

		expect(response.status).toBe(200);
		const body = (await response.json()) as { result: { tools: { name: string }[] } };
		expect(body.result.tools.map((tool) => tool.name)).toContain("whoami");
	});

	it("accepts a notification", async () => {
		const response = await rpc("oat_alice", "notifications/initialized", {}, null);

		expect(response.status).toBe(202);
	});

	it.each(["GET", "DELETE"])(
		"answers an authenticated %s with 405, since there is no session",
		async (method) => {
			const response = await app.fetch(
				new Request(`${ORIGIN}/`, {
					headers: { Authorization: "Bearer oat_alice" },
					method,
				}),
				ENV,
				ctx,
			);

			expect(response.status).toBe(405);
			expect(response.headers.get("Allow")).toBe("POST");
		},
	);

	it("refuses a tool call with a token Clerk didn't issue for this server", async () => {
		const response = await rpc("oat_mallory", "tools/call", { arguments: {}, name: "whoami" });

		expect(response.status).toBe(401);
		expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
		expect(novuApiAuthorizations()).toEqual([]);
	});
});
