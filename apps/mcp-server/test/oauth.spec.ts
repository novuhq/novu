import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { ServeMcp } from "../src/server/serve-mcp";
import {
	API_KEY_ONLY_ENV,
	CLERK_EVENTS_URL,
	CLERK_VERIFY_URL,
	clerkToken,
	FAPI_URL,
	json,
	OAUTH_ENV,
	ORIGIN,
	SCOPES,
} from "./fixtures/clerk";

const API_URL = OAUTH_ENV.NOVU_API_URL;
const PRM_URL = `${ORIGIN}/.well-known/oauth-protected-resource`;

const ctx = {
	passThroughOnException() {},
	props: {},
	waitUntil() {},
} as unknown as ExecutionContext;

const INITIALIZE = JSON.stringify({
	id: 1,
	jsonrpc: "2.0",
	method: "initialize",
	params: {
		capabilities: {},
		clientInfo: { name: "test", version: "1" },
		protocolVersion: "2025-06-18",
	},
});

const TOOLS_LIST = JSON.stringify({ id: 2, jsonrpc: "2.0", method: "tools/list" });

type Route = (init?: RequestInit) => Response | Promise<Response>;

let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
let serveMcp: ReturnType<typeof vi.fn<ServeMcp>>;

function mcpRequest(token?: string, init: RequestInit = {}): Request {
	const headers: Record<string, string> = { "Content-Type": "application/json" };
	if (token) headers.Authorization = `Bearer ${token}`;

	return new Request(`${ORIGIN}/`, { body: INITIALIZE, headers, method: "POST", ...init });
}

/** The requests made to authenticate; the activity reports are covered in `serve-mcp.spec.ts`. */
function calledUrls(): string[] {
	return fetchMock.mock.calls
		.map(([url]) => String(url))
		.filter((url) => url !== CLERK_EVENTS_URL);
}

