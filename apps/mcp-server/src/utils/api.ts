/**
 * Clerk OAuth access tokens are opaque and prefixed with `oat_`. This is the
 * single place that invariant lives — scheme selection, probe gating, and
 * display labels are all derived from it.
 */
export function isOAuthToken(token: string): boolean {
	return token.startsWith("oat_");
}

/** The MCP server's version, as it tells MCP clients and the Novu API. */
export const MCP_SERVER_VERSION = "1.0.0";

/**
 * Names the MCP server to the Novu API on every call. The API's audit log reads
 * it to show a change made with a secret key through the MCP server as made
 * through MCP rather than through the API.
 */
const NOVU_USER_AGENT = `novu-mcp/${MCP_SERVER_VERSION}`;

export class NovuApiUtils {
	/**
	 * Prepare headers for Novu API requests.
	 *
	 * OAuth access tokens are relayed verbatim as a Bearer token so the Novu API
	 * can validate them with Clerk and resolve org/permissions. Any other token
	 * is treated as a legacy Novu API key and sent with the `ApiKey` scheme.
	 *
	 * `environmentId` is forwarded as the `Novu-Environment-Id` header, and only
	 * for OAuth tokens: OAuth sessions are org-bound and default to the
	 * Development environment, so the header is how they target a specific one
	 * (the API validates the id belongs to the token's organization). API keys
	 * are already environment-bound, so the header is never sent for them.
	 *
	 * Every request also names the MCP server in the `Novu-User-Agent` header.
	 */
	static prepareHeaders(
		token: string,
		options?: { idempotencyKey?: string; environmentId?: string },
	): Record<string, string> {
		const oauth = isOAuthToken(token);
		const headers: Record<string, string> = {
			Authorization: `${oauth ? "Bearer" : "ApiKey"} ${token}`,
			"Content-Type": "application/json",
			"Novu-User-Agent": NOVU_USER_AGENT,
		};

		if (options?.idempotencyKey) {
			headers["idempotency-key"] = options.idempotencyKey;
		}

		if (options?.environmentId && oauth) {
			headers["Novu-Environment-Id"] = options.environmentId;
		}

		return headers;
	}

	/**
	 * Fetch the authenticated user from the Novu API. Shared by the whoami tool
	 * and the initialize-time credential probe.
	 */
	static fetchCurrentUser(token: string, apiUrl: string): Promise<Response> {
		return fetch(`${apiUrl}/v1/users/me`, {
			headers: NovuApiUtils.prepareHeaders(token),
			method: "GET",
		});
	}

	/**
	 * Build query parameters from an object
	 */
	static buildQueryParams(params: Record<string, any>): URLSearchParams {
		const queryParams = new URLSearchParams();

		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined && value !== null) {
				if (Array.isArray(value)) {
					// Handle array parameters - add each item as separate parameter
					value.forEach((item) => queryParams.append(key, item.toString()));
				} else {
					queryParams.append(key, value.toString());
				}
			}
		}

		return queryParams;
	}
}
