import {
	authorizationServerMetadataHandler,
	clerkInstrumentHandler,
	type McpAuthOptions,
	protectedResourceMetadataHandler,
} from "@clerk/mcp-tools/hono";
import type { Context, MiddlewareHandler } from "hono";
import { propsFor } from "./server/props";
import type { ServeMcp } from "./server/stateless";
import { isOAuthToken, NovuApiUtils } from "./utils/api";

export type AppEnv = { Bindings: Env };

// Scopes the 401 challenge asks for, and the protected resource metadata
// lists. user:org:read first so clients that truncate scope lists still pick
// it up: it makes the consent screen ask which organization to act for.
const OAUTH_SCOPES = ["user:org:read", "email", "profile", "offline_access"] as const;

/**
 * OAuth is on when the deployment has the keys of the Clerk instance that
 * issues its tokens: `CLERK_PUBLISHABLE_KEY` names the authorization server
 * (Clerk's Frontend API), `CLERK_SECRET_KEY` verifies tokens. Without both the
 * deployment is API-key only (self-hosted mode): the discovery endpoints 404
 * and the 401 challenge carries no OAuth metadata.
 */
function isOAuthEnabled(env: Env): boolean {
	return Boolean(env.CLERK_PUBLISHABLE_KEY && env.CLERK_SECRET_KEY);
}

/**
 * Options shared by `clerkInstrumentHandler` and the protected resource
 * metadata, so the metadata lists the scopes the challenge asks for and names
 * the exact resource tokens are checked against.
 */
function clerkAuthOptions(origin: string): McpAuthOptions {
	return {
		challengeScopes: [...OAUTH_SCOPES],
		// Every MCP request needs a token: no tool works without a credential.
		discoverable: false,
		// Reports tool calls and 401/403/421 answers to the Clerk instance of
		// CLERK_SECRET_KEY, in its MCP analytics and audit log.
		reporting: true,
		// RFC 9728: the resource is the MCP endpoint, which is the origin root
		// (https://mcp.novu.co on the US deployment). Clerk requires it in the
		// token's `aud`, with or without the trailing slash, so a token issued for
		// another region or server is refused.
		resourceUrl: origin,
	};
}

/**
 * One Clerk handler per origin the Worker answers on (its custom domain, and
 * localhost in `wrangler dev`), since the origin is the resource.
 */
function perOrigin<T>(build: (origin: string) => T): (c: Context) => T {
	const built = new Map<string, T>();
	return (c) => {
		const { origin } = new URL(c.req.url);
		let value = built.get(origin);
		if (value === undefined) {
			value = build(origin);
			built.set(origin, value);
		}
		return value;
	};
}

const protectedResourceMetadataFor = perOrigin((origin) =>
	protectedResourceMetadataHandler(clerkAuthOptions(origin)),
);

/** Points clients at Clerk, which handles registration, consent and tokens. */
export const protectedResourceMetadata = (c: Context<AppEnv>) => protectedResourceMetadataFor(c)(c);

/** Clerk's own metadata, for clients that look for it on the MCP host. */
export const authorizationServerMetadata = authorizationServerMetadataHandler();

export const requireOAuth: MiddlewareHandler<AppEnv> = async (c, next) =>
	isOAuthEnabled(c.env) ? next() : oauthDisabledResponse();

function oauthDisabledResponse(): Response {
	return Response.json(
		{ error: "not_found", error_description: "OAuth is not enabled on this deployment" },
		{ status: 404 },
	);
}

/**
 * 401 for a missing or rejected API key. It carries no OAuth metadata, so a
 * client that presented an API key never starts the OAuth flow.
 */
function apiKeyUnauthorizedResponse(): Response {
	return Response.json(
		{ error: "unauthorized", error_description: "Authorization required" },
		{ headers: { "WWW-Authenticate": "Bearer" }, status: 401 },
	);
}

