import { describe, expect, it } from "vitest";
import { HIDDEN_SECRET, redactStepSecrets, restoreStepSecrets } from "../src/tools/index";
import { scrub } from "../src/utils/activity-format";
import { redactUrl as redactBridgeUrl } from "../src/utils/agent-results";
import {
	redactHttpRequestControlValues,
	redactWorkflowSecrets,
} from "../src/utils/workflow-secrets";
import {
	httpControlValues,
	httpStep,
	SLACK_SECRET,
	TOKEN,
	workflowWithHttpStep,
} from "./fixtures/http-request-step";
import { workflowResponseFixture } from "./fixtures/workflow-response";

describe("redactHttpRequestControlValues", () => {
	const redacted = redactHttpRequestControlValues(httpControlValues());

	it("hides header values except safe headers and template-only values", () => {
		expect(redacted.headers).toEqual([
			{ key: "Content-Type", value: "application/json" },
			{ key: "Authorization", value: HIDDEN_SECRET },
			{ key: "X-Signature", value: "Bearer {{env.SIGNING_KEY}}" },
			{ key: "X-Api-Key", value: HIDDEN_SECRET },
		]);
	});

	it("keeps a JSON body's keys, numbers and template-only strings", () => {
		expect(JSON.parse(redacted.body as string)).toEqual({
			apiKey: HIDDEN_SECRET,
			count: 3,
			nested: { orderId: "{{payload.orderId}}", password: HIDDEN_SECRET },
		});
	});

	it("keeps the URL's host and path, without its user info, token segments and literal query values", () => {
		expect(redacted.url).toBe(
			`https://${HIDDEN_SECRET}@hooks.slack.com/services/T0001/B0001/${HIDDEN_SECRET}?channel=${HIDDEN_SECRET}&token={{env.SLACK_TOKEN}}#${HIDDEN_SECRET}`,
		);
	});

	it("keeps the other control values", () => {
		expect(redacted).toMatchObject({ method: "POST", timeout: 5000 });
	});

	it("never lets a secret through", () => {
		const text = JSON.stringify(redacted);

		expect(text).not.toContain(TOKEN);
		expect(text).not.toContain(SLACK_SECRET);
		expect(text).not.toContain("hunter2");
		expect(text).not.toContain("plain-key-123");
	});

	it("hides a body that isn't JSON unless it is only templates", () => {
		expect(redactHttpRequestControlValues({ body: `token=${TOKEN}` }).body).toBe(HIDDEN_SECRET);
		expect(redactHttpRequestControlValues({ body: "{{payload | json}}" }).body).toBe(
			"{{payload | json}}",
		);
	});

	it("shows a JSON body with nothing to hide as it is stored, formatting and long integers included", () => {
		const body =
			'{\n  "orderId": "{{payload.orderId}}",\n  "channelId": 1234567890123456789\n}';

		expect(redactHttpRequestControlValues({ body }).body).toBe(body);
	});

	it("hides key-value body values that aren't templates", () => {
		expect(
			redactHttpRequestControlValues({
				body: [
					{ key: "secret", value: TOKEN },
					{ key: "orderId", value: "{{payload.orderId}}" },
				],
			}).body,
		).toEqual([
			{ key: "secret", value: HIDDEN_SECRET },
			{ key: "orderId", value: "{{payload.orderId}}" },
		]);
	});

	it("keeps a template URL and a token inside a template whole", () => {
		expect(redactHttpRequestControlValues({ url: "{{payload.webhookUrl}}" }).url).toBe(
			"{{payload.webhookUrl}}",
		);
		expect(
			redactHttpRequestControlValues({
				url: "https://api.telegram.org/bot{{env.BOT_TOKEN}}/sendMessage?chat_id={{subscriber.data.chatId}}",
			}).url,
		).toBe(
			"https://api.telegram.org/bot{{env.BOT_TOKEN}}/sendMessage?chat_id={{subscriber.data.chatId}}",
		);
		expect(
			redactHttpRequestControlValues({
				url: "https://api.telegram.org/bot123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/sendMessage",
			}).url,
		).toBe(`https://api.telegram.org/${HIDDEN_SECRET}/sendMessage`);
	});
});