describe("the MCP server's OAuth", () => {
	beforeEach(() => {
		routes = { [CLERK_EVENTS_URL]: () => json({ accepted: 1 }) };
		fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			const url = input instanceof Request ? input.url : String(input);
			const route = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
			if (!route) throw new Error(`Unexpected fetch to ${url}`);
			return route[1](init);
		});
		vi.stubGlobal("fetch", fetchMock);
		// Hono's env(c), which Clerk's handlers read their keys through, returns the
		// Worker bindings only on Workers; under Node it would read process.env.
		vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
		serveMcp = vi.fn<ServeMcp>(async (request) => json({ forwarded: await request.text() }));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	describe("with Clerk keys", () => {
		const app = () => createApp((...args) => serveMcp(...args));

		it("challenges a request without a token with the resource metadata and scopes", async () => {
			const response = await app().fetch(mcpRequest(), OAUTH_ENV, ctx);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toBe(
				`Bearer resource_metadata="${PRM_URL}", scope="${SCOPES}"`,
			);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
			expect(response.headers.get("Access-Control-Expose-Headers")).toContain(
				"WWW-Authenticate",
			);
			expect(serveMcp).not.toHaveBeenCalled();
		});

		it("points clients at Clerk in the protected resource metadata", async () => {
			const response = await app().fetch(new Request(PRM_URL), OAUTH_ENV, ctx);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				authorization_servers: [FAPI_URL],
				bearer_methods_supported: ["header"],
				resource: ORIGIN,
				scopes_supported: SCOPES.split(" "),
			});
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
		});

		it("serves the same metadata under a path-suffixed well-known URL", async () => {
			const response = await app().fetch(new Request(`${PRM_URL}/mcp`), OAUTH_ENV, ctx);

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				authorization_servers: [FAPI_URL],
				resource: ORIGIN,
			});
		});

		it("relays Clerk's authorization server metadata unchanged", async () => {
			const metadata = {
				issuer: FAPI_URL,
				registration_endpoint: `${FAPI_URL}/oauth/register`,
				token_endpoint: `${FAPI_URL}/oauth/token`,
			};
			routes[`${FAPI_URL}/.well-known/oauth-authorization-server`] = () => json(metadata);

			const response = await app().fetch(
				new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
				OAUTH_ENV,
				ctx,
			);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(metadata);
		});

		it("forwards a request whose OAuth token Clerk verified for this server, without probing the API", async () => {
			routes[CLERK_VERIFY_URL] = () => json(clerkToken([`${ORIGIN}/`]));

			const response = await app().fetch(mcpRequest("oat_valid"), OAUTH_ENV, ctx);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ forwarded: INITIALIZE });
			expect(calledUrls()).toEqual([CLERK_VERIFY_URL]);
			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
				access_token: "oat_valid",
			});
			expect(serveMcp).toHaveBeenCalledWith(
				expect.any(Request),
				OAUTH_ENV,
				expect.objectContaining({ token: "oat_valid" }),
			);
		});

		it("relays the token Clerk verified when the scheme isn't capitalized", async () => {
			routes[CLERK_VERIFY_URL] = () => json(clerkToken([`${ORIGIN}/`]));

			const response = await app().fetch(
				mcpRequest(undefined, {
					headers: {
						Authorization: "bearer  oat_valid",
						"Content-Type": "application/json",
					},
				}),
				OAUTH_ENV,
				ctx,
			);

			expect(response.status).toBe(200);
			expect(serveMcp.mock.calls[0][2].token).toBe("oat_valid");
		});

		it("accepts a token whose audience is the origin without the trailing slash", async () => {
			routes[CLERK_VERIFY_URL] = () => json(clerkToken([ORIGIN]));

			const response = await app().fetch(mcpRequest("oat_valid"), OAUTH_ENV, ctx);

			expect(response.status).toBe(200);
		});

		it("rejects a token Clerk issued for another resource", async () => {
			routes[CLERK_VERIFY_URL] = () => json(clerkToken(["https://other.example.com"]));
			vi.spyOn(console, "warn").mockImplementation(() => {});

			const response = await app().fetch(mcpRequest("oat_other_audience"), OAUTH_ENV, ctx);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toBe(
				`Bearer resource_metadata="${PRM_URL}", error="invalid_token", scope="${SCOPES}"`,
			);
			expect(serveMcp).not.toHaveBeenCalled();
		});

		it.each(["POST", "GET", "DELETE"])("rejects a revoked token on a %s", async (method) => {
			routes[CLERK_VERIFY_URL] = () =>
				json({ errors: [{ code: "resource_not_found", message: "not found" }] }, 404);

			const response = await app().fetch(
				mcpRequest("oat_revoked", {
					body: method === "POST" ? TOOLS_LIST : undefined,
					method,
				}),
				OAUTH_ENV,
				ctx,
			);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
			expect(serveMcp).not.toHaveBeenCalled();
		});

		// Clerk checks expiry itself, so what matters here is that its refusal becomes a challenge.
		it.each([400, 404])("rejects a token Clerk refuses with a %i", async (status) => {
			routes[CLERK_VERIFY_URL] = () =>
				json({ errors: [{ code: "refused", message: "refused" }] }, status);

			const response = await app().fetch(mcpRequest("oat_refused"), OAUTH_ENV, ctx);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
			expect(serveMcp).not.toHaveBeenCalled();
		});

		it("answers a server error, not a challenge, when Clerk can't verify the token", async () => {
			routes[CLERK_VERIFY_URL] = () =>
				json({ errors: [{ code: "internal_error", message: "boom" }] }, 503);
			vi.spyOn(console, "error").mockImplementation(() => {});

			const response = await app().fetch(mcpRequest("oat_during_outage"), OAUTH_ENV, ctx);

			expect(response.status).toBe(503);
			expect(response.headers.get("WWW-Authenticate")).toBeNull();
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
		});

		it("challenges a Clerk session token instead of treating it as an API key", async () => {
			const encode = (part: object) => btoa(JSON.stringify(part)).replace(/=+$/, "");
			const sessionToken = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ sid: "sess_1", sub: "user_1" })}.c2ln`;

			const response = await app().fetch(mcpRequest(sessionToken), OAUTH_ENV, ctx);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
			expect(calledUrls()).toEqual([]);
			expect(serveMcp).not.toHaveBeenCalled();
		});

		it("checks an API key with the Novu API instead of asking Clerk", async () => {
			routes[`${API_URL}/v1/users/me`] = () => json({ data: { _id: "user" } });

			const response = await app().fetch(mcpRequest("novu-api-key"), OAUTH_ENV, ctx);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ forwarded: INITIALIZE });
			expect(calledUrls()).toEqual([`${API_URL}/v1/users/me`]);
			expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
				Authorization: "ApiKey novu-api-key",
			});
		});

		it.each([
			["initialize", INITIALIZE],
			["tools/list", TOOLS_LIST],
		])("rejects a bad API key on %s without offering OAuth", async (_method, body) => {
			routes[`${API_URL}/v1/users/me`] = () => json({ message: "Unauthorized" }, 401);

			const response = await app().fetch(mcpRequest("bad-api-key", { body }), OAUTH_ENV, ctx);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
			expect(serveMcp).not.toHaveBeenCalled();
		});

		it("lets a rate-limited API key through, since the API limits only keys it accepted", async () => {
			routes[`${API_URL}/v1/users/me`] = () => json({ message: "Too many requests" }, 429);

			const response = await app().fetch(mcpRequest("novu-api-key"), OAUTH_ENV, ctx);

			expect(response.status).toBe(200);
			expect(serveMcp).toHaveBeenCalledOnce();
		});

		it("answers 503 when the Novu API can't check an API key", async () => {
			routes[`${API_URL}/v1/users/me`] = () => json({ message: "boom" }, 500);

			const response = await app().fetch(mcpRequest("novu-api-key"), OAUTH_ENV, ctx);

			expect(response.status).toBe(503);
			expect(serveMcp).not.toHaveBeenCalled();
		});

		it("answers the CORS preflight on the MCP endpoint", async () => {
			const response = await app().fetch(
				new Request(`${ORIGIN}/`, { method: "OPTIONS" }),
				OAUTH_ENV,
				ctx,
			);

			expect(response.status).toBe(204);
			expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
		});
	});

	describe("without Clerk keys (self-hosted)", () => {
		const app = () => createApp((...args) => serveMcp(...args));

		it("challenges a request without a token with no OAuth metadata", async () => {
			const response = await app().fetch(mcpRequest(), API_KEY_ONLY_ENV, ctx);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
		});

		it("hides the discovery endpoints", async () => {
			const prm = await app().fetch(new Request(PRM_URL), API_KEY_ONLY_ENV, ctx);
			const asMetadata = await app().fetch(
				new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
				API_KEY_ONLY_ENV,
				ctx,
			);

			expect(prm.status).toBe(404);
			expect(asMetadata.status).toBe(404);
		});

		it("still answers the CORS preflight on the discovery endpoints", async () => {
			const response = await app().fetch(
				new Request(PRM_URL, { method: "OPTIONS" }),
				API_KEY_ONLY_ENV,
				ctx,
			);

			expect(response.status).toBe(204);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
		});

		it("treats every token as an API key", async () => {
			routes[`${API_URL}/v1/users/me`] = () => json({ data: { _id: "user" } });

			const response = await app().fetch(mcpRequest("novu-api-key"), API_KEY_ONLY_ENV, ctx);

			expect(response.status).toBe(200);
			expect(calledUrls()).toEqual([`${API_URL}/v1/users/me`]);
		});
	});

	it("rejects a region this deployment doesn't serve", async () => {
		const response = await createApp(serveMcp).fetch(
			new Request(`${ORIGIN}/?region=eu`, { method: "POST" }),
			OAUTH_ENV,
			ctx,
		);

		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: "invalid_region" });
	});

	it("sends any other path to the docs", async () => {
		const response = await createApp(serveMcp).fetch(
			new Request(`${ORIGIN}/oauth/register`, { method: "POST" }),
			OAUTH_ENV,
			ctx,
		);

		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(
			"https://docs.novu.co/platform/additional-resources/mcp",
		);
	});
});
