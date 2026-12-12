import { clerkInstrumentServer } from "@clerk/mcp-tools/hono";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { REGION_DASHBOARD_URLS } from "../regions";
import type { ToolAccessors } from "../utils/tool-accessors";
import { FEEDBACK_SERVER_INFO } from "./feedback";
import { registerHostedTools } from "./hosted-tools";
import type { NovuProps } from "./props";

function accessorsFor(props: NovuProps): ToolAccessors {
	return {
		getApiUrl: () => props.apiUrl,
		getDashboardUrl: () => REGION_DASHBOARD_URLS[props.region] ?? REGION_DASHBOARD_URLS.us,
		getToken: () => props.token,
	};
}

/**
 * Creates the MCP server for one request, with every hosted tool bound to that
 * request's credential.
 *
 * `clerkInstrumentServer` runs before any tool is registered, because Clerk
 * only times the handlers registered after it. `tools: false` keeps it from
 * adding a `submit_feedback` of its own: `registerHostedTools` adds ours, and
 * leaves it out on deployments without a Clerk secret.
 */
export function createNovuServer(
	props: NovuProps,
	feedbackSecretKey: string | undefined,
): McpServer {
	const server = new McpServer(FEEDBACK_SERVER_INFO);
	clerkInstrumentServer(server, { tools: false });

	registerHostedTools(server, {
		accessors: accessorsFor(props),
		feedbackSecretKey,
		getRegion: () => props.region,
	});

	return server;
}
