/**
 * The credential and deployment settings a request's MCP server works with.
 * The token may be a Clerk OAuth access token (oat_...) or a legacy Novu API key.
 * `apiUrl` is the Novu API base URL for this deployment's region; `region` is
 * the display label surfaced by `whoami`.
 */
export type NovuProps = {
	token: string | null;
	apiUrl: string;
	region: string;
};

/** The region this deployment serves, `us` when `NOVU_REGION` is unset. */
export function resolveRegion(env: Env): string {
	return env.NOVU_REGION?.trim() || "us";
}

export function propsFor(env: Env, token: string | null): NovuProps {
	return { apiUrl: env.NOVU_API_URL, region: resolveRegion(env), token };
}
