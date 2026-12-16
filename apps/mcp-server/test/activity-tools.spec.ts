import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL, callTool, connectAllTools, textOf, tokenAccessors } from "./support";

type Json = Record<string, any>;
type Route = (url: URL) => { status?: number; body: unknown } | undefined;

const WORKFLOW_DB_ID = "64b7f0c2a1b2c3d4e5f60718";

const RANGE_EXCEEDS_RETENTION =
	"Requested date range exceeds your plan's retention period. The earliest accessible date for your plan is 2026-10-23. Please upgrade your plan to access older activities.";

/** Stubs fetch with the first route that answers; records every requested URL. */
function fakeApi(...routes: Route[]) {
	const urls: URL[] = [];
	const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
		const parsed = new URL(url);
		urls.push(parsed);
		const answer = routes.map((route) => route(parsed)).find(Boolean) ?? {
			body: { message: `unexpected ${parsed.pathname}` },
			status: 500,
		};

		return new Response(JSON.stringify(answer.body), {
			headers: { "Content-Type": "application/json" },
			status: answer.status ?? 200,
		});
	});
	vi.stubGlobal("fetch", fetchMock);

	return { fetchMock, urls };
}

const path =
	(pathname: string, body: unknown, status?: number): Route =>
	(url) =>
		url.pathname === pathname ? { body, status } : undefined;

const RUN_ID = "6750a1b2c3d4e5f607182930";

/** One notification of `/v1/notifications`, which the tools call a workflow run. */
function notification(overrides: Json = {}): Json {
	return {
		_environmentId: "env-1",
		_id: RUN_ID,
		_organizationId: "org-1",
		_subscriberId: "internal-1",
		_templateId: WORKFLOW_DB_ID,
		createdAt: "2026-11-20T10:00:00.000Z",
		jobs: [job()],
		payload: { resetUrl: "https://example.com/secret-link" },
		subscriber: { _id: "internal-1", email: "user@example.com", subscriberId: "user_123" },
		template: {
			_id: WORKFLOW_DB_ID,
			name: "Password reset",
			triggers: [{ identifier: "password-reset", type: "event", variables: [] }],
		},
		transactionId: "txn-1",
		...overrides,
	};
}

function job(overrides: Json = {}): Json {
	return {
		_id: "job-1",
		executionDetails: [],
		payload: { resetUrl: "https://example.com/secret-link" },
		providerId: "sendgrid",
		status: "skipped",
		step: { _id: "step-db-1", active: true, filters: [], name: "Email", stepId: "email-step" },
		type: "email",
		...overrides,
	};
}

function page(data: Json[], hasMore = false, pageIndex = 0, pageSize = 10): Json {
	return { data, hasMore, page: pageIndex, pageSize };
}

function requestRow(overrides: Json = {}): Json {
	return {
		createdAt: "2026-11-20T10:00:00.000Z",
		id: "req-1",
		requestBody: JSON.stringify({
			name: "password-reset",
			payload: { secret: "s3cr3t" },
			to: "user_123",
		}),
		responseBody: JSON.stringify({
			data: { acknowledged: true, status: "processed", transactionId: "txn-1" },
		}),
		statusCode: 201,
		transactionId: "txn-1",
		urlPattern: "/v1/events/trigger",
		...overrides,
	};
}

async function client() {
	return connectAllTools(tokenAccessors("api-key"));
}

function output(result: Awaited<ReturnType<typeof callTool>>): Json {
	expect(result.isError, textOf(result)).toBeFalsy();

	return JSON.parse(textOf(result));
}

describe("activity tools", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("are advertised as read-only, with a title", async () => {
		const { tools } = await (await client()).listTools();

		for (const name of ["get_workflow_runs", "get_workflow_run", "get_trigger_requests"]) {
			const tool = tools.find((candidate) => candidate.name === name)!;
			expect(tool.title, name).toBeTruthy();
			expect(tool.annotations, name).toEqual({
				destructiveHint: false,
				openWorldHint: false,
				readOnlyHint: true,
			});
		}
	});
});

