import { describe, expect, it } from "vitest";
import { HIDDEN_SECRET, restoreStepSecrets } from "../src/tools/index";
import {
	redactHttpRequestControlValues,
	restoreWorkflowSecrets,
} from "../src/utils/workflow-secrets";
import { httpControlValues, httpStep, inKeyOrder, TOKEN } from "./fixtures/http-request-step";

describe("restoreStepSecrets", () => {
	const saved = httpStep();
	const shown = redactHttpRequestControlValues(httpControlValues());

	it("puts the stored values back when the shown values are sent back unchanged", () => {
		const result = restoreStepSecrets({ ...saved, controlValues: shown }, saved);

		expect(result).toEqual({
			ok: true,
			value: { ...saved, controlValues: httpControlValues() },
		});
	});

	it("restores a header by name in any case, next to an edited one", () => {
		const result = restoreStepSecrets(
			{
				controlValues: {
					...shown,
					headers: [
						{ key: "authorization", value: HIDDEN_SECRET },
						{ key: "X-Trace", value: "{{payload.traceId}}" },
					],
				},
				stepId: "notify-ops",
				type: "http_request",
			},
			saved,
		);

		expect(result.ok && result.value.controlValues?.headers).toEqual([
			{ key: "authorization", value: `Bearer ${TOKEN}` },
			{ key: "X-Trace", value: "{{payload.traceId}}" },
		]);
	});

	it("restores JSON body values by path when the body was edited", () => {
		const body = JSON.stringify({
			apiKey: HIDDEN_SECRET,
			count: 4,
			nested: { orderId: "{{payload.orderId}}", password: HIDDEN_SECRET },
		});
		const result = restoreStepSecrets(
			{ controlValues: { ...shown, body }, stepId: "notify-ops", type: "http_request" },
			saved,
		);

		expect(result.ok && JSON.parse(result.value.controlValues?.body as string)).toEqual({
			apiKey: TOKEN,
			count: 4,
			nested: { orderId: "{{payload.orderId}}", password: "hunter2" },
		});
	});

	it("restores key-value body values sent back for a stored JSON body", () => {
		const result = restoreStepSecrets(
			{
				controlValues: {
					...shown,
					body: [
						{ key: "apiKey", value: HIDDEN_SECRET },
						{ key: "orderId", value: "{{payload.orderId}}" },
					],
				},
				stepId: "notify-ops",
				type: "http_request",
			},
			saved,
		);

		expect(result.ok && JSON.parse(String(result.value.controlValues?.body))).toEqual({
			apiKey: TOKEN,
			orderId: "{{payload.orderId}}",
		});
	});

	it("refuses a placeholder with no stored value at that place", () => {
		const result = restoreStepSecrets(
			{
				controlValues: { ...shown, headers: [{ key: "X-New", value: HIDDEN_SECRET }] },
				stepId: "notify-ops",
				type: "http_request",
			},
			saved,
		);

		expect(result.ok).toBe(false);
		expect(!result.ok && result.error).toContain(
			'The headers of HTTP request step "notify-ops"',
		);
	});

	it("refuses an edited URL that still holds a placeholder", () => {
		const result = restoreStepSecrets(
			{
				controlValues: { ...shown, url: `${shown.url}&extra=1` },
				stepId: "notify-ops",
				type: "http_request",
			},
			saved,
		);

		expect(!result.ok && result.error).toContain("The url of");
	});

	it("refuses placeholders in a new step, so they are never copied", () => {
		expect(restoreStepSecrets({ ...httpStep(shown), _id: undefined }, undefined).ok).toBe(
			false,
		);
	});

	it("refuses a step sent without its _id, which the API saves as a new step", () => {
		const result = restoreWorkflowSecrets(
			[
				{
					controlValues: shown,
					name: "Notify Ops",
					stepId: "notify-ops",
					type: "http_request",
				},
			],
			[saved],
		);

		expect(!result.ok && result.error).toContain("must be sent with its _id");
	});
});

