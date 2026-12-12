import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createNovuServer } from "./create-server";
import type { NovuProps } from "./props";

export type ServeMcpOptions = {
	props: NovuProps;
	/** Clerk secret for `submit_feedback`; without it the tool isn't registered. */
	feedbackSecretKey: string | undefined;
	/**
	 * The auth info `clerkInstrumentHandler` verified, for OAuth requests. It must
	 * reach the transport as the same object: Clerk links each tool call to its
	 * request by it, to report the call.
	 */
	authInfo?: AuthInfo;
};

/** Serves one MCP request with the request's credential. */
export type ServeMcp = (request: Request, options: ServeMcpOptions) => Promise<Response>;

/**
 * GET would open a standalone SSE stream and DELETE would end a session: a
 * stateless server has neither, so both get the 405 the MCP spec allows.
 */
function methodNotAllowed(): Response {
	return Response.json(
		{
			error: {
				code: -32000,
				message: "Method not allowed: send JSON-RPC messages with POST.",
			},
			id: null,
			jsonrpc: "2.0",
		},
		{ headers: { Allow: "POST" }, status: 405 },
	);
}

/**
 * Stateless streamable HTTP: a fresh server and transport for every request,
 * so concurrent requests never share a credential or a transport. Clients that
 * still send an `mcp-session-id` from the earlier sessionful server keep
 * working, since a stateless transport ignores it. Responses are JSON, never
 * SSE, so the server can close as soon as the response is ready.
 */
export const serveStatelessMcp: ServeMcp = async (
	request,
	{ props, feedbackSecretKey, authInfo },
) => {
	if (request.method !== "POST") {
		return methodNotAllowed();
	}

	const server = createNovuServer(props, feedbackSecretKey);
	const transport = new WebStandardStreamableHTTPServerTransport({
		enableJsonResponse: true,
		sessionIdGenerator: undefined,
	});

	try {
		await server.connect(transport);
		return await transport.handleRequest(request, { authInfo });
	} finally {
		await server.close();
	}
};
