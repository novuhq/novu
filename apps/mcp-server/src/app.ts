import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import {
	type AppEnv,
	authorizationServerMetadata,
	mcpEndpoint,
	protectedResourceMetadata,
	requireOAuth,
} from "./auth";
import { REGION_HOSTS } from "./regions";
import { resolveRegion } from "./server/props";
import type { ServeMcp } from "./server/stateless";

export type { ServeMcp };

const PRM_PATH = "/.well-known/oauth-protected-resource";
const AS_METADATA_PATHS = [
	"/.well-known/oauth-authorization-server",
	"/.well-known/openid-configuration",
];
const OPENAI_APPS_CHALLENGE_PATH = "/.well-known/openai-apps-challenge";
const DOCS_URL = "https://docs.novu.co/platform/additional-resources/mcp";
const FAVICON_PATH = "/favicon.ico";
const FAVICON_URL = "https://www.novu.co/favicon/favicon-512x512.png";

const validateRegion: MiddlewareHandler<AppEnv> = async (c, next) => {
	const region = resolveRegion(c.env);
	const requestedRegion = c.req.query("region");
	if (!requestedRegion || requestedRegion === region) {
		return next();
	}

	const host = REGION_HOSTS[requestedRegion];
	const description = host
		? `This deployment serves the "${region}" region. To use "${requestedRegion}", connect to ${host} instead.`
		: `This deployment serves the "${region}" region and does not support region="${requestedRegion}".`;

	return Response.json(
		{ error: "invalid_region", error_description: description },
		{ status: 400 },
	);
};

export function createApp(serveMcp: ServeMcp): Hono<AppEnv> {
	const app = new Hono<AppEnv>();

	app.use(
		"*",
		cors({
			allowHeaders: [
				"Authorization",
				"Content-Type",
				"mcp-session-id",
				"mcp-protocol-version",
			],
			allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
			// Browser-based MCP clients can only start sign-in if they can read the challenge.
			exposeHeaders: ["mcp-session-id", "WWW-Authenticate"],
			maxAge: 86400,
			origin: "*",
		}),
	);
	app.use("*", validateRegion);

	app.on("GET", [PRM_PATH, `${PRM_PATH}/*`], requireOAuth, protectedResourceMetadata);
	app.on("GET", AS_METADATA_PATHS, requireOAuth, authorizationServerMetadata);
	// OpenAI's apps domain verification needs the bare token as plain text.
	app.get(OPENAI_APPS_CHALLENGE_PATH, (c) => {
		const token = c.env.OPENAI_APPS_CHALLENGE?.trim();
		return token ? c.text(token) : c.notFound();
	});
	// Claude's connector directory reads the favicon for the listing icon.
	app.get(FAVICON_PATH, () => Response.redirect(FAVICON_URL, 302));

	// Every method of the MCP endpoint goes through the same authentication.
	app.all("/", mcpEndpoint(serveMcp));

	app.all("*", () => Response.redirect(DOCS_URL, 302));

	return app;
}
