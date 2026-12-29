import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { ServeMcp } from "../src/server/serve-mcp";

const CHALLENGE_URL = "https://mcp.example.com/.well-known/openai-apps-challenge";
const TOKEN = "challenge_token_1";

const ENV = {
	CLERK_PUBLISHABLE_KEY: `pk_test_${btoa("clerk.mcp.example.test$")}`,
	CLERK_SECRET_KEY: "sk_test_mcp",
	NOVU_API_URL: "https://api.example.test",
	NOVU_REGION: "us",
} as Env;

const ctx = {
	passThroughOnException() {},
	props: {},
	waitUntil() {},
} as unknown as ExecutionContext;

describe("the OpenAI apps domain verification", () => {
	let serveMcp: ReturnType<typeof vi.fn<ServeMcp>>;
	const app = () => createApp((...args) => serveMcp(...args));

	beforeEach(() => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL | Request) => {
				throw new Error(`Unexpected fetch to ${String(input)}`);
			}),
		);
		serveMcp = vi.fn<ServeMcp>();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("serves the token as plain text without authentication", async () => {
		const response = await app().fetch(
			new Request(CHALLENGE_URL),
			{ ...ENV, OPENAI_APPS_CHALLENGE: TOKEN },
			ctx,
		);

		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toMatch(/^text\/plain/);
		expect(await response.text()).toBe(TOKEN);
		expect(serveMcp).not.toHaveBeenCalled();
	});

	it("answers 404 on a deployment without a token", async () => {
		const response = await app().fetch(new Request(CHALLENGE_URL), ENV, ctx);

		expect(response.status).toBe(404);
		expect(serveMcp).not.toHaveBeenCalled();
	});
});
