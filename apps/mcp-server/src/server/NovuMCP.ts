import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { REGION_DASHBOARD_URLS } from "../regions";
import type { ToolAccessors } from "../utils/tool-accessors";
import { FEEDBACK_SERVER_INFO } from "./feedback";
import { registerHostedTools } from "./hosted-tools";
import type { NovuProps } from "./props";

export type { NovuProps };

/**
 * Retired: the Worker now serves MCP statelessly (`./stateless.ts`). The class
 * is kept only because `wrangler.jsonc` still binds and migrates it; removing
 * it needs a `deleted_classes` migration, which deletes its stored sessions.
 */
export class NovuMCP extends McpAgent<Env, unknown, NovuProps> {
	server = new McpServer(FEEDBACK_SERVER_INFO);

	async init() {
		console.log("Novu MCP Server initializing...");
		this.registerAllTools();
		console.log("All Novu tools registered successfully");
	}

	private getAccessors = (): ToolAccessors => ({
		getApiUrl: () => this.props?.apiUrl ?? "https://api.novu.co",
		getDashboardUrl: () => REGION_DASHBOARD_URLS[this.getRegion()] ?? REGION_DASHBOARD_URLS.us,
		getToken: () => this.props?.token ?? null,
	});

	private getRegion = (): string => {
		return this.props?.region ?? "us";
	};

	private registerAllTools() {
		registerHostedTools(this.server, {
			accessors: this.getAccessors(),
			feedbackSecretKey: this.env.CLERK_SECRET_KEY,
			getRegion: this.getRegion,
		});
	}
}