describe("redactHttpRequestControlValues: values that look safe and aren't", () => {
	const urlOf = (url: string) => redactHttpRequestControlValues({ url }).url;

	it("hides a quoted literal inside a Liquid tag", () => {
		const { headers } = redactHttpRequestControlValues({
			headers: [
				{ key: "Authorization", value: "Bearer {{ env.X | default: 'sk_live_abc123' }}" },
				{ key: "X-Token", value: "{% assign t = 'sk_live_abc' %}{{ t }}" },
			],
		});

		expect(JSON.stringify(headers)).not.toContain("sk_live");
	});

	it("hides a long mixed-case path segment without digits, a base64url one included", () => {
		expect(urlOf("https://hooks.example.com/services/AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf")).toBe(
			`https://hooks.example.com/services/${HIDDEN_SECRET}`,
		);
		expect(urlOf("https://hooks.example.com/hook/AbCdEfGh-IjKlMnOp_QrSt")).toBe(
			`https://hooks.example.com/hook/${HIDDEN_SECRET}`,
		);
	});

	it("hides the user info of a protocol-relative URL and path parameter values", () => {
		expect(urlOf("//ops:hunter2@example.com/a")).toBe(`//${HIDDEN_SECRET}@example.com/a`);
		expect(urlOf("https://example.com/a;token=abc123;v=1")).toBe(
			`https://example.com/a;token=${HIDDEN_SECRET};v=${HIDDEN_SECRET}`,
		);
	});

	it("hides the user info of a URL in a spelling the worker's URL parser still sends", () => {
		// No `//` and a host right after the scheme: the user info sits where the pattern doesn't look.
		for (const url of [
			"https:///admin:hunter@internal.example.com/hook",
			"https:/admin:hunter@internal.example.com/hook",
			"ht\ttps:///admin:hunter@internal.example.com/hook",
		]) {
			expect(urlOf(url), url).toBe(HIDDEN_SECRET);
		}
		expect(urlOf("{{payload.scheme}}://admin:hunter@internal.example.com/hook")).toBe(
			HIDDEN_SECRET,
		);
		// That parser drops the blanks and control characters around a URL; other blanks keep it from sending at all.
		for (const code of [0x20, 0x01, 0xa0, 0xfeff]) {
			const blank = String.fromCharCode(code);

			expect(urlOf(`${blank}https://admin:hunter@internal.example.com/hook`)).toBe(
				`https://${HIDDEN_SECRET}@internal.example.com/hook`,
			);
		}
	});

	it("hides a URL whole when a Liquid expression with quoted text or left open holds its host", () => {
		for (const url of [
			"{{ payload.url | default: 'https://admin:hunter@api.example.com/hook' }}",
			"https://{{ 'admin:hunter' }}@api.example.com/hook",
			"https://{{ payload.region | default: 'eu' }}.api.example.com/hook",
			"https://{{payload.host/hook",
		]) {
			expect(urlOf(url), url).toBe(HIDDEN_SECRET);
		}
		// Past the host, quoted text is read like the rest of the URL.
		expect(
			urlOf("https://api.example.com/{{ payload.id | default: 'none' }}?key={{ 'sk' }}"),
		).toBe(`https://api.example.com/{{ payload.id | default: 'none' }}?key=${HIDDEN_SECRET}`);
	});

	it("shows a URL with nothing to hide as it is stored, the blanks around it included", () => {
		const url = " https://api.example.com/{{payload.region}}/hooks\n";

		expect(urlOf(url)).toBe(url);
	});

	it("shows user info made only of templates, and hides a token in a bare query value past a slash", () => {
		const templated = "https://{{env.USER}}:{{env.PASSWORD}}@api.example.com/v1/items";

		expect(urlOf(templated)).toBe(templated);
		expect(urlOf("https://api.example.com/hook?sk_live_abc123/x")).toBe(
			`https://api.example.com/hook?${HIDDEN_SECRET}`,
		);
	});

	// These two compare with `===`: a failed `toBe` would print both 100,000-character strings.
	it("reads a long run of unclosed {{ once, not once for each", () => {
		const url = `https://api.example.com/${"{{".repeat(100_000)}`;

		expect(urlOf(url) === url).toBe(true);
		expect(
			restoreStepSecrets(
				{
					controlValues: { headers: [{ key: "X-Key", value: HIDDEN_SECRET }], url },
					type: "http_request",
				},
				{
					controlValues: { headers: [{ key: "X-Key", value: TOKEN }], url },
					type: "http_request",
				},
			).ok,
		).toBe(true);
	}, 2000);

	it("reads a long URL once when a line separator ends its fragment", () => {
		const run = "a".repeat(100_000);

		const shown = urlOf(`${run}#b${String.fromCharCode(0x2028)}`);

		expect(shown === `${run}#${HIDDEN_SECRET}`).toBe(true);
	}, 2000);

	it("hides a short id that mixes letters and digits, such as a catch hook's", () => {
		expect(urlOf("https://hooks.zapier.com/hooks/catch/123456/abc1d2e/")).toBe(
			`https://hooks.zapier.com/hooks/catch/123456/${HIDDEN_SECRET}/`,
		);
	});

	it("hides a percent-encoded token", () => {
		expect(urlOf("https://hooks.example.com/hooks/%41%42%43%31%32%33/send")).toBe(
			`https://hooks.example.com/hooks/${HIDDEN_SECRET}/send`,
		);
	});

	it("shows a redacted value the same when it is redacted again", () => {
		const once = redactHttpRequestControlValues(httpControlValues());

		expect(redactHttpRequestControlValues(once)).toEqual(once);
	});
});

