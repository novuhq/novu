import { afterEach, describe, expect, it, vi } from "vitest";
import { HIDDEN_SECRET } from "../src/tools/index";
import {
	redactHttpRequestControlValues,
	redactWorkflowSecrets,
} from "../src/utils/workflow-secrets";
import { fakeWorkflowsApi, stubApi } from "./fake-api";
import {
	httpControlValues,
	httpStep,
	inKeyOrder,
	SLACK_SECRET,
	TOKEN,
	workflowWithHttpStep,
} from "./fixtures/http-request-step";
import { callTool, connectAllTools, textOf, tokenAccessors } from "./support";

describe("workflow tools keep HTTP request step secrets from the caller", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	async function client() {
		return connectAllTools(tokenAccessors("api-key"));
	}

	it("get_workflow hides them", async () => {
		fakeWorkflowsApi(workflowWithHttpStep());

		const text = textOf(
			await callTool(await client(), "get_workflow", { workflowId: "welcome" }),
		);

		expect(text).toContain("Successfully fetched workflow welcome:");
		expect(text).not.toContain(TOKEN);
		expect(text).not.toContain(SLACK_SECRET);
		expect(text).toContain(HIDDEN_SECRET);
	});

	/** `GET /v2/workflows`' list, whose HTTP request step has an issue that quotes its value. */
	const workflowList = () => ({
		totalCount: 1,
		workflows: [
			{
				name: "Welcome",
				slug: "welcome_wf_1",
				steps: [
					{
						issues: {
							controls: {
								"headers.0.value": [
									{
										issueType: "ILLEGAL_VARIABLE_IN_CONTROL_VALUE",
										message: `output "{{ '${TOKEN}' | ap..." not closed`,
									},
								],
							},
						},
						slug: "notify_st_1",
						type: "http_request",
					},
				],
				workflowId: "welcome",
			},
		],
	});

	it("get_workflows hides a listed HTTP request step's issue text", async () => {
		stubApi({ "/v2/workflows": workflowList() });

		const text = textOf(await callTool(await client(), "get_workflows", {}));

		expect(text).toContain("Successfully fetched workflows:");
		expect(text).not.toContain(TOKEN);
		expect(text).toContain("headers.0.value");
	});

	it("get_workflow hides that issue text too when its id names the list's route", async () => {
		// The URL parser reads "/v2/workflows/." as the list.
		stubApi({ "/v2/workflows/": workflowList() });

		const text = textOf(await callTool(await client(), "get_workflow", { workflowId: "." }));

		expect(text).toContain("headers.0.value");
		expect(text).not.toContain(TOKEN);
	});

	it("update_workflow saves the stored values for the placeholders get_workflow showed", async () => {
		const api = fakeWorkflowsApi(workflowWithHttpStep());
		const { _id, controlValues, name, type } = redactWorkflowSecrets(api.workflow).steps.at(-1);

		const result = await callTool(await client(), "update_workflow", {
			name: "Welcome",
			origin: "novu-cloud",
			steps: [{ _id, controlValues, name, type }],
			workflowId: "welcome",
		});

		expect(result.isError).toBeFalsy();
		expect(api.requests.map((r) => r.method)).toEqual(["GET", "PUT"]);
		const put = api.puts[0].body!;
		expect(put.steps[0].controlValues).toEqual(httpControlValues());
		expect(JSON.stringify(put)).not.toContain(HIDDEN_SECRET);
		// The saved workflow comes back hidden too, in the text and in structuredContent.
		expect(JSON.stringify(result)).not.toContain(TOKEN);
		expect(JSON.stringify(result)).toContain(HIDDEN_SECRET);
	});

	it("a write to another step hides the HTTP request step's secrets in the saved workflow it returns", async () => {
		fakeWorkflowsApi(workflowWithHttpStep());

		const result = await callTool(await client(), "add_workflow_step", {
			step: { controlValues: { body: "Shipped" }, name: "SMS", type: "sms" },
			workflowId: "welcome",
		});

		expect(result.isError).toBeFalsy();
		expect(JSON.stringify(result)).not.toContain(TOKEN);
		expect(JSON.stringify(result)).not.toContain(SLACK_SECRET);
	});

	it("update_workflow reads the stored workflow only when a placeholder was sent", async () => {
		const api = fakeWorkflowsApi();

		await callTool(await client(), "update_workflow", {
			name: "Welcome",
			origin: "novu-cloud",
			steps: [{ controlValues: { body: "Hi" }, name: "SMS", type: "sms" }],
			workflowId: "welcome",
		});

		expect(api.requests.map((r) => r.method)).toEqual(["PUT"]);
	});

	it("update_workflow doesn't read the stored workflow for bullets in another step type", async () => {
		const api = fakeWorkflowsApi();

		const result = await callTool(await client(), "update_workflow", {
			name: "Welcome",
			origin: "novu-cloud",
			steps: [{ controlValues: { body: "Card ending •••• 4242" }, name: "SMS", type: "sms" }],
			workflowId: "welcome",
		});

		expect(result.isError).toBeFalsy();
		expect(api.requests.map((r) => r.method)).toEqual(["PUT"]);
	});

	it("update_workflow_step_content saves the stored values for the placeholders", async () => {
		const api = fakeWorkflowsApi(workflowWithHttpStep());
		const shown = redactHttpRequestControlValues(httpControlValues());

		const result = await callTool(await client(), "update_workflow_step_content", {
			content: { controlValues: { ...shown, timeout: 8000 }, type: "http_request" },
			stepId: "notify-ops",
			workflowId: "welcome",
		});

		expect(result.isError).toBeFalsy();
		expect(api.puts[0].body!.steps.at(-1).controlValues).toEqual({
			...httpControlValues(),
			timeout: 8000,
		});
	});

	it("update_workflow_step_content saves a step the dashboard stored, in the dashboard's key order", async () => {
		const stored = inKeyOrder(["method", "url", "headers", "body"], {
			body: "{% if payload.items %}{{ payload.items | json }}{% endif %}",
			headers: [
				{ key: "Authorization", value: `Bearer ${TOKEN}` },
				{ key: "X-Idempotency", value: "{% if payload.id %}{{payload.id}}{% endif %}" },
			],
			method: "POST",
			url: "https://api.example.com/hooks",
		});
		const api = fakeWorkflowsApi(workflowWithHttpStep(httpStep(stored)));

		const result = await callTool(await client(), "update_workflow_step_content", {
			content: {
				controlValues: { ...redactHttpRequestControlValues(stored), timeout: 8000 },
				type: "http_request",
			},
			stepId: "notify-ops",
			workflowId: "welcome",
		});

		expect(result.isError).toBeFalsy();
		const saved = api.puts[0].body!.steps.at(-1).controlValues;
		expect(saved).toEqual({ ...stored, timeout: 8000 });
		expect(Object.keys(saved)).toEqual(["method", "url", "headers", "body", "timeout"]);
	});

	it("update_workflow_step_content keeps a stored body that is an object, as the API can store one", async () => {
		const stored = {
			body: { token: TOKEN },
			method: "POST",
			url: "https://api.example.com/hooks",
		};
		const api = fakeWorkflowsApi(workflowWithHttpStep(httpStep(stored)));

		const result = await callTool(await client(), "update_workflow_step_content", {
			content: {
				controlValues: { ...redactHttpRequestControlValues(stored), timeout: 8000 },
				type: "http_request",
			},
			stepId: "notify-ops",
			workflowId: "welcome",
		});

		expect(result.isError).toBeFalsy();
		expect(api.puts[0].body!.steps.at(-1).controlValues).toEqual({ ...stored, timeout: 8000 });
	});

	it("update_workflow_step_content refuses a placeholder with no stored value", async () => {
		const api = fakeWorkflowsApi(workflowWithHttpStep());
		const shown = redactHttpRequestControlValues(httpControlValues());

		const result = await callTool(await client(), "update_workflow_step_content", {
			content: {
				controlValues: { ...shown, headers: [{ key: "X-Other", value: HIDDEN_SECRET }] },
				type: "http_request",
			},
			stepId: "notify-ops",
			workflowId: "welcome",
		});

		expect(result.isError).toBe(true);
		expect(result.structuredContent).toMatchObject({ error: { status: 400 } });
		expect(api.puts).toHaveLength(0);
	});

	it.each([
		["add_workflow_step", {}],
		["insert_workflow_step", { afterStepId: "in-app-step" }],
	])("%s refuses a step that copies placeholders", async (tool, extra) => {
		const api = fakeWorkflowsApi(workflowWithHttpStep());
		const shown = redactHttpRequestControlValues(httpControlValues());

		const result = await callTool(await client(), tool, {
			...extra,
			step: { controlValues: shown, name: "Copy", type: "http_request" },
			workflowId: "welcome",
		});

		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain(HIDDEN_SECRET);
		expect(api.puts).toHaveLength(0);
	});

	it("create_workflow refuses a workflow that copies placeholders", async () => {
		const api = fakeWorkflowsApi();
		const shown = redactHttpRequestControlValues(httpControlValues());

		const result = await callTool(await client(), "create_workflow", {
			name: "Copy",
			steps: [{ controlValues: shown, name: "Notify", type: "http_request" }],
		});

		expect(result.isError).toBe(true);
		expect(api.requests).toHaveLength(0);
	});
});
