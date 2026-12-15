import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ApiResponse } from "../types";
import {
	asRecord,
	hasTransactionId,
	listRows,
	matchTriggerRequest,
	type RunStatus,
	runStatus,
	TRIGGER_ROUTES_FILTER,
	TRIGGER_URL_PATTERNS,
	toRunDetail,
	toRunSummary,
	toTriggerRequestDetail,
	toTriggerRequestSummary,
	triggerRequestsDashboardPath,
	workflowRunsDashboardPath,
} from "../utils/activity-format";
import { NovuApiUtils } from "../utils/api";
import type { ToolAccessors } from "../utils/tool-accessors";
import {
	type ApiCallResult,
	apiMessage,
	type FailedApiCall,
	type ToolContext,
	ToolFactory,
} from "../utils/tool-factory";
import { resolveWorkflow } from "../utils/workflow-lookup";
import { ACTIVITY_TOOL_NAMES } from "./tool-names";

const [GET_WORKFLOW_RUNS, GET_WORKFLOW_RUN, GET_TRIGGER_REQUESTS] = ACTIVITY_TOOL_NAMES;

const READ_ONLY = { destructiveHint: false, openWorldHint: false, readOnlyHint: true } as const;

const DEFAULT_RUNS_LIMIT = 10;
// Statuses and contexts are filtered here, not by the API, so runs are read in pages of 50, at most 500 per call.
const RUNS_SCAN_PAGE_SIZE = 50;
const RUNS_SCAN_CAP = 500;
const OBJECT_ID = /^[a-f0-9]{24}$/i;
// `<page size>.<page>.<runs of that page already returned>.<search's createdBefore, epoch ms>`
const RUNS_CURSOR = /^(\d{1,3})\.(\d{1,6})\.(\d{1,3})\.(\d{1,15})$/;
const DEFAULT_REQUESTS_LIMIT = 20;
const RUN_REQUESTS_LIMIT = 5;
// The API matches transactionId as a substring, so fetch more and keep the exact matches.
const RUN_REQUESTS_SCAN = 50;
const REQUESTS_PAGE_SIZE = 100;
const REQUESTS_SCAN_CAP = 500;

const isoDate = (description: string) =>
	z
		.string()
		.refine((value) => !Number.isNaN(Date.parse(value)), {
			error: 'Expected an ISO 8601 date such as "2026-11-01" or "2026-11-01T09:30:00Z"',
		})
		.optional()
		.describe(description);

const getWorkflowRunsSchema = z.object({
	channels: z
		.array(z.enum(["in_app", "email", "sms", "chat", "push", "tool"]))
		.optional()
		.describe("Only runs with a step on one of these channels"),
	contextKeys: z
		.array(z.string())
		.optional()
		.describe(
			'Only runs with all of these contexts, as type:id (e.g. tenant:acme); [""] for runs without a context. Scans at most 500 runs per call',
		),
	createdAfter: isoDate("Only runs created at or after this ISO 8601 date"),
	createdBefore: isoDate("Only runs created at or before this ISO 8601 date"),
	cursor: z.string().optional().describe("next from the previous call, for the next page"),
	limit: z.number().int().min(1).max(50).optional().describe("Runs to return (default 10)"),
	severity: z
		.array(z.enum(["high", "medium", "low", "none"]))
		.optional()
		.describe("Only runs of workflows with one of these severities"),
	statuses: z
		.array(z.enum(["processing", "completed", "error"]))
		.optional()
		.describe(
			"Only runs with one of these statuses: processing while a step is pending, queued, running or delayed; error once every step ended and one failed; otherwise completed. Scans at most 500 runs per call",
		),
	subscriberId: z.string().optional().describe("Only runs for this subscriberId"),
	subscriptionId: z
		.string()
		.optional()
		.describe("Only runs delivered through this topic subscription identifier"),
	topicKey: z.string().optional().describe("Only runs triggered to this topic key"),
	transactionId: z.string().optional().describe("Only runs of this trigger transactionId"),
	workflowId: z
		.string()
		.optional()
		.describe("Workflow trigger identifier (e.g. password-reset) or database _id"),
});

const getWorkflowRunSchema = z.object({
	workflowRunId: z.string().describe("Run id from get_workflow_runs"),
});