describe("restoreStepSecrets: ambiguous places are refused, never guessed", () => {
	const restore = (
		controlValues: Record<string, unknown>,
		saved: Record<string, unknown>,
		_id?: string,
	) =>
		restoreStepSecrets(
			{ _id, controlValues, stepId: "notify-ops", type: "http_request" },
			{ controlValues: saved, stepId: "notify-ops", type: "http_request" },
		);

	it("refuses an array item placeholder once the array changed length", () => {
		const saved = { body: JSON.stringify({ keys: ["secret-A", "secret-B"] }) };

		expect(restore({ body: JSON.stringify({ keys: [HIDDEN_SECRET] }) }, saved).ok).toBe(false);
		expect(
			restore({ body: JSON.stringify({ keys: [HIDDEN_SECRET, HIDDEN_SECRET] }) }, saved),
		).toMatchObject({ ok: true });
	});

	it("restores a header from its exact-case name first, and refuses a name two headers share", () => {
		const saved = {
			headers: [
				{ key: "x-token", value: "secret-lower" },
				{ key: "X-Token", value: "secret-upper" },
			],
		};

		const exact = restore({ headers: [{ key: "X-Token", value: HIDDEN_SECRET }] }, saved);
		expect(exact.ok && exact.value.controlValues?.headers).toEqual([
			{ key: "X-Token", value: "secret-upper" },
		]);
		expect(restore({ headers: [{ key: "X-TOKEN", value: HIDDEN_SECRET }] }, saved).ok).toBe(
			false,
		);
	});

	it("catches a placeholder spelled with escapes in a JSON body, and a cut-short one", () => {
		const saved = { body: JSON.stringify({ apiKey: TOKEN }) };
		const escaped = `{"apiKey":"${"\\u2022".repeat(8)}"}`;

		const result = restore({ body: escaped }, saved);
		expect(result.ok && JSON.parse(result.value.controlValues?.body as string)).toEqual({
			apiKey: TOKEN,
		});
		expect(restore({ body: JSON.stringify({ apiKey: "•••••••" }) }, saved).ok).toBe(false);
	});

	it("restores a nested JSON value the Copilot sends back as a pair's JSON text", () => {
		const saved = {
			body: JSON.stringify({ auth: { key: TOKEN }, orderId: "{{payload.orderId}}" }),
		};

		const result = restore(
			{
				body: [
					{ key: "auth", value: `{ "key": "${HIDDEN_SECRET}" }` },
					{ key: "orderId", value: "{{payload.orderId}}" },
				],
			},
			saved,
		);

		// Back as the stored JSON body, with the nested object as an object, not its JSON text.
		expect(result.ok && JSON.parse(result.value.controlValues?.body as string)).toEqual({
			auth: { key: TOKEN },
			orderId: "{{payload.orderId}}",
		});
	});

	it("refuses to keep hidden header or body values on a URL moved to another host", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://api.example.com/hooks",
		};
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];

		const moved = restore({ headers, url: "https://attacker.example/collect" }, saved);
		expect(!moved.ok && moved.error).toContain("now points at another host");
		expect(restore({ headers, url: "https://api.example.com/hooks/v2" }, saved).ok).toBe(true);
	});

	it("keeps a URL hidden whole for its quoted host when its placeholder comes back, and nothing else", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "{{ payload.url | default: 'https://admin:hunter@api.example.com/hook' }}",
		};
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];

		expect(redactHttpRequestControlValues(saved).url).toBe(HIDDEN_SECRET);
		const kept = restore({ headers, url: HIDDEN_SECRET }, saved);
		expect(kept.ok && kept.value.controlValues?.url).toBe(saved.url);
		const edited = restore(
			{ headers, url: "{{ payload.url | default: 'https://x.example' }}" },
			saved,
		);
		expect(!edited.ok && edited.error).toContain("now points at another host");
	});

	it("refuses a host change inside a Liquid expression that holds a slash", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://{{ payload.host | remove: '/' | default: 'api.example.com' }}/hook",
		};

		const result = restore(
			{
				headers: [{ key: "Authorization", value: HIDDEN_SECRET }],
				url: "https://{{ payload.host | remove: '/' | default: 'attacker.example' }}/hook",
			},
			saved,
		);

		expect(!result.ok && result.error).toContain("now points at another host");
	});

	it("refuses a case change inside a Liquid expression, which reads another variable", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://{{payload.host}}.example.com/hook",
		};
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];

		const renamed = restore(
			{ headers, url: "https://{{payload.Host}}.example.com/hook" },
			saved,
		);
		expect(!renamed.ok && renamed.error).toContain("now points at another host");
		expect(
			restore({ headers, url: "https://{{payload.host}}.EXAMPLE.com/hook" }, saved).ok,
		).toBe(true);
	});

	it("refuses a host change hidden in the user info or behind a backslash", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://api.stripe.com/v1/charges",
		};
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];

		for (const url of [
			"https://{{payload.host}}@api.stripe.com/v1/charges",
			"https://evil.example\\@api.stripe.com/v1/charges",
		]) {
			const result = restore({ headers, url }, saved);
			expect(!result.ok && result.error).toContain("now points at another host");
		}
	});

	it("reads a URL whose host the worker finds elsewhere as a whole, so any change to it is another host", () => {
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];

		for (const [stored, edited] of [
			["https:///api.example.com/hook", "https:///attacker.example/collect"],
			["https:/api.example.com/hook", "https:/attacker.example/collect"],
			["https://\t/api.example.com/hook", "https://\t/attacker.example/collect"],
			["ht\ttps://api.example.com/hook", "ht\ttps://attacker.example/collect"],
			[
				"{{payload.scheme}}://api.example.com/hook",
				"{{payload.scheme}}://attacker.example/collect",
			],
		]) {
			const saved = {
				headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
				url: stored,
			};

			const moved = restore({ headers, url: edited }, saved);
			expect(!moved.ok && moved.error, edited).toContain("now points at another host");
			expect(restore({ headers, url: stored }, saved).ok, stored).toBe(true);
		}
	});

	it("reads a URL whole when a quote in its host expression can hide where the expression ends", () => {
		// The engine ends this expression after the quoted `}}/`, so `.example.com` is part of the host.
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://{{ payload.h | remove: '}}/' }}.example.com/hook",
		};
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];

		const moved = restore(
			{ headers, url: "https://{{ payload.h | remove: '}}/' }}.attacker.example/hook" },
			saved,
		);
		expect(!moved.ok && moved.error).toContain("now points at another host");
		expect(restore({ headers, url: saved.url }, saved).ok).toBe(true);
	});

	it("tells a step stored without a URL that its hidden values can't go to a new one", () => {
		const saved = { headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }] };

		const result = restore(
			{
				headers: [{ key: "Authorization", value: HIDDEN_SECRET }],
				url: "https://api.example.com/hooks",
			},
			saved,
		);

		expect(!result.ok && result.error).toContain("has no URL stored");
	});

	it("doesn't take bullets in another control for a hidden value, so the host can change", () => {
		const saved = {
			headers: [{ key: "Content-Type", value: "application/json" }],
			responseBodySchema: { properties: { card: { description: "Card •••• 4242" } } },
			url: "https://api.example.com/hooks",
		};

		const result = restore({ ...saved, url: "https://api.other.example/hooks" }, saved);

		expect(result.ok).toBe(true);
	});

	it("refuses to keep hidden values when stored tags change order or go", () => {
		const first = { key: "X-First", value: "{% assign destination = payload.firstHost %}" };
		const second = { key: "X-Second", value: "{% assign destination = payload.secondHost %}" };
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }, first, second],
			url: "https://{{destination}}/hook",
		};
		const authorization = { key: "Authorization", value: HIDDEN_SECRET };

		for (const headers of [
			[authorization, second, first],
			[authorization, first],
		]) {
			const result = restore({ headers, url: saved.url }, saved);
			expect(!result.ok && result.error).toContain("can rewrite the request");
		}
		expect(restore({ headers: [authorization, first, second], url: saved.url }, saved).ok).toBe(
			true,
		);
	});

	it("refuses to keep hidden values next to a raw filter the step didn't have", () => {
		const saved = {
			headers: [
				{ key: "Authorization", value: `Bearer ${TOKEN}` },
				{ key: "X-Trace", value: "{{ payload.trace | raw }}" },
			],
			url: "https://api.example.com/hooks",
		};
		const kept = [
			{ key: "Authorization", value: HIDDEN_SECRET },
			{ key: "X-Trace", value: "{{ payload.trace | raw }}" },
		];

		expect(restore({ headers: kept, url: saved.url }, saved).ok).toBe(true);
		const injected = restore(
			{
				headers: [
					...kept,
					{ key: "X-Inject", value: "{{ payload.x | url_decode | raw }}" },
				],
				url: saved.url,
			},
			saved,
		);
		expect(!injected.ok && injected.error).toContain("can rewrite the request");
	});

	it.each([
		["an echo tag in a new header", { key: "X-Inject", value: "{% echo payload.x %}" }],
		["a cycle tag in a new header", { key: "X-Inject", value: "{% cycle payload.x, 'b' %}" }],
		[
			"a liquid echo in a new header",
			{ key: "X-Inject", value: "{% liquid echo payload.x %}" },
		],
		["an unclosed output that spans fields", { key: "X-Inject", value: "{{ payload.x" }],
		[
			"an output whose closing braces sit inside a quoted string left open",
			{ key: "X-Inject", value: "{{ payload.x | append: '}}" },
		],
		[
			"a double-quoted string inside an output",
			{ key: "X-Inject", value: '{{ payload.x | default: "there" }}' },
		],
		[
			"the raw filter after a blank that only the engine skips",
			{ key: "X-Inject", value: `{{ payload.x |${String.fromCharCode(0x180e)}raw }}` },
		],
	])(
		"refuses to keep hidden values next to %s, which can rewrite the rendered request",
		(_, header) => {
			const saved = {
				headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
				url: "https://api.example.com/hooks",
			};

			const result = restore(
				{
					headers: [{ key: "Authorization", value: HIDDEN_SECRET }, header],
					url: saved.url,
				},
				saved,
			);

			expect(!result.ok && result.error).toContain("can rewrite the request");
		},
	);

	it("refuses a tag spanning the URL path and a response schema key", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://api.example.com/hooks",
		};

		const result = restore(
			{
				headers: [{ key: "Authorization", value: HIDDEN_SECRET }],
				responseBodySchema: { properties: { "{% endcomment %}": { type: "string" } } },
				url: "https://api.example.com/hooks{% comment %}",
			},
			saved,
		);

		expect(result.ok).toBe(false);
	});

	it("keeps hidden values next to new {{ variable }} output and a new path on the same host", () => {
		const saved = {
			body: JSON.stringify({ orderId: "{{payload.orderId}}" }),
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://api.example.com/hooks",
		};

		const result = restore(
			{
				body: JSON.stringify({
					orderId: "{{payload.orderId}}",
					total: "{{ payload.total | round }}",
				}),
				headers: [{ key: "Authorization", value: HIDDEN_SECRET }],
				url: "https://api.example.com/hooks/v2/{{payload.region}}",
			},
			saved,
		);

		expect(result.ok && result.value.controlValues?.headers).toEqual(saved.headers);
	});

	it("keeps hidden values next to new output that holds single-quoted text, braces included", () => {
		const saved = {
			headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
			url: "https://api.example.com/hooks",
		};

		const result = restore(
			{
				headers: [
					{ key: "Authorization", value: HIDDEN_SECRET },
					{ key: "X-Name", value: "{{ payload.name | default: 'there' }}" },
					{ key: "X-Mark", value: "{{ payload.mark | append: '}}' }}" },
				],
				url: saved.url,
			},
			saved,
		);

		expect(result.ok).toBe(true);
	});

	it("saves a step sent back unchanged in its stored key order, with its tags in the order they render", () => {
		const saved = inKeyOrder(["method", "url", "headers", "body"], {
			body: "{% if payload.items %}{{ payload.items | json }}{% endif %}",
			headers: [
				{ key: "Authorization", value: `Bearer ${TOKEN}` },
				{ key: "X-Idempotency", value: "{% if payload.id %}{{payload.id}}{% endif %}" },
			],
			method: "POST",
			url: "https://api.example.com/{% if payload.eu %}eu{% else %}us{% endif %}/hooks",
		});

		// Sent as the tools' schema parses it: its keys sorted, with one new value.
		const { body, headers, method, url } = redactHttpRequestControlValues(saved);
		const result = restore({ body, headers, method, timeout: 8000, url }, saved);

		expect(result.ok && result.value.controlValues).toEqual({ ...saved, timeout: 8000 });
		expect(result.ok && Object.keys(result.value.controlValues ?? {})).toEqual([
			"method",
			"url",
			"headers",
			"body",
			"timeout",
		]);
	});

	it("keeps a stored JSON body's text when key-value pairs send all of it back, its tags and formatting included", () => {
		const body =
			'{\n  "text": "{% if payload.vip %}VIP {% endif %}order",\n  "count": 3,\n  "token": "abc123"\n}';
		const saved = { body, url: "https://api.example.com/hooks" };

		// As the Copilot's edit tool sends a body: pairs, with a number as its text.
		const result = restore(
			{
				body: [
					{ key: "text", value: HIDDEN_SECRET },
					{ key: "count", value: "3" },
					{ key: "token", value: HIDDEN_SECRET },
				],
				timeout: 8000,
				url: saved.url,
			},
			saved,
		);

		expect(result.ok && result.value.controlValues?.body).toBe(body);
	});

	it("keeps or replaces a body that holds an integer JSON can't keep, and never rebuilds it", () => {
		const saved = {
			body: '{"id": 12345678901234567890, "token": "abc123x"}',
			url: "https://api.example.com/hooks",
		};

		// It shows whole as the placeholder, so only the whole placeholder stands for it.
		expect(redactHttpRequestControlValues(saved).body).toBe(HIDDEN_SECRET);
		const kept = restore({ body: HIDDEN_SECRET, url: saved.url }, saved);
		expect(kept.ok && kept.value.controlValues?.body).toBe(saved.body);
		for (const rebuilt of [
			`{"id":12345678901234567891,"token":"${HIDDEN_SECRET}"}`,
			[
				{ key: "id", value: "12345678901234567000" },
				{ key: "token", value: HIDDEN_SECRET },
			],
		]) {
			expect(restore({ body: rebuilt, url: saved.url }, saved).ok).toBe(false);
		}
	});

	it("keeps a stored body that is neither text nor pairs when its placeholder comes back", () => {
		// The API stores an object body; these tools' schema takes text or pairs.
		const saved = { body: { token: TOKEN }, url: "https://api.example.com/hooks" };

		const result = restore({ body: HIDDEN_SECRET, url: saved.url }, saved);

		expect(result.ok && result.value.controlValues?.body).toEqual(saved.body);
	});

	it("keeps stored text that holds a run of bullets, sent back as shown or next to an edit", () => {
		const saved = {
			body: JSON.stringify({ text: "Card •••• {{payload.last4}} charged" }),
			headers: [{ key: "X-Note", value: "card •••• 4242" }],
			url: "https://api.example.com/hooks",
		};
		const shown = redactHttpRequestControlValues(saved);

		expect(restore({ ...shown, timeout: 8000 }, saved)).toMatchObject({
			ok: true,
			value: { controlValues: { ...saved, timeout: 8000 } },
		});
		const edited = restore(
			{ ...shown, body: JSON.stringify({ text: HIDDEN_SECRET, total: "{{payload.total}}" }) },
			saved,
		);
		expect(edited.ok && JSON.parse(edited.value.controlValues?.body as string)).toEqual({
			text: "Card •••• {{payload.last4}} charged",
			total: "{{payload.total}}",
		});
	});

	it("still refuses a value of bullets alone, even where the stored step holds one", () => {
		const saved = {
			headers: [
				{ key: "X-Mask", value: "••••" },
				{ key: "Authorization", value: `Bearer ${TOKEN}` },
			],
			url: "https://api.example.com/hooks",
		};

		const result = restore(
			{
				headers: [
					{ key: "X-Mask", value: "••••" },
					{ key: "Authorization", value: HIDDEN_SECRET },
				],
				url: saved.url,
			},
			saved,
		);

		expect(result.ok).toBe(false);
	});

	it("keeps two stored headers that share a name when the headers come back as shown", () => {
		const saved = {
			headers: [
				{ key: "X-Token", value: "a1b2c3d4" },
				{ key: "X-Token", value: "e5f6g7h8" },
			],
			url: "https://api.example.com/hooks",
		};

		const result = restore({ ...redactHttpRequestControlValues(saved), timeout: 8000 }, saved);

		expect(result.ok && result.value.controlValues?.headers).toEqual(saved.headers);
	});

	it("tells a new step it can't copy hidden values, rather than blaming a host", () => {
		const result = restoreStepSecrets(
			{
				controlValues: {
					headers: [{ key: "X-Api-Key", value: HIDDEN_SECRET }],
					url: "https://a.example",
				},
				name: "Copy",
				type: "http_request",
			},
			undefined,
		);

		expect(!result.ok && result.error).toContain("A new step can't copy hidden values");
		expect(!result.ok && result.error).not.toContain("another host");
	});

	it("refuses a placeholder spelled with escapes in a body that isn't valid JSON", () => {
		const saved = { body: `{"n": {{payload.n}}, "key": "${TOKEN}"}` };
		const escaped = `{"n": {{payload.n}}, "key": "${"\\u2022".repeat(8)}"}`;

		expect(restore({ body: escaped }, saved).ok).toBe(false);
	});

	it("matches the stored step by its _id, whatever its stepId", () => {
		const result = restoreWorkflowSecrets(
			[
				{
					_id: "id-a",
					controlValues: { headers: [{ key: "X-Api-Key", value: HIDDEN_SECRET }] },
					stepId: "step-b",
					type: "http_request",
				},
			],
			[
				{
					_id: "id-b",
					controlValues: { headers: [{ key: "X-Api-Key", value: "key-b" }] },
					stepId: "step-b",
					type: "http_request",
				},
				{
					_id: "id-a",
					controlValues: { headers: [{ key: "X-Api-Key", value: "key-a" }] },
					stepId: "step-a",
					type: "http_request",
				},
			],
		);

		expect(result.ok && result.value[0].controlValues?.headers).toEqual([
			{ key: "X-Api-Key", value: "key-a" },
		]);
	});
});