describe("a URL hides the same path segments wherever it is read", () => {
	it.each([
		["a short id that mixes letters and digits", "abc1d2e"],
		["a percent-encoded token", "%41%42%43%31%32%33"],
		["a long mixed-case token with a symbol in it", "AbCdEfGhIjKlMnOp:QrSt"],
	])("%s, in a step, in Activity's error text and in an agent's bridge URL", (_, segment) => {
		const url = `https://hooks.example.com/hooks/${segment}/send`;

		expect(redactHttpRequestControlValues({ url }).url).toBe(
			`https://hooks.example.com/hooks/${HIDDEN_SECRET}/send`,
		);
		expect(scrub(`The endpoint at "${url}" returned a non-object response`)).toContain(
			"/hooks/[redacted]/send",
		);
		expect(redactBridgeUrl(url)).toBe("https://hooks.example.com/hooks/[redacted]/send");
	});
});

describe("redactWorkflowSecrets", () => {
	it("hides HTTP request step secrets in the control values and the controls metadata", () => {
		const text = JSON.stringify(redactWorkflowSecrets({ data: workflowWithHttpStep() }));

		expect(text).not.toContain(TOKEN);
		expect(text).not.toContain(SLACK_SECRET);
		expect(text).toContain(HIDDEN_SECRET);
	});

	it("hides the text of a header, body or URL issue, which can quote the broken value", () => {
		const step = {
			...httpStep(),
			issues: {
				controls: {
					"headers.1.value": [
						{
							issueType: "ILLEGAL_VARIABLE_IN_CONTROL_VALUE",
							message: `Content compilation error: output "{{ '${TOKEN}' | appen..." not closed`,
							variableName: "{{}}",
						},
					],
					timeout: [
						{
							issueType: "INVALID",
							message: "Timeout must be at least 100",
							variableName: "timeout",
						},
					],
				},
			},
		};

		const redacted = redactStepSecrets(step);

		expect(JSON.stringify(redacted)).not.toContain(TOKEN);
		expect(redacted.issues.controls["headers.1.value"][0]).toMatchObject({
			issueType: "ILLEGAL_VARIABLE_IN_CONTROL_VALUE",
			variableName: "headers.1.value",
		});
		expect(redacted.issues.controls.timeout).toEqual(step.issues.controls.timeout);
	});

	it("keeps the text of a schema issue, which names the control and never quotes its value", () => {
		const issues = {
			controls: {
				"headers.0": [
					{
						issueType: "UNSUPPORTED_PROPERTY",
						message: '"name" is not a supported property',
						variableName: "headers.0",
					},
				],
				"headers.0.key": [
					{
						issueType: "MISSING_VALUE",
						message: "Key is required",
						variableName: "headers.0.key",
					},
				],
				url: [
					{
						issueType: "INVALID_URL",
						message:
							"Invalid URL. Must be a valid absolute URL (https://...) or {{variable}}",
						variableName: "url",
					},
				],
			},
		};

		expect(redactStepSecrets({ ...httpStep(), issues }).issues).toEqual(issues);
	});

	it("hides one step's secrets, in its control values and controls metadata", () => {
		const text = JSON.stringify(redactStepSecrets(httpStep()));

		expect(text).not.toContain(TOKEN);
		expect(redactStepSecrets(workflowResponseFixture().steps[0])).toEqual(
			workflowResponseFixture().steps[0],
		);
	});

	it("leaves other step types as they are", () => {
		const workflow = workflowResponseFixture();

		expect(redactWorkflowSecrets(workflow)).toEqual(workflow);
	});
});