const getTriggerRequestsSchema = z.object({
	createdAfter: isoDate("Only requests made at or after this ISO 8601 date"),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.optional()
		.describe("Matching requests to return (default 20)"),
	requestId: z
		.string()
		.optional()
		.describe("One request by id (req_…), with its traces; the other filters are ignored"),
	statusCodes: z
		.array(z.number().int().min(100).max(599))
		.optional()
		.describe("Only these HTTP response codes, e.g. [400, 422]"),
	subscriberId: z
		.string()
		.optional()
		.describe("Matched against the body's to; broadcasts have no to and never match"),
	transactionId: z.string().optional().describe("Requests whose transactionId contains this"),
	urlPattern: z
		.enum(TRIGGER_URL_PATTERNS)
		.optional()
		.describe("One trigger route; all three when omitted"),
	workflowId: z
		.string()
		.optional()
		.describe("Workflow trigger identifier, matched against the body's name"),
});

/** Any non-2xx is an error result. */
function activityError(operation: string, result: FailedApiCall, message?: string): ApiResponse {
	return ToolFactory.errorResult({
		message:
			message ??
			`Error: Failed to ${operation}. Status: ${result.status}, Message: ${apiMessage(result)}`,
		retryAfter: result.retryAfter,
		status: result.status,
	});
}

/**
 * A 402 on a list says how to stay inside the plan's retention window. A createdAfter before the window is already
 * searched from its start, so a 402 here means nothing in the range is kept.
 */
function activityListError(operation: string, result: FailedApiCall): ApiResponse {
	if (result.status !== 402) return activityError(operation, result);

	return activityError(
		operation,
		result,
		`Error: The requested date range is outside your plan's activity retention period. ${apiMessage(result)} Omit the date filters to search the whole retention window.`,
	);
}

/**
 * Lists from `createdAfter`, or, when that is before the plan's retention window, again from the window's start (the
 * API's default) with a note saying so. `createdAfter` in the answer is the start it searched from.
 */
async function listInsideRetention(
	createdAfter: string | undefined,
	list: (createdAfter: string | undefined) => Promise<ApiCallResult>,
): Promise<{ createdAfter?: string; note?: string; result: ApiCallResult }> {
	const result = await list(createdAfter);
	if (!createdAfter || result.ok || result.status !== 402) return { createdAfter, result };

	const fromWindowStart = await list(undefined);
	// The API refuses a window start after createdBefore as a reversed range: nothing in the range is kept, so the 402 stands.
	if (!fromWindowStart.ok && fromWindowStart.status === 400) return { createdAfter, result };

	return {
		note: `createdAfter ${createdAfter} is before your plan's activity retention window, so this searched from the start of the window instead. ${apiMessage(result)}`,
		result: fromWindowStart,
	};
}

/**
 * Where a search of runs stands. `before` pins the search's end, so runs created after the first page don't shift
 * later pages.
 */
type RunsPosition = { before: number; page: number; pageSize: number; skip: number };

function encodeRunsCursor({ before, page, pageSize, skip }: RunsPosition): string {
	return `${pageSize}.${page}.${skip}.${before}`;
}

/** The position a `next` cursor points at, or undefined for anything else (such as a cursor of an older version). */
function decodeRunsCursor(cursor: string): RunsPosition | undefined {
	const match = RUNS_CURSOR.exec(cursor);
	if (!match) return undefined;
	const [pageSize, page, skip, before] = match.slice(1).map(Number);
	if (pageSize < 1 || pageSize > RUNS_SCAN_PAGE_SIZE || skip >= pageSize) return undefined;

	return { before, page, pageSize, skip };
}

/** Whether a notification has every one of these contexts, as `get_workflow_runs` has always matched them. */
function hasAllContexts(notification: Record<string, unknown>, contextKeys: string[]): boolean {
	const own = Array.isArray(notification.contextKeys) ? notification.contextKeys : [];

	return contextKeys.every((key) => own.includes(key));
}

function json(value: unknown): ApiResponse {
	return { content: [{ text: JSON.stringify(value), type: "text" }] };
}

