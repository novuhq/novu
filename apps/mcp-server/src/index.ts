import { createApp } from "./app";
import { serveMcp } from "./server/serve-mcp";

// Unused, but `wrangler.jsonc` still binds it. See the class.
export { NovuMCP } from "./server/NovuMCP";

export default createApp(serveMcp);