describe("get_workflow_runs", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("lists notifications, resolving a trigger identifier to the workflow _id, and echoes the resolved filters", async () => {
		const api = fakeApi(
			path("/v2/workflows/password-reset", {
				data: { _id: WORKFLOW_DB_ID, name: "Password reset", workflowId: "password-reset" },
			}),
			path("/v1/notifications", page([notification()])),
		);

		const result = output(
			await callTool(await client(), "get_workflow_runs", {
				createdAfter: "2026-11-01",
				subscriberId: "user_123",
				workflowId: "password-reset",
			}),
		);

		const query = api.urls[1].searchParams;
		expect(api.urls[1].pathname).toBe("/v1/notifications");
		expect(query.getAll("templates")).toEqual([WORKFLOW_DB_ID]);
		expect(query.getAll("subscriberIds")).toEqual(["user_123"]);
		expect(query.get("after")).toBe("2026-11-01");
		expect(query.get("limit")).toBe("10");
		expect(query.get("page")).toBe("0");
		expect(result).toEqual({
			dashboardPath: expect.stringMatching(/^\/activity\/workflow-runs\?/),
			filters: {
				createdAfter: "2026-11-01",
				subscriberId: "user_123",
				workflowId: WORKFLOW_DB_ID,
				workflowIdentifier: "password-reset",
			},
			next: null,
			runs: [
				{
					createdAt: "2026-11-20T10:00:00.000Z",
					dashboardPath: `/activity/workflow-runs?activityItemId=${RUN_ID}`,
					id: RUN_ID,
					status: "completed",
					steps: [
						{
							status: "skipped",
							stepId: "email-step",
							stepName: "Email",
							stepType: "email",
						},
					],
					subscriberDashboardPath: "/subscribers/user_123",
					subscriberId: "user_123",
					transactionId: "txn-1",
					workflowDashboardPath: `/workflows/${WORKFLOW_DB_ID}`,
					workflowIdentifier: "password-reset",
					workflowName: "Password reset",
				},
			],
		});
		expect(JSON.stringify(result)).not.toContain("secret-link");
	});

	it("links to the runs page with the workflow _id, never the trigger identifier", async () => {
		fakeApi(
			path("/v2/workflows/password-reset", {
				data: { _id: WORKFLOW_DB_ID, workflowId: "password-reset" },
			}),
			path("/v1/notifications", page([])),
		);

		const result = output(
			await callTool(await client(), "get_workflow_runs", {
				channels: ["email", "sms"],
				createdAfter: "2026-11-23",
				createdBefore: "2026-11-23T23:59:59.999Z",
				statuses: ["error"],
				subscriberId: "user_123",
				workflowId: "password-reset",
			}),
		);

		const link = new URL(result.dashboardPath, "https://dashboard.test");
		expect(link.pathname).toBe("/activity/workflow-runs");
		expect(Object.fromEntries(link.searchParams)).toEqual({
			after: "2026-11-23T00:00:00.000Z",
			before: "2026-11-23T23:59:59.999Z",
			channels: "email,sms",
			dateRange: "custom",
			subscriberId: "user_123",
			workflows: WORKFLOW_DB_ID,
		});
	});

	it("filters and links by severity, context, subscription, topic and transaction, as the page does", async () => {
		const api = fakeApi(path("/v1/notifications", page([])));

		const result = output(
			await callTool(await client(), "get_workflow_runs", {
				contextKeys: ["tenant:acme", "region:eu"],
				createdBefore: "2026-11-30",
				severity: ["high", "none"],
				subscriptionId: "sub_1",
				topicKey: "news",
				transactionId: "txn-1",
			}),
		);

		const query = api.urls[0].searchParams;
		// The API matches contexts exactly, so the tool keeps runs with all of them itself.
		expect(query.has("contextKeys")).toBe(false);
		expect(query.get("limit")).toBe("50");
		expect(query.getAll("severity")).toEqual(["high", "none"]);
		expect(query.get("subscriptionId")).toBe("sub_1");
		expect(query.get("topicKey")).toBe("news");
		expect(query.getAll("transactionId")).toEqual(["txn-1"]);
		expect(query.get("before")).toBe("2026-11-30");
		expect(result.filters).toEqual({
			contextKeys: ["tenant:acme", "region:eu"],
			createdBefore: "2026-11-30",
			severity: ["high", "none"],
			subscriptionId: "sub_1",
			topicKey: "news",
			transactionId: "txn-1",
		});

		const link = new URL(result.dashboardPath, "https://dashboard.test");
		expect(link.searchParams.getAll("contextKeys")).toEqual(["tenant:acme", "region:eu"]);
		expect(link.searchParams.get("severity")).toBe("high,none");
		expect(link.searchParams.get("subscriptionId")).toBe("sub_1");
	});

	it("keeps runs with all of the contexts asked for, also when they have more", async () => {
		fakeApi(
			path(
				"/v1/notifications",
				page([
					notification({ _id: "6750a1b2c3d4e5f607182941", contextKeys: ["tenant:acme"] }),
					notification({
						_id: "6750a1b2c3d4e5f607182942",
						contextKeys: ["region:eu", "tenant:acme"],
					}),
					notification({
						_id: "6750a1b2c3d4e5f607182943",
						contextKeys: ["tenant:other"],
					}),
					notification({ _id: "6750a1b2c3d4e5f607182944" }),
				]),
			),
		);

		const result = output(
			await callTool(await client(), "get_workflow_runs", { contextKeys: ["tenant:acme"] }),
		);

		expect(result.runs.map((run: Json) => run.id)).toEqual([
			"6750a1b2c3d4e5f607182941",
			"6750a1b2c3d4e5f607182942",
		]);
	});

	it("filters and links runs without a context, and runs with a tool step", async () => {
		const api = fakeApi(path("/v1/notifications", page([])));

		const result = output(
			await callTool(await client(), "get_workflow_runs", {
				channels: ["tool"],
				contextKeys: [""],
			}),
		);

		expect(api.urls[0].search).toContain("contextKeys=");
		expect(api.urls[0].searchParams.getAll("contextKeys")).toEqual([""]);
		expect(api.urls[0].searchParams.getAll("channels")).toEqual(["tool"]);
		expect(
			new URL(result.dashboardPath, "https://dashboard.test").searchParams.getAll(
				"contextKeys",
			),
		).toEqual([""]);
	});

	it("uses a database _id as is, so runs of a deleted workflow stay reachable", async () => {
		const api = fakeApi(path("/v1/notifications", page([notification()])));

		await callTool(await client(), "get_workflow_runs", { workflowId: WORKFLOW_DB_ID });

		expect(api.urls).toHaveLength(1);
		expect(api.urls[0].searchParams.getAll("templates")).toEqual([WORKFLOW_DB_ID]);
	});

	it("derives each run's status from its steps and leaves out the trigger", async () => {
		fakeApi(
			path(
				"/v1/notifications",
				page([
					notification({
						_id: "6750a1b2c3d4e5f607182931",
						jobs: [
							job({ status: "completed", type: "trigger" }),
							job({ status: "completed" }),
							job({ _id: "job-2", status: "delayed", type: "digest" }),
						],
					}),
					notification({
						_id: "6750a1b2c3d4e5f607182932",
						jobs: [
							job({ status: "failed" }),
							job({ _id: "job-2", status: "canceled" }),
						],
					}),
					notification({
						_id: "6750a1b2c3d4e5f607182933",
						jobs: [
							job({ status: "completed" }),
							job({ _id: "job-2", status: "merged" }),
						],
					}),
				]),
			),
		);

		const result = output(await callTool(await client(), "get_workflow_runs", {}));

		expect(result.runs.map((run: Json) => run.status)).toEqual([
			"processing",
			"error",
			"completed",
		]);
		expect(result.runs[0].steps.map((step: Json) => step.stepType)).toEqual([
			"email",
			"digest",
		]);
	});

	it("returns next as a cursor for the following page, ending where the first page ended", async () => {
		vi.useFakeTimers({ now: new Date("2026-12-15T10:00:00.000Z"), toFake: ["Date"] });
		const api = fakeApi(
			path("/v1/notifications", page([notification(), notification()], true, 0, 2)),
		);

		const first = output(await callTool(await client(), "get_workflow_runs", { limit: 2 }));
		expect(api.urls[0].searchParams.get("before")).toBe("2026-12-15T10:00:00.000Z");
		expect(first.next).toBe(`2.1.0.${Date.parse("2026-12-15T10:00:00.000Z")}`);
		expect(api.urls).toHaveLength(1);

		// Runs created since the first page don't shift the next one.
		vi.setSystemTime(new Date("2026-12-15T10:05:00.000Z"));
		await callTool(await client(), "get_workflow_runs", { cursor: first.next, limit: 2 });
		vi.useRealTimers();

		expect(api.urls[1].searchParams.get("page")).toBe("1");
		expect(api.urls[1].searchParams.get("limit")).toBe("2");
		expect(api.urls[1].searchParams.get("before")).toBe("2026-12-15T10:00:00.000Z");
	});

	it("filters by status in pages of 50, resuming inside a page from its cursor", async () => {
		const queued = notification({ jobs: [job({ status: "queued" })] });
		const failedA = notification({
			_id: "6750a1b2c3d4e5f60718293a",
			jobs: [job({ status: "failed" })],
		});
		const completed = notification({ jobs: [job({ status: "completed" })] });
		const failedB = notification({
			_id: "6750a1b2c3d4e5f60718293b",
			jobs: [job({ status: "failed" })],
		});
		const api = fakeApi(path("/v1/notifications", page([queued, failedA, completed, failedB])));

		const first = output(
			await callTool(await client(), "get_workflow_runs", { limit: 1, statuses: ["error"] }),
		);

		expect(api.urls[0].searchParams.get("limit")).toBe("50");
		expect(api.urls[0].searchParams.has("statuses")).toBe(false);
		expect(first.runs.map((run: Json) => run.id)).toEqual(["6750a1b2c3d4e5f60718293a"]);
		expect(first.next).toMatch(/^50\.0\.2\.\d+$/);

		const second = output(
			await callTool(await client(), "get_workflow_runs", {
				cursor: first.next,
				limit: 1,
				statuses: ["error"],
			}),
		);

		expect(api.urls[1].searchParams.get("page")).toBe("0");
		expect(second.runs.map((run: Json) => run.id)).toEqual(["6750a1b2c3d4e5f60718293b"]);
		expect(second.next).toBeNull();
	});

	it("stops a status scan at 500 runs and says how to continue", async () => {
		const completedPage = Array.from({ length: 50 }, () =>
			notification({ jobs: [job({ status: "completed" })] }),
		);
		const api = fakeApi(path("/v1/notifications", page(completedPage, true, 0, 50)));

		const result = output(
			await callTool(await client(), "get_workflow_runs", { statuses: ["error"] }),
		);

		expect(api.urls).toHaveLength(10);
		expect(result.runs).toEqual([]);
		expect(result.next).toMatch(/^50\.10\.0\.\d+$/);
		expect(result.note).toBe(
			"Scanned 500 runs and stopped at the cap of 500. Pass next as cursor to scan older runs.",
		);
	});

	it("explains a cursor it did not issue instead of listing", async () => {
		const api = fakeApi();

		const result = await callTool(await client(), "get_workflow_runs", {
			cursor: "eyJjcmVhdGVkX2F0IjoiMjAyNiJ9",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 400 });
		expect(textOf(result)).toContain("without cursor");
		expect(api.urls).toHaveLength(0);
	});

	it("says explicitly that no runs matched, and where to look next", async () => {
		fakeApi(path("/v1/notifications", page([])));

		const result = output(
			await callTool(await client(), "get_workflow_runs", { subscriberId: "user_123" }),
		);

		expect(result.runs).toEqual([]);
		expect(result.note).toBe(
			"No workflow runs matched these filters within your plan's activity retention window. If the trigger may have been rejected, check get_trigger_requests.",
		);
	});

	it("reports an unknown trigger identifier instead of an empty list", async () => {
		const api = fakeApi(
			path("/v2/workflows/missing", { message: "Workflow cannot be found" }, 404),
		);

		const result = await callTool(await client(), "get_workflow_runs", {
			workflowId: "missing",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent).toEqual({
			error: { message: expect.stringContaining("get_workflows"), status: 404 },
		});
		expect(api.urls).toHaveLength(1);
	});

	it("searches from the start of the retention window when createdAfter is before it, and says so", async () => {
		const api = fakeApi(
			(url) =>
				url.pathname === "/v1/notifications" && url.searchParams.has("after")
					? { body: { message: RANGE_EXCEEDS_RETENTION, statusCode: 402 }, status: 402 }
					: undefined,
			path("/v1/notifications", page([notification()])),
		);

		const result = output(
			await callTool(await client(), "get_workflow_runs", {
				createdAfter: "2025-01-01",
				createdBefore: "2026-11-30",
				subscriberId: "user_123",
			}),
		);

		expect(result.runs).toHaveLength(1);
		expect(result.filters.createdAfter).toBeUndefined();
		expect(result.filters.createdBefore).toBe("2026-11-30");
		expect(result.note).toBe(
			`createdAfter 2025-01-01 is before your plan's activity retention window, so this searched from the start of the window instead. ${RANGE_EXCEEDS_RETENTION}`,
		);
		expect(api.urls).toHaveLength(2);
		expect(api.urls[1].searchParams.has("after")).toBe(false);
		expect(api.urls[1].searchParams.get("before")).toBe("2026-11-30");
		expect(api.urls[1].searchParams.get("subscriberIds")).toBe("user_123");
	});

	it("says no runs matched in the window it searched instead of a createdAfter before it", async () => {
		fakeApi(
			(url) =>
				url.pathname === "/v1/notifications" && url.searchParams.has("after")
					? { body: { message: RANGE_EXCEEDS_RETENTION, statusCode: 402 }, status: 402 }
					: undefined,
			path("/v1/notifications", page([])),
		);

		const result = output(
			await callTool(await client(), "get_workflow_runs", { createdAfter: "2025-01-01" }),
		);

		expect(result.note).toContain("so this searched from the start of the window instead");
		expect(result.note).toContain(
			"No workflow runs matched these filters within your plan's activity retention window.",
		);
	});

	it("explains a date range wholly outside the plan's retention and what to send instead", async () => {
		// Without after the API starts at the window's start, after createdBefore, and refuses the range as reversed.
		const api = fakeApi(
			(url) =>
				url.pathname === "/v1/notifications" && url.searchParams.has("after")
					? { body: { message: RANGE_EXCEEDS_RETENTION, statusCode: 402 }, status: 402 }
					: undefined,
			path(
				"/v1/notifications",
				{
					message:
						"Invalid date range: start date (after) must be earlier than end date (before)",
					statusCode: 400,
				},
				400,
			),
		);

		const result = await callTool(await client(), "get_workflow_runs", {
			createdAfter: "2025-01-01",
			createdBefore: "2025-02-01",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 402 });
		expect(textOf(result)).toContain("2026-10-23");
		expect(textOf(result)).toContain(
			"Omit the date filters to search the whole retention window.",
		);
		expect(api.urls).toHaveLength(2);
	});

	it("doesn't list again when the date range outside retention has no createdAfter", async () => {
		const api = fakeApi(
			path("/v1/notifications", { message: RANGE_EXCEEDS_RETENTION, statusCode: 402 }, 402),
		);

		const result = await callTool(await client(), "get_workflow_runs", {
			createdBefore: "2025-02-01",
		});

		expect(result.isError).toBe(true);
		expect(api.urls).toHaveLength(1);
	});

	it("rejects a date that is not ISO 8601 before calling the API", async () => {
		const api = fakeApi();

		const result = await callTool(await client(), "get_workflow_runs", {
			createdAfter: "last tuesday",
		});

		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("Expected an ISO 8601 date");
		expect(textOf(result)).toContain("at createdAfter");
		expect(api.urls).toHaveLength(0);
	});
});