function emptyRunsNote(input: z.infer<typeof getWorkflowRunsSchema>): string {
	const window =
		input.createdAfter || input.createdBefore
			? `between ${input.createdAfter ?? "the start of your plan's retention window"} and ${input.createdBefore ?? "now"}`
			: "within your plan's activity retention window";

	return `No workflow runs matched these filters ${window}. If the trigger may have been rejected, check ${GET_TRIGGER_REQUESTS}.`;
}

async function triggerRequestsForRun(context: ToolContext, transactionId: string | undefined) {
	if (!transactionId) return {};

	const query = NovuApiUtils.buildQueryParams({ limit: RUN_REQUESTS_SCAN, transactionId });
	try {
		const result = await ToolFactory.callApi(context, {
			endpoint: `/v1/activity/requests?${query}`,
			method: "GET",
			unwrapData: false,
		});
		if (!result.ok) {
			return {
				triggerRequestsError: `Could not look up the trigger request (status ${result.status}): ${apiMessage(result)}`,
			};
		}

		return {
			triggerRequests: listRows(result.data)
				.filter((row) => hasTransactionId(row, transactionId))
				.slice(0, RUN_REQUESTS_LIMIT)
				.map((row) => {
					const { createdAt, dashboardPath, id, statusCode, urlPattern } =
						toTriggerRequestSummary(row);

					return { createdAt, dashboardPath, id, statusCode, urlPattern };
				}),
		};
	} catch (error) {
		return {
			triggerRequestsError: `Could not look up the trigger request: ${error instanceof Error ? error.message : "Unknown error"}`,
		};
	}
}

async function getTriggerRequest(context: ToolContext, requestId: string): Promise<ApiResponse> {
	const result = await ToolFactory.callApi(context, {
		endpoint: `/v1/activity/requests/${encodeURIComponent(requestId)}`,
		method: "GET",
	});
	if (!result.ok) return activityError(`get request ${requestId}`, result);

	return json(toTriggerRequestDetail(result.data));
}

