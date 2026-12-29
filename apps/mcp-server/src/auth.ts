import {
	authorizationServerMetadataHandler,
	clerkInstrumentHandler,
	type McpAuthOptions,
	protectedResourceMetadataHandler,
} from "@clerk/mcp-tools/hono";
import type { Context, MiddlewareHandler } from "hono";
import type { ServeMcp } from "./server/serve-mcp";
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
 * Options shared by the MCP endpoint and the protected resource metadata, so
 * the metadata lists the scopes the challenge asks for.
 */
function clerkAuthOptions(origin: string): McpAuthOptions {
	return {
		challengeScopes: [...OAUTH_SCOPES],
		// Every MCP request needs a token, `initialize` and the lists included.
		discoverable: false,
		// RFC 9728: the resource is the MCP endpoint, which is the origin root.
		// Clerk accepts a token whose `aud` is this URL with or without the slash.
		resourceUrl: origin,
	};
}

/**
 * One Clerk handler per origin the Worker answers on (its custom domain, and
 * localhost in `wrangler dev`), since the origin is the resource. Kept per
 * `env` too, which is the same object for every request of an isolate.
 */
function perOrigin<T>(build: (origin: string, env: Env) => T): (c: Context<AppEnv>) => T {
	const builtByEnv = new WeakMap<Env, Map<string, T>>();
	return (c) => {
		const { origin } = new URL(c.req.url);
		const built = builtByEnv.get(c.env) ?? new Map<string, T>();
		builtByEnv.set(c.env, built);
		let value = built.get(origin);
		if (value === undefined) {
			value = build(origin, c.env);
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

/** Reads a bearer token the way Clerk's handler does: any case, any whitespace. */
function readBearerToken(header: string | undefined): string | null {
	const [scheme, token, ...rest] = (header ?? "").trim().split(/\s+/);
	return scheme?.toLowerCase() === "bearer" && token && rest.length === 0 ? token : null;
}

/**
 * Whether Clerk judges the token: an OAuth access token, or any JWT, such as a
 * Clerk session token sent by mistake, which Clerk refuses with a challenge.
 * Novu API keys are hex strings, so they never look like a JWT.
 */
function isClerkToken(token: string): boolean {
	return isOAuthToken(token) || /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token);
}

/**
 * Checks an API key against the live Novu API. Without sessions each request
 * stands alone, so each one is checked, as Clerk checks each OAuth token: the
 * tool list and `submit_feedback` never reach the Novu API, which would
 * otherwise be the only thing to reject a made-up key.
 */
async function rejectInvalidApiKey(token: string, apiUrl: string): Promise<Response | null> {
	try {
		const { ok, status } = await NovuApiUtils.fetchCurrentUser(token, apiUrl);
		if (status === 401 || status === 403) return apiKeyUnauthorizedResponse();
		// The API rate-limits after it authenticates, so a 429 is a valid key.
		// The tool's own API call reports the limit, with its `Retry-After`.
		return ok || status === 429 ? null : serviceUnavailableResponse();
	} catch {
		return serviceUnavailableResponse();
	}
}

/**
 * The MCP endpoint: decides how the request authenticates, then serves it.
 * Clerk's handler verifies OAuth access tokens, audience included, sends the
 * 401 challenge when there is no token, and reports the activity to the Clerk
 * instance's MCP Analytics (never tool arguments or results). Novu API keys
 * share the `Bearer` scheme, so any other token is checked with the Novu API
 * instead; with OAuth off, that is every token.
 */
export function mcpEndpoint(serveMcp: ServeMcp): (c: Context<AppEnv>) => Promise<Response> {
	const clerkHandlerFor = perOrigin((origin, env) =>
		clerkInstrumentHandler(
			(request, { authInfo }) =>
				serveMcp(request, env, { authInfo, token: authInfo?.token ?? null }),
			clerkAuthOptions(origin),
		),
	);

	return async (c) => {
		const token = readBearerToken(c.req.header("authorization"));

		if (isOAuthEnabled(c.env) && (!token || isClerkToken(token))) {
			return clerkHandlerFor(c)(c);
		}

		if (!token) {
			return apiKeyUnauthorizedResponse();
		}

		const rejection = await rejectInvalidApiKey(token, c.env.NOVU_API_URL);

		return rejection ?? serveMcp(c.req.raw, c.env, { token });
	};
}