describe("get_workflow_run", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const RUN_PATH = `/v1/notifications/${RUN_ID}`;

	const providerError = JSON.stringify({
		config: {
			headers: { Authorization: "Bearer SG.live-key" },
			url: "https://api.sendgrid.com",
		},
		message: "Request failed with status code 401",
		name: "AxiosError",
		request: { _header: "POST /v3/mail/send" },
		response: {
			data: { errors: [{ message: "The provided authorization grant is invalid" }] },
			headers: { "x-request-id": "abc" },
			status: 401,
		},
	});

	const failedRun = notification({
		jobs: [
			job({ _id: "job-0", status: "completed", type: "trigger" }),
			job({
				executionDetails: [
					{
						_id: "e1",
						createdAt: "2026-11-20T10:00:01.000Z",
						detail: "Step queued",
						raw: null,
						status: "Pending",
					},
					{
						_id: "e2",
						createdAt: "2026-11-20T10:00:02.000Z",
						detail: "Unexpected provider error",
						raw: providerError,
						status: "Failed",
					},
					{
						_id: "e3",
						createdAt: "2026-11-20T10:00:03.000Z",
						detail: "Not JSON",
						raw: "apiKey=SG.live-key",
						status: "Failed",
					},
				],
				status: "failed",
			}),
		],
	});

	it("reads a provider response only from failed and warning details, never the stored message", async () => {
		fakeApi(
			path(RUN_PATH, {
				data: notification({
					jobs: [
						job({
							executionDetails: [
								{
									_id: "e1",
									createdAt: "2026-11-20T10:00:01.000Z",
									detail: "Message created",
									raw: JSON.stringify({ message: "Your reset code is 123456" }),
									status: "Success",
								},
							],
							status: "completed",
							step: { _id: "step-db-2", name: "SMS", stepId: "sms-step" },
							type: "sms",
						}),
					],
				}),
			}),
			path("/v1/activity/requests", { data: [], total: 0 }),
		);

		const result = output(
			await callTool(await client(), "get_workflow_run", { workflowRunId: RUN_ID }),
		);

		expect(result.steps[0].executionDetails).toEqual([
			{ createdAt: "2026-11-20T10:00:01.000Z", detail: "Message created", status: "Success" },
		]);
		expect(JSON.stringify(result)).not.toContain("123456");
	});

	it("returns step errors, trimmed execution details and the trigger request", async () => {
		const api = fakeApi(
			path(RUN_PATH, { data: failedRun }),
			path("/v1/activity/requests", {
				// The API matches transactionId as a substring: txn-10 is another trigger.
				data: [requestRow({ id: "req-10", transactionId: "txn-10" }), requestRow()],
				page: 0,
				pageSize: 50,
				total: 2,
			}),
		);

		const result = output(
			await callTool(await client(), "get_workflow_run", { workflowRunId: RUN_ID }),
		);

		expect(api.urls[0].pathname).toBe(RUN_PATH);
		expect(api.urls[1].searchParams.get("transactionId")).toBe("txn-1");
		expect(api.urls[1].searchParams.get("limit")).toBe("50");
		expect(result.run).toEqual({
			createdAt: "2026-11-20T10:00:00.000Z",
			dashboardPath: `/activity/workflow-runs?activityItemId=${RUN_ID}`,
			id: RUN_ID,
			status: "error",
			subscriberDashboardPath: "/subscribers/user_123",
			subscriberId: "user_123",
			transactionId: "txn-1",
			workflowDashboardPath: `/workflows/${WORKFLOW_DB_ID}`,
			workflowId: WORKFLOW_DB_ID,
			workflowIdentifier: "password-reset",
			workflowName: "Password reset",
		});
		expect(result.steps).toHaveLength(1);
		expect(result.steps[0]).toMatchObject({
			errorMessage: "Not JSON",
			providerId: "sendgrid",
			status: "failed",
			stepId: "email-step",
			stepName: "Email",
			stepType: "email",
		});
		expect(result.steps[0].executionDetails).toEqual([
			{ createdAt: "2026-11-20T10:00:01.000Z", detail: "Step queued", status: "Pending" },
			{
				createdAt: "2026-11-20T10:00:02.000Z",
				detail: "Unexpected provider error",
				providerResponse: {
					message: "Request failed with status code 401",
					name: "AxiosError",
					response: {
						data: {
							errors: [{ message: "The provided authorization grant is invalid" }],
						},
						status: 401,
					},
				},
				status: "Failed",
			},
			{ createdAt: "2026-11-20T10:00:03.000Z", detail: "Not JSON", status: "Failed" },
		]);
		expect(result.triggerRequests).toEqual([
			{
				createdAt: "2026-11-20T10:00:00.000Z",
				dashboardPath: "/activity/requests?transactionId=txn-1&selectedLogId=req-1",
				id: "req-1",
				statusCode: 201,
				urlPattern: "/v1/events/trigger",
			},
		]);
		const text = JSON.stringify(result);
		for (const secret of ["SG.live-key", "x-request-id", "_header", "secret-link", "s3cr3t"]) {
			expect(text, secret).not.toContain(secret);
		}
	});

	it("keeps failures when a step has more execution details than the cap", async () => {
		const details = Array.from({ length: 15 }, (_, index) => ({
			_id: `e${index}`,
			createdAt: `2026-11-20T10:00:${String(index).padStart(2, "0")}.000Z`,
			detail: index === 0 ? "Provider rejected" : `Detail ${index}`,
			raw: null,
			status: index === 0 ? "Failed" : "Success",
		}));
		fakeApi(
			path(RUN_PATH, {
				data: notification({
					jobs: [job({ executionDetails: details, status: "failed" })],
				}),
			}),
			path("/v1/activity/requests", { data: [], total: 0 }),
		);

		const result = output(
			await callTool(await client(), "get_workflow_run", { workflowRunId: RUN_ID }),
		);

		const kept = result.steps[0].executionDetails;
		expect(kept).toHaveLength(10);
		expect(kept[0].detail).toBe("Provider rejected");
		expect(kept.at(-1).detail).toBe("Detail 14");
		expect(result.steps[0].executionDetailsOmitted).toBe(5);
		expect(result.steps[0].errorMessage).toBe("Provider rejected");
	});

	it("redacts credentials, the query and secret-looking path parts of URLs in provider messages", async () => {
		fakeApi(
			path(RUN_PATH, {
				data: notification({
					jobs: [
						job({
							executionDetails: [
								{
									_id: "e1",
									createdAt: "2026-11-20T10:00:01.000Z",
									detail: "HTTP request returned a non-object response",
									raw: JSON.stringify({
										message:
											"Expected an object from https://user:pw@api.example.com/hooks/T0123456789ABCDEFG/bot123456:AAHdqTcv/AbCdEfGhIjKlMnOpQrStUvWx/handle?token=short-secret-123",
									}),
									status: "Warning",
								},
							],
							status: "completed",
							step: { _id: "step-db-3", stepId: "http-step" },
							type: "http_request",
						}),
					],
				}),
			}),
			path("/v1/activity/requests", { data: [], total: 0 }),
		);

		const result = output(
			await callTool(await client(), "get_workflow_run", { workflowRunId: RUN_ID }),
		);

		expect(result.steps[0].executionDetails[0].providerResponse).toEqual({
			message:
				"Expected an object from https://api.example.com/hooks/[redacted]/[redacted]/[redacted]/handle?[redacted]",
		});
		for (const secret of [
			"short-secret-123",
			"user:pw",
			"T0123456789ABCDEFG",
			"AAHdqTcv",
			"AbCdEfGhIjKlMnOpQrStUvWx",
		]) {
			expect(JSON.stringify(result), secret).not.toContain(secret);
		}
	});

	it("says the trigger request lookup failed instead of failing the tool", async () => {
		fakeApi(
			path(RUN_PATH, { data: notification() }),
			path("/v1/activity/requests", { message: "Internal server error" }, 500),
		);

		const result = output(
			await callTool(await client(), "get_workflow_run", { workflowRunId: RUN_ID }),
		);

		expect(result.run.id).toBe(RUN_ID);
		expect(result.triggerRequests).toBeUndefined();
		expect(result.triggerRequestsError).toBe(
			"Could not look up the trigger request (status 500): Internal server error",
		);
	});

	it("returns a missing run as an error with its status", async () => {
		fakeApi(path(RUN_PATH, { message: "Notification not found" }, 404));

		const result = await callTool(await client(), "get_workflow_run", {
			workflowRunId: RUN_ID,
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 404 });
		expect(textOf(result)).toContain("Notification not found");
	});

	it("answers an id that can't be a run as not found, without calling the API", async () => {
		const api = fakeApi();

		const result = await callTool(await client(), "get_workflow_run", {
			workflowRunId: "nope",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 404 });
		expect(textOf(result)).toContain("Use a run id from get_workflow_runs");
		expect(api.urls).toHaveLength(0);
	});

	it("reports a run older than the plan's retention without a date range to change", async () => {
		fakeApi(
			path(
				RUN_PATH,
				{
					message:
						"This activity is older than your plan's retention period. The earliest accessible date for your plan is 2026-11-25. Please upgrade your plan to access older activities.",
					statusCode: 402,
				},
				402,
			),
		);

		const result = await callTool(await client(), "get_workflow_run", {
			workflowRunId: RUN_ID,
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 402 });
		expect(textOf(result)).toContain("older than your plan's retention period");
		expect(textOf(result)).not.toContain("createdAfter");
	});
});