export function registerActivityTools(server: McpServer, accessors: ToolAccessors) {
	ToolFactory.createTool(server, accessors, {
		annotations: READ_ONLY,
		description: `List workflow runs (one per subscriber per trigger), newest first, with each step's status. Use it to find why a subscriber did or did not get a notification, then call ${GET_WORKFLOW_RUN} for errors. Searches the plan's activity retention window unless createdAfter or createdBefore narrow it.`,
		handler: async (input, context) => {
			const workflow = input.workflowId
				? await resolveWorkflow(context, input.workflowId)
				: undefined;
			if (workflow && "error" in workflow) return workflow.error;

			const limit = input.limit ?? DEFAULT_RUNS_LIMIT;
			const statuses = input.statuses?.length
				? new Set<RunStatus>(input.statuses)
				: undefined;
			const position =
				input.cursor === undefined ? undefined : decodeRunsCursor(input.cursor);
			if (input.cursor !== undefined && !position) {
				return ToolFactory.errorResult({
					message: `Error: cursor "${input.cursor}" is not a next value from ${GET_WORKFLOW_RUNS}, or it is from an older version of this tool. Call ${GET_WORKFLOW_RUNS} again without cursor to start from the newest run.`,
					status: 400,
				});
			}
			/*
			 * `/v1/notifications` matches contexts exactly, so runs with all of these contexts and more are filtered here.
			 * `[""]` (runs without a context) is an exact match, so the API filters that.
			 */
			const contextKeys = input.contextKeys?.filter((key) => key !== "");
			const withContexts = contextKeys?.length ? contextKeys : undefined;
			const isFilteredHere = Boolean(statuses || withContexts);
			// A cursor keeps its page size and end, so its page index still points at the same runs.
			const pageSize = position?.pageSize ?? (isFilteredHere ? RUNS_SCAN_PAGE_SIZE : limit);
			const before = position
				? new Date(position.before).toISOString()
				: (input.createdBefore ?? new Date().toISOString());
			const beforeMs = Date.parse(before);

			const listPage = (page: number, after: string | undefined) => {
				const query = NovuApiUtils.buildQueryParams({
					after,
					before,
					channels: input.channels,
					contextKeys: withContexts ? undefined : input.contextKeys,
					limit: pageSize,
					page,
					severity: input.severity,
					subscriberIds: input.subscriberId,
					subscriptionId: input.subscriptionId,
					templates: workflow?.id,
					topicKey: input.topicKey,
					transactionId: input.transactionId,
				});

				return ToolFactory.callApi(context, {
					endpoint: `/v1/notifications?${query}`,
					method: "GET",
					unwrapData: false,
				});
			};

			let page = position?.page ?? 0;
			let skip = position?.skip ?? 0;
			let createdAfter = input.createdAfter;
			let retentionNote: string | undefined;
			let next: string | null = null;
			let scanned = 0;
			const matches: Record<string, unknown>[] = [];

			for (;;) {
				// Once a page falls back to the window's start, later pages search from there too.
				const listed = await listInsideRetention(createdAfter, (after) =>
					listPage(page, after),
				);
				createdAfter = listed.createdAfter;
				retentionNote ??= listed.note;
				const { result } = listed;
				if (!result.ok) return activityListError("list workflow runs", result);

				const rows = listRows(result.data);
				let index = skip;
				for (; index < rows.length && matches.length < limit; index++) {
					scanned++;
					const row = rows[index];
					if (statuses && !statuses.has(runStatus(row))) continue;
					if (withContexts && !hasAllContexts(row, withContexts)) continue;
					matches.push(row);
				}
				if (index < rows.length) {
					next = encodeRunsCursor({ before: beforeMs, page, pageSize, skip: index });
					break;
				}
				if (rows.length === 0 || asRecord(result.data)?.hasMore !== true) break;

				page++;
				skip = 0;
				if (matches.length >= limit || scanned >= RUNS_SCAN_CAP) {
					next = encodeRunsCursor({ before: beforeMs, page, pageSize, skip: 0 });
					break;
				}
			}

			const searched = { ...input, createdAfter };
			const runs = matches.map(toRunSummary);
			const scanNote =
				isFilteredHere && next && runs.length < limit
					? `Scanned ${scanned} runs and stopped at the cap of ${RUNS_SCAN_CAP}. Pass next as cursor to scan older runs.`
					: undefined;

			return json({
				dashboardPath: workflowRunsDashboardPath({ ...searched, workflowId: workflow?.id }),
				filters: {
					channels: input.channels,
					contextKeys: input.contextKeys,
					createdAfter: searched.createdAfter,
					createdBefore: input.createdBefore,
					severity: input.severity,
					statuses: input.statuses,
					subscriberId: input.subscriberId,
					subscriptionId: input.subscriptionId,
					topicKey: input.topicKey,
					transactionId: input.transactionId,
					workflowId: workflow?.id,
					workflowIdentifier: workflow?.identifier,
				},
				next,
				note:
					[
						retentionNote,
						runs.length === 0 && !next ? emptyRunsNote(searched) : undefined,
						scanNote,
					]
						.filter(Boolean)
						.join(" ") || undefined,
				runs,
			});
		},
		name: GET_WORKFLOW_RUNS,
		schema: getWorkflowRunsSchema,
		title: "Get workflow runs",
	});

	ToolFactory.createTool(server, accessors, {
		annotations: READ_ONLY,
		description: `Get one workflow run: each step's status and error message, and the execution details that explain the outcome (provider responses trimmed to status and error fields), plus the trigger request for its transactionId. Use a run id from ${GET_WORKFLOW_RUNS}.`,
		handler: async (input, context) => {
			// A run id is its notification's database id; anything else can't be a run.
			if (!OBJECT_ID.test(input.workflowRunId)) {
				return ToolFactory.errorResult({
					message: `Error: Workflow run ${input.workflowRunId} not found. Use a run id from ${GET_WORKFLOW_RUNS}.`,
					status: 404,
				});
			}

			const result = await ToolFactory.callApi(context, {
				endpoint: `/v1/notifications/${encodeURIComponent(input.workflowRunId)}`,
				method: "GET",
			});
			if (!result.ok) {
				return activityError(`get workflow run ${input.workflowRunId}`, result);
			}

			const run = asRecord(result.data) ?? {};
			const detail = toRunDetail(run);

			return json({
				...detail,
				...(await triggerRequestsForRun(context, detail.run.transactionId)),
			});
		},
		name: GET_WORKFLOW_RUN,
		schema: getWorkflowRunSchema,
		title: "Get workflow run",
	});

	ToolFactory.createTool(server, accessors, {
		annotations: READ_ONLY,
		description: `List trigger API requests (events/trigger, bulk and broadcast), newest first, with status code, workflow and error, without bodies. Use it when ${GET_WORKFLOW_RUNS} finds no run, to see whether the trigger arrived or was rejected. workflowId and subscriberId are matched in request bodies, scanning at most 500 requests.`,
		handler: async (input, context) => {
			if (input.requestId) return getTriggerRequest(context, input.requestId);

			const limit = input.limit ?? DEFAULT_REQUESTS_LIMIT;
			const matchBody = Boolean(input.workflowId || input.subscriberId);
			const pageSize = matchBody ? REQUESTS_PAGE_SIZE : limit;
			let createdAfter = input.createdAfter;
			let retentionNote: string | undefined;
			const matches: Record<string, unknown>[] = [];
			let scanned = 0;
			let unchecked = 0;
			let total: number | undefined;
			let exhausted = false;

			const listPage = (page: number, after: string | undefined) => {
				const query = NovuApiUtils.buildQueryParams({
					createdGte: after ? Date.parse(after) : undefined,
					limit: pageSize,
					page,
					statusCodes: input.statusCodes,
					transactionId: input.transactionId,
					...(input.urlPattern
						? { urlPattern: input.urlPattern }
						: TRIGGER_ROUTES_FILTER),
				});

				return ToolFactory.callApi(context, {
					endpoint: `/v1/activity/requests?${query}`,
					method: "GET",
					unwrapData: false,
				});
			};

			for (let page = 0; matches.length < limit && scanned < REQUESTS_SCAN_CAP; page++) {
				// Once a page falls back to the window's start, later pages search from there too.
				const listed = await listInsideRetention(createdAfter, (after) =>
					listPage(page, after),
				);
				createdAfter = listed.createdAfter;
				retentionNote ??= listed.note;
				const { result } = listed;
				if (!result.ok) return activityListError("list trigger requests", result);

				const rows = listRows(result.data);
				const reportedTotal = asRecord(result.data)?.total;
				if (typeof reportedTotal === "number") total = reportedTotal;
				scanned += rows.length;
				for (const row of rows) {
					if (matches.length >= limit) break;
					const isTriggerRoute = (TRIGGER_URL_PATTERNS as readonly unknown[]).includes(
						row.urlPattern,
					);
					if (!isTriggerRoute) continue;
					const match = matchTriggerRequest(row, input);
					if (match === "match") matches.push(row);
					if (match === "unchecked") unchecked++;
				}
				if (rows.length < pageSize) {
					exhausted = true;
					break;
				}
			}

			const scanLimitReached =
				!exhausted &&
				matches.length < limit &&
				scanned >= REQUESTS_SCAN_CAP &&
				(total === undefined || total > scanned);
			const requests = matches.map(toTriggerRequestSummary);
			const searched = { ...input, createdAfter };

			return json({
				dashboardPath: triggerRequestsDashboardPath(searched),
				filters: {
					createdAfter: searched.createdAfter,
					statusCodes: input.statusCodes,
					subscriberId: input.subscriberId,
					transactionId: input.transactionId,
					urlPattern: input.urlPattern ?? TRIGGER_URL_PATTERNS,
					workflowId: input.workflowId,
				},
				note:
					[
						retentionNote,
						requests.length > 0
							? undefined
							: scanLimitReached
								? `No trigger requests matched among the ${scanned} most recent scanned. Narrow createdAfter, statusCodes or transactionId to search further back.`
								: "No trigger requests matched these filters.",
						unchecked > 0
							? `${unchecked} request bodies were too large to store whole, so they could not be checked for this workflow or subscriber.`
							: undefined,
					]
						.filter(Boolean)
						.join(" ") || undefined,
				requests,
				scanLimitReached,
				scanned,
				total,
				truncatedBodiesNotChecked: unchecked > 0 ? unchecked : undefined,
			});
		},
		name: GET_TRIGGER_REQUESTS,
		schema: getTriggerRequestsSchema,
		title: "Get trigger requests",
	});
}