function serviceUnavailableResponse(): Response {
	return Response.json(
		{
			error: "service_unavailable",
			error_description:
				"Unable to verify credentials — Novu API is unreachable. Please retry shortly.",
		},
		{ status: 503 },
	);
}

/** Reads a bearer token the way Clerk does: any case, any whitespace. */
function readBearerToken(header: string | undefined): string | null {
	const [scheme, token, ...rest] = (header ?? "").trim().split(/\s+/);
	return scheme?.toLowerCase() === "bearer" && token && rest.length === 0 ? token : null;
}

function isInitializeRequest(bodyText: string): boolean {
	try {
		const parsed = JSON.parse(bodyText);
		const messages = Array.isArray(parsed) ? parsed : [parsed];
		return messages.some((m) => m && typeof m === "object" && m.method === "initialize");
	} catch {
		return false;
	}
}

/**
 * Validates an API key against the live Novu API at initialize time so a bad
 * key fails fast. Reads a copy of the body, so the request forwards unchanged.
 */
async function probeApiKey(
	request: Request,
	token: string,
	apiUrl: string,
): Promise<Response | null> {
	if (request.method !== "POST" || !isInitializeRequest(await request.clone().text())) {
		return null;
	}

	try {
		const response = await NovuApiUtils.fetchCurrentUser(token, apiUrl);
		if (response.status === 401 || response.status === 403) return apiKeyUnauthorizedResponse();
		if (!response.ok) return serviceUnavailableResponse();
	} catch {
		return serviceUnavailableResponse();
	}

	return null;
}

/** A compact JWS: three base64url segments. Novu API keys never have dots. */
const JWT_PATTERN = /^[\w-]+\.[\w-]+\.[\w-]+$/;

/**
 * Tokens Clerk judges: opaque OAuth access tokens, and any JWT. A JWT is never
 * a Novu API key, so it is either a JWT-format OAuth access token or something
 * Clerk refuses, such as a Clerk session token, which `acceptsToken:
 * 'oauth_token'` rejects with an `invalid_token` challenge.
 */
function isClerkToken(token: string): boolean {
	return isOAuthToken(token) || JWT_PATTERN.test(token);
}

/**
 * Serves an OAuth request through `clerkInstrumentHandler`, which verifies the
 * token with Clerk (issuer, expiry, revocation, and the audience being this
 * origin's resource), answers a missing or rejected token with the MCP 401
 * challenge, and reports the request's tool calls to Clerk. It is built per
 * request so the handler sees this request's bindings; it holds no state, and
 * Clerk keeps its client per set of keys.
 */
function serveWithClerk(c: Context<AppEnv>, serveMcp: ServeMcp): Promise<Response> {
	const { origin } = new URL(c.req.url);
	const handler = clerkInstrumentHandler(
		(request, { authInfo }) =>
			serveMcp(request, {
				authInfo,
				feedbackSecretKey: c.env.CLERK_SECRET_KEY,
				props: propsFor(c.env, authInfo?.token ?? null),
			}),
		clerkAuthOptions(origin),
	);

	return handler(c);
}

/**
 * The MCP endpoint, for every HTTP method. With OAuth on, a request without a
 * token or with a Clerk token goes through Clerk. Novu API keys share the
 * `Bearer` scheme, so any other token is probed against the Novu API instead;
 * with OAuth off, that is every token.
 */
export function mcpEndpoint(serveMcp: ServeMcp) {
	return async (c: Context<AppEnv>): Promise<Response> => {
		const token = readBearerToken(c.req.header("authorization"));

		if (isOAuthEnabled(c.env) && (!token || isClerkToken(token))) {
			return serveWithClerk(c, serveMcp);
		}

		if (!token) {
			return apiKeyUnauthorizedResponse();
		}

		const rejection = await probeApiKey(c.req.raw, token, c.env.NOVU_API_URL);
		if (rejection) {
			return rejection;
		}

		return serveMcp(c.req.raw, {
			feedbackSecretKey: c.env.CLERK_SECRET_KEY,
			props: propsFor(c.env, token),
		});
	};
}
