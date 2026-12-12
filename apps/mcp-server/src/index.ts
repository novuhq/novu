import { createApp } from "./app";
import { NovuMCP } from "./server/NovuMCP";
import { serveStatelessMcp } from "./server/stateless";

// No longer serves requests. Its Durable Object binding and migration stay in
// wrangler.jsonc until a migration deletes the class, so the export stays too.
export { NovuMCP };

export default createApp(serveStatelessMcp);