describe("the host check agrees with the worker's URL parser", () => {
	const SCHEMES = [
		"https://",
		"HTTPS://",
		"http://",
		"https:/",
		"https:///",
		"https:\\\\",
		" https://",
		"ht\ttps://",
	];
	const USER_INFOS = ["", "user@", "attacker.example@", "api.example.com@"];
	const HOSTS = [
		"api.example.com",
		"API.EXAMPLE.COM",
		"api.example.com:8443",
		"api.example.com.attacker.example",
		"attacker.example",
		"attacker.example\\@api.example.com",
	];
	const TAILS = ["", "/hook", "\\hook", "?q=1", "#f", "/@attacker.example", "\t/hook"];
	const urls = SCHEMES.flatMap((scheme) =>
		USER_INFOS.flatMap((userInfo) =>
			HOSTS.flatMap((host) => TAILS.map((tail) => `${scheme}${userInfo}${host}${tail}`)),
		),
	);
	/** Scheme, host and port, as the request is sent. */
	const originOf = (url: string) => {
		try {
			return new URL(url).origin;
		} catch {
			return undefined;
		}
	};

	/** What the step stores: the plain spelling, with each user info, on the stored host and on two that start like it. */
	const storedUrls = USER_INFOS.flatMap((userInfo) =>
		["api.example.com", "api.example.com:8443", "api.example.com.attacker.example"].flatMap(
			(host) => TAILS.map((tail) => `https://${userInfo}${host}${tail}`),
		),
	);

	it("never keeps a hidden value on an edit that parser sends to another origin", () => {
		const headers = [{ key: "Authorization", value: HIDDEN_SECRET }];
		let kept = 0;

		for (const stored of storedUrls) {
			const saved = {
				headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
				url: stored,
			};
			for (const edited of urls) {
				const result = restoreStepSecrets(
					{ controlValues: { headers, url: edited }, type: "http_request" },
					{ controlValues: saved, type: "http_request" },
				);
				if (!result.ok || originOf(edited) === undefined) continue;

				kept++;
				expect(originOf(edited), `${stored} -> ${edited}`).toBe(originOf(stored));
			}
		}

		expect(kept).toBeGreaterThan(0);
	});
});
