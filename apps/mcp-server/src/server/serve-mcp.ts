import { clerkInstrumentServer } from "@clerk/mcp-tools/hono";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { REGION_DASHBOARD_URLS, resolveRegion } from "../regions";
import { FEEDBACK_SERVER_INFO } from "./feedback";
import { registerHostedTools } from "./hosted-tools";

/** Who sent the request. */
export type McpCaller = {
	/** The credential tools relay to the Novu API: a Clerk OAuth access token or a Novu API key. */
	token: string | null;
	/** What Clerk verified about an OAuth token. An API key has none, so its calls aren't reported to Clerk. */
	authInfo?: AuthInfo;
};

/** Serves one authenticated MCP request. */
export type ServeMcp = (request: Request, env: Env, caller: McpCaller) => Promise<Response>;

function createServer(env: Env, caller: McpCaller): McpServer {
	const region = resolveRegion(env);
	const server = new McpServer(FEEDBACK_SERVER_INFO);
	// Before the tools, so Clerk's MCP Analytics can time each one.
	// `registerHostedTools` adds `submit_feedback`, so Clerk's own copy stays off.
	clerkInstrumentServer(server, { tools: false });
	registerHostedTools(server, {
		accessors: {
			getApiUrl: () => env.NOVU_API_URL,
			getDashboardUrl: () => REGION_DASHBOARD_URLS[region] ?? REGION_DASHBOARD_URLS.us,
			getToken: () => caller.token,
		},
		feedbackSecretKey: env.CLERK_SECRET_KEY,
		getRegion: () => region,
	});

	return server;
}

/**
 * Stateless: every request gets its own server and transport, so nothing is shared between callers and no session is
 * kept. A client that still sends an `mcp-session-id` from an earlier deployment is served like any other.
 */
export const serveMcp: ServeMcp = async (request, env, caller) => {
	// GET opens a stream for server messages and DELETE ends a session; without sessions the MCP spec answers both 405.
	if (request.method !== "POST") {
		return Response.json(
			{ error: { code: -32000, message: "Method not allowed." }, id: null, jsonrpc: "2.0" },
			{ headers: { Allow: "POST" }, status: 405 },
		);
	}

	const server = createServer(env, caller);
	const transport = new WebStandardStreamableHTTPServerTransport({
		enableJsonResponse: true,
		sessionIdGenerator: undefined,
	});
	await server.connect(transport);

	try {
		return await transport.handleRequest(request, { authInfo: caller.authInfo });
	} finally {
		await server.close();
	}
};
