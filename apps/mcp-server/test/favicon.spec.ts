import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { ServeMcp } from "../src/server/serve-mcp";

const BASE_URL = "https://mcp.example.com";
const FAVICON_URL = "https://www.novu.co/favicon/favicon-512x512.png";
const DOCS_URL = "https://docs.novu.co/platform/additional-resources/mcp";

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

describe("the favicon", () => {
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

	it("redirects to the Novu logo without authentication", async () => {
		const response = await app().fetch(new Request(`${BASE_URL}/favicon.ico`), ENV, ctx);

		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(FAVICON_URL);
		expect(serveMcp).not.toHaveBeenCalled();
	});

	it("still redirects unknown paths to the docs", async () => {
		const response = await app().fetch(new Request(`${BASE_URL}/some-other-path`), ENV, ctx);

		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(DOCS_URL);
		expect(serveMcp).not.toHaveBeenCalled();
	});
});
