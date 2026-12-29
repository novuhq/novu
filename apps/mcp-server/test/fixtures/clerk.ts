/** A deployment with OAuth on, and what Clerk answers about the tokens it issued. */
export const ORIGIN = "https://mcp.example.com";
export const FAPI_URL = "https://clerk.mcp.example.test";
export const CLERK_VERIFY_URL = "https://api.clerk.com/oauth_applications/access_tokens/verify";
export const CLERK_EVENTS_URL = "https://api.clerk.com/v1/mcp_events";
export const SCOPES = "user:org:read email profile offline_access";
export const CLERK_USER_ID = `user_${"a".repeat(27)}`;

export const API_KEY_ONLY_ENV = {
	NOVU_API_URL: "https://api.example.test",
	NOVU_REGION: "us",
} as Env;

export const OAUTH_ENV = {
	...API_KEY_ONLY_ENV,
	CLERK_PUBLISHABLE_KEY: `pk_test_${btoa("clerk.mcp.example.test$")}`,
	CLERK_SECRET_KEY: "sk_test_mcp",
} as Env;

/** What Clerk's Backend API returns for an OAuth access token it issued. */
export function clerkToken(aud: string[], overrides: Record<string, unknown> = {}) {
	return {
		aud,
		client_id: "client_cursor",
		created_at: 1,
		expiration: null,
		expired: false,
		id: "oat_id_1",
		object: "clerk_idp_oauth_access_token",
		revocation_reason: null,
		revoked: false,
		scopes: SCOPES.split(" "),
		subject: CLERK_USER_ID,
		type: "oauth_token",
		updated_at: 1,
		...overrides,
	};
}

export function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}