describe("get_trigger_requests", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("lists the trigger routes without bodies, with the trigger outcome", async () => {
		const api = fakeApi(
			path("/v1/activity/requests", {
				data: [
					requestRow(),
					requestRow({
						id: "req-2",
						responseBody: JSON.stringify({
							data: {
								acknowledged: true,
								error: ["Workflow is not active"],
								status: "trigger_not_active",
							},
						}),
					}),
					requestRow({
						id: "req-3",
						responseBody: JSON.stringify({
							message: ["to must be defined"],
							statusCode: 422,
						}),
						statusCode: 422,
					}),
				],
				total: 3,
			}),
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", {
				createdAfter: "2026-11-20T00:00:00Z",
			}),
		);

		const query = api.urls[0].searchParams;
		expect(query.get("method")).toBe("POST");
		expect(query.get("endpoint")).toBe("/v1/events/trigger");
		expect(query.has("source")).toBe(false);
		expect(query.has("urlPattern")).toBe(false);
		expect(query.get("createdGte")).toBe(String(Date.parse("2026-11-20T00:00:00Z")));
		expect(query.get("limit")).toBe("20");
		expect(result.dashboardPath).toBe(
			`/activity/requests?endpoint=%2Fv1%2Fevents%2Ftrigger&method=POST&createdGte=${Date.parse("2026-11-20T00:00:00Z")}`,
		);
		expect(result.requests).toEqual([
			{
				createdAt: "2026-11-20T10:00:00.000Z",
				dashboardPath: "/activity/requests?transactionId=txn-1&selectedLogId=req-1",
				id: "req-1",
				statusCode: 201,
				transactionId: "txn-1",
				triggerStatus: "processed",
				urlPattern: "/v1/events/trigger",
				workflow: "password-reset",
			},
			expect.objectContaining({
				error: "Workflow is not active",
				id: "req-2",
				triggerStatus: "trigger_not_active",
			}),
			expect.objectContaining({ error: "to must be defined", id: "req-3", statusCode: 422 }),
		]);
		expect(JSON.stringify(result)).not.toContain("s3cr3t");
		expect(result).toMatchObject({ scanLimitReached: false, scanned: 3, total: 3 });
	});

	it("lists one trigger route by its exact urlPattern, without the method and path defaults", async () => {
		const api = fakeApi(
			path("/v1/activity/requests", {
				data: [requestRow({ id: "bulk", urlPattern: "/v1/events/trigger/bulk" })],
				total: 1,
			}),
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", {
				urlPattern: "/v1/events/trigger/bulk",
			}),
		);

		const query = api.urls[0].searchParams;
		expect(query.get("urlPattern")).toBe("/v1/events/trigger/bulk");
		expect(query.has("method")).toBe(false);
		expect(query.has("endpoint")).toBe(false);
		expect(query.has("source")).toBe(false);
		expect(result.filters.urlPattern).toBe("/v1/events/trigger/bulk");
		expect(result.dashboardPath).toBe(
			"/activity/requests?urlPattern=%2Fv1%2Fevents%2Ftrigger%2Fbulk",
		);
		expect(result.requests.map((request: Json) => request.id)).toEqual(["bulk"]);
	});

	it("matches workflow and subscriber in single, object, array and bulk bodies", async () => {
		const body = (value: Json) => ({ requestBody: JSON.stringify(value) });
		fakeApi(
			path("/v1/activity/requests", {
				data: [
					requestRow({
						id: "string-to",
						...body({ name: "password-reset", to: "user_123" }),
					}),
					requestRow({
						id: "object-to",
						...body({ name: "password-reset", to: { subscriberId: "user_123" } }),
					}),
					requestRow({
						id: "array-to",
						...body({
							name: "password-reset",
							to: ["other", { subscriberId: "user_123" }],
						}),
					}),
					requestRow({
						id: "bulk",
						urlPattern: "/v1/events/trigger/bulk",
						...body({
							events: [
								{ name: "welcome", to: "user_123" },
								{ name: "password-reset", to: "user_123" },
							],
						}),
					}),
					requestRow({
						id: "other-subscriber",
						...body({ name: "password-reset", to: "user_999" }),
					}),
					requestRow({
						id: "other-workflow",
						...body({ name: "welcome", to: "user_123" }),
					}),
					requestRow({
						id: "broadcast",
						urlPattern: "/v1/events/trigger/broadcast",
						...body({ name: "password-reset" }),
					}),
					requestRow({
						id: "truncated",
						requestBody: `{"name":"password-reset","to":"user_123","payload":{"big":"${"x".repeat(20)}...`,
					}),
				],
				total: 8,
			}),
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", {
				subscriberId: "user_123",
				workflowId: "password-reset",
			}),
		);

		expect(result.requests.map((request: Json) => request.id)).toEqual([
			"string-to",
			"object-to",
			"array-to",
			"bulk",
		]);
		expect(result.requests[3].workflow).toBe("welcome, password-reset");
		// A truncated body could pair values from different events, so it is counted, not matched.
		expect(result.truncatedBodiesNotChecked).toBe(1);
		expect(result.note).toContain("1 request bodies were too large to store whole");
	});

	it("gets one request by id, with its traces and without its bodies", async () => {
		const api = fakeApi(
			path("/v1/activity/requests/req-1", {
				data: {
					request: requestRow(),
					traces: [
						{
							createdAt: "2026-11-20T10:00:00.100Z",
							entityId: "req-1",
							eventType: "request_invalid_recipients",
							externalSubscriberId: "user_123",
							message:
								"Subscriber has no email, see https://hooks.example.com/x?token=s3cr3t",
							rawData: '{"secret":"s3cr3t"}',
							status: "error",
							title: "Invalid recipients",
						},
					],
				},
			}),
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", {
				requestId: "req-1",
				statusCodes: [500],
			}),
		);

		expect(api.urls).toHaveLength(1);
		expect(result.request).toMatchObject({
			id: "req-1",
			statusCode: 201,
			workflow: "password-reset",
		});
		expect(result.traces).toEqual([
			{
				createdAt: "2026-11-20T10:00:00.100Z",
				eventType: "request_invalid_recipients",
				message: "Subscriber has no email, see https://hooks.example.com/x?[redacted]",
				status: "error",
				subscriberId: "user_123",
				title: "Invalid recipients",
			},
		]);
		expect(JSON.stringify(result)).not.toContain("s3cr3t");
	});

	it("leaves out the trigger context a failed context lookup appends to its error", async () => {
		const contextError =
			'Failed to resolve context: not found | Context: {"tenant":{"id":"acme","data":{"email":"jane@acme.test"}}}';
		fakeApi(
			path("/v1/activity/requests/req-1", {
				data: {
					request: requestRow({
						responseBody: JSON.stringify({ message: contextError, statusCode: 400 }),
						statusCode: 400,
					}),
					traces: [
						{
							createdAt: "2026-11-20T10:00:00.100Z",
							entityId: "req-1",
							eventType: "workflow_execution_failed",
							message: contextError,
							status: "error",
							title: "Workflow execution failed",
						},
					],
				},
			}),
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", { requestId: "req-1" }),
		);

		expect(result.request.error).toBe("Failed to resolve context: not found");
		expect(result.traces[0].message).toBe("Failed to resolve context: not found");
		expect(JSON.stringify(result)).not.toContain("jane@acme.test");
	});

	it("scans at most 500 requests and reports when the cap was hit", async () => {
		const api = fakeApi((url) =>
			url.pathname === "/v1/activity/requests"
				? {
						body: {
							data: Array.from({ length: 100 }, (_, index) =>
								requestRow({ id: `req-${url.searchParams.get("page")}-${index}` }),
							),
							total: 2000,
						},
					}
				: undefined,
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", {
				workflowId: "never-triggered",
			}),
		);

		expect(api.urls.map((url) => url.searchParams.get("page"))).toEqual([
			"0",
			"1",
			"2",
			"3",
			"4",
		]);
		expect(api.urls.every((url) => url.searchParams.get("limit") === "100")).toBe(true);
		expect(result).toMatchObject({
			requests: [],
			scanLimitReached: true,
			scanned: 500,
			total: 2000,
		});
		expect(result.note).toContain("Narrow createdAfter");
	});

	it("returns a failed page as an error, not an empty list", async () => {
		fakeApi(path("/v1/activity/requests", { message: "Forbidden" }, 403));

		const result = await callTool(await client(), "get_trigger_requests", {});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 403 });
	});

	it("searches from the start of the retention window when createdAfter is before it, and says so", async () => {
		const api = fakeApi(
			(url) =>
				url.pathname === "/v1/activity/requests" && url.searchParams.has("createdGte")
					? { body: { message: RANGE_EXCEEDS_RETENTION, statusCode: 402 }, status: 402 }
					: undefined,
			path("/v1/activity/requests", { data: [requestRow()], total: 1 }),
		);

		const result = output(
			await callTool(await client(), "get_trigger_requests", {
				createdAfter: "2025-01-01",
				statusCodes: [201],
			}),
		);

		expect(result.requests).toHaveLength(1);
		expect(result.filters.createdAfter).toBeUndefined();
		expect(result.dashboardPath).not.toContain("createdGte");
		expect(result.note).toBe(
			`createdAfter 2025-01-01 is before your plan's activity retention window, so this searched from the start of the window instead. ${RANGE_EXCEEDS_RETENTION}`,
		);
		expect(api.urls).toHaveLength(2);
		expect(api.urls[0].searchParams.get("createdGte")).toBe(String(Date.parse("2025-01-01")));
		expect(api.urls[1].searchParams.has("createdGte")).toBe(false);
		expect(api.urls[1].searchParams.get("page")).toBe("0");
		expect(api.urls[1].searchParams.getAll("statusCodes")).toEqual(["201"]);
		expect(api.urls[1].searchParams.get("endpoint")).toBe("/v1/events/trigger");
	});

	it("explains a refused list even after searching from the start of the retention window", async () => {
		// The API never refuses a list without createdGte today; this pins one retry, never a loop, if it starts to.
		const api = fakeApi(
			path(
				"/v1/activity/requests",
				{ message: RANGE_EXCEEDS_RETENTION, statusCode: 402 },
				402,
			),
		);

		const result = await callTool(await client(), "get_trigger_requests", {
			createdAfter: "2025-01-01",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 402 });
		expect(textOf(result)).toContain("2026-10-23");
		expect(textOf(result)).toContain(
			"Omit the date filters to search the whole retention window.",
		);
		expect(api.urls).toHaveLength(2);
	});

	it("reports a request older than the plan's retention without a date range to change", async () => {
		fakeApi(
			path(
				"/v1/activity/requests/old-req",
				{
					message:
						"This activity is older than your plan's retention period. The earliest accessible date for your plan is 2026-11-25. Please upgrade your plan to access older activities.",
					statusCode: 402,
				},
				402,
			),
		);

		const result = await callTool(await client(), "get_trigger_requests", {
			requestId: "old-req",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent?.error).toMatchObject({ status: 402 });
		expect(textOf(result)).toContain("older than your plan's retention period");
		expect(textOf(result)).not.toContain("createdAfter");
	});
});

describe("activity tools for the Copilot", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("send the caller's Authorization and advertise no environmentId", async () => {
		const api = fakeApi(path("/v1/notifications", page([])));
		const copilot = await connectAllTools({
			getApiUrl: () => API_URL,
			getAuthorization: () => "Internal jwt",
			getToken: () => null,
		});

		const { tools } = await copilot.listTools();
		await callTool(copilot, "get_workflow_runs", {});

		const runsTool = tools.find((tool) => tool.name === "get_workflow_runs")!;
		expect(runsTool.inputSchema.properties).not.toHaveProperty("environmentId");
		expect(new Headers(api.fetchMock.mock.calls[0][1]?.headers).get("Authorization")).toBe(
			"Internal jwt",
		);
	});
});
