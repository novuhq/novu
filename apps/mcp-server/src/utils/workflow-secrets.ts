/**
 * Hides the values of an HTTP request step that can hold a credential from the models that read a workflow: the
 * workflow tools' results, and the Copilot's view of the workflow (enterprise `workflow.prompt.ts`). An author can
 * write a token straight into a header, the body or the URL, and the API returns it as stored.
 *
 * What stays visible is an allow-list, so a value in an unknown shape is hidden:
 * - header names, the values of `SAFE_HEADER_NAMES`, and values made only of template expressions
 *   (`Bearer {{env.API_TOKEN}}`);
 * - a JSON body's keys, numbers, booleans and template-only strings;
 * - the URL's scheme, host and path, except token-shaped path segments, and template-only query values.
 *
 * Everything else reads `HIDDEN_SECRET`. A write that sends the placeholder back where it was shown keeps the stored
 * value (`restoreWorkflowSecrets`); a placeholder with no stored value there is refused, so it is never saved.
 */

import { asRecord, isSecretLikeSegment } from "./activity-format";

type JsonObject = Record<string, unknown>;

/** The placeholder for a hidden value: `SECRET_MASK` in `@novu/shared`, as the dashboard shows secret variables. */
export const HIDDEN_SECRET = "••••••••";

/**
 * The placeholder, or one a caller cut short. A write never saves one: only the exact placeholder, where a stored
 * value shows as it, is restored.
 */
const HIDDEN_PATTERN = /•{4,}/;

/** A bullet as a JSON escape (backslash, "u2022"): a body that isn't valid JSON can still spell the placeholder with it. */
const ESCAPED_BULLET = `${"\\u"}2022`;

/** Liquid's `raw` filter, which the worker's JSON render doesn't escape (`defaultOutputEscape` in `@novu/framework`). */
const RAW_FILTER_PATTERN = /\|\s*raw\b/;

const HTTP_REQUEST_STEP_TYPE = "http_request";

const SAFE_HEADER_NAMES = new Set([
	"accept",
	"accept-charset",
	"accept-encoding",
	"accept-language",
	"cache-control",
	"content-language",
	"content-type",
	"user-agent",
]);

/** Private-use characters, which no control value holds, around the index of a template set aside while a URL is read. */
const STAND_IN_OPEN = String.fromCharCode(0xe000);
const STAND_IN_CLOSE = String.fromCharCode(0xe001);
const STAND_IN_PATTERN = new RegExp(`${STAND_IN_OPEN}(\\d+)${STAND_IN_CLOSE}`, "g");

/**
 * Liquid output and tags without quoted text, which resolve at send time, plus the stand-ins `redactUrl` puts in their
 * place. A quoted string inside a tag is written into the step (`{{ 'sk_live_…' }}`), so a tag that holds one counts as
 * literal text. Neither reaches past the next opening: a long run of unclosed `{{` is read once, not once per `{{`.
 */
const TEMPLATE_PATTERN = new RegExp(
	`\\{\\{(?:(?!\\{\\{)[^'"])*?\\}\\}|\\{%(?:(?!\\{%)[^'"])*?%\\}|${STAND_IN_OPEN}\\d+${STAND_IN_CLOSE}`,
	"g",
);

/** Words that may lead a credential's value without being one, as in `Bearer {{env.API_TOKEN}}`. */
const AUTH_SCHEME_PATTERN = /^(?:basic|bearer|bot|digest|token)$/i;

/**
 * Scheme, authority, path, query, fragment. A backslash ends the authority, as WHATWG URL parsing treats it. The
 * fragment takes any character, line separators included, so the pattern matches every string and never backtracks
 * through a long one looking for its end.
 */
const URL_PATTERN =
	/^((?:[a-z][a-z\d+.-]*:)?[/\\]{2})?([^/\\?#]*)([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/i;

/** `shown` is how a stored pair reads once redacted, when that isn't the pair's own redaction (`toBodyPairs`). */
type KeyValue = { key: string; value: unknown; shown?: unknown };

type StepLike = {
	_id?: string;
	stepId?: string;
	name?: string;
	type?: string;
	controlValues?: JsonObject | null;
};

export type SecretsRestore<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Whether a value holds the placeholder anywhere, including inside a body string that spells it with JSON escapes.
 */
function hasHiddenSecret(value: unknown): boolean {
	if (typeof value === "string") {
		if (HIDDEN_PATTERN.test(value)) return true;
		if (value.toLowerCase().split(ESCAPED_BULLET).length > 4) return true;
		const parsed = value.includes("\\u") ? parseJsonContainer(value) : undefined;

		return parsed !== undefined && hasHiddenSecret(parsed);
	}
	if (Array.isArray(value)) return value.some(hasHiddenSecret);
	const record = asRecord(value);

	return record ? Object.values(record).some(hasHiddenSecret) : false;
}

/**
 * A workflow or `GET /v2/workflows`' list of them, in the API's `{ data }` envelope or not, with each HTTP request
 * step's secrets hidden. One function reads both, because a read by id can answer with the list: the id "." names the
 * list's route.
 */
export function redactWorkflowSecrets<T>(value: T): T {
	const record = asRecord(value);
	if (record && !Array.isArray(record.steps) && "data" in record) {
		return { ...record, data: redactWorkflowSecrets(record.data) } as T;
	}
	if (record && Array.isArray(record.workflows)) {
		return { ...record, workflows: record.workflows.map(redactWorkflow) } as T;
	}

	return redactWorkflow(value) as T;
}

function redactWorkflow(value: unknown): unknown {
	const workflow = asRecord(value);
	if (!workflow || !Array.isArray(workflow.steps)) return value;

	return { ...workflow, steps: workflow.steps.map(redactStepSecrets) };
}

/** A step with its secrets hidden when it is an HTTP request step, in its control values and its controls metadata. */
export function redactStepSecrets<T>(value: T): T {
	const step = asRecord(value);
	if (step?.type !== HTTP_REQUEST_STEP_TYPE) return value;

	const redacted: JsonObject = { ...step };
	const controlValues = asRecord(step.controlValues);
	if (controlValues) redacted.controlValues = redactHttpRequestControlValues(controlValues);

	// `GET /v2/workflows/:id` repeats the values in the controls metadata.
	const controls = asRecord(step.controls);
	const values = asRecord(controls?.values);
	if (controls && values) {
		redacted.controls = { ...controls, values: redactHttpRequestControlValues(values) };
	}

	// The API's Liquid errors quote part of the broken value, which can be a secret.
	const issues = asRecord(step.issues);
	const controlIssues = asRecord(issues?.controls);
	if (issues && controlIssues) {
		redacted.issues = { ...issues, controls: redactControlIssues(controlIssues) };
	}

	return redacted as T;
}

const HIDDEN_FIELDS = new Set(["headers", "body", "url"]);

/**
 * Issue types whose text the API builds from the control's name, its keys and its schema ("Url is required"), never
 * from the value. A template issue quotes part of the value, so every other type is hidden.
 */
const VALUE_FREE_ISSUE_TYPES = new Set(["INVALID_URL", "MISSING_VALUE", "UNSUPPORTED_PROPERTY"]);

/**
 * The issues of an HTTP request step's headers, body and URL, keyed by control path, with the text of the ones that
 * can quote the value hidden.
 */
function redactControlIssues(controls: JsonObject): JsonObject {
	return Object.fromEntries(
		Object.entries(controls).map(([path, list]) => {
			if (!HIDDEN_FIELDS.has(path.split(".")[0]) || !Array.isArray(list)) return [path, list];

			return [path, list.map((issue) => redactControlIssue(issue, path))];
		}),
	);
}

function redactControlIssue(issue: unknown, path: string): unknown {
	const record = asRecord(issue);
	if (typeof record?.issueType === "string" && VALUE_FREE_ISSUE_TYPES.has(record.issueType)) {
		return issue;
	}

	return {
		...record,
		message:
			"This value has a template error. Its details are hidden because the value can hold a secret: open the step in the dashboard to see them.",
		variableName: path,
	};
}

/** An HTTP request step's control values with its headers, body and URL redacted; the other values are kept. */
export function redactHttpRequestControlValues<T extends JsonObject>(controlValues: T): T {
	const redacted: JsonObject = { ...controlValues };
	if ("headers" in controlValues) redacted.headers = redactHeaders(controlValues.headers);
	if ("body" in controlValues) redacted.body = redactBody(controlValues.body);
	if ("url" in controlValues) redacted.url = redactUrl(controlValues.url);

	return redacted as T;
}

/**
 * Whether a step holds a placeholder that only its stored values can stand in for: one in an HTTP request step's
 * headers, body or URL. Bullets in its other values, such as a response field's description, are text.
 */
export function holdsHiddenSecret(step: StepLike): boolean {
	const controlValues = asRecord(step.controlValues);

	return (
		step.type === HTTP_REQUEST_STEP_TYPE &&
		controlValues !== undefined &&
		[...HIDDEN_FIELDS].some((field) => hasHiddenSecret(controlValues[field]))
	);
}

/**
 * `steps` with every placeholder in an HTTP request step's headers, body or URL replaced by the stored value it stands
 * for in `savedSteps`, matched by `_id`. Refused when a placeholder has no stored value at that place, including any in
 * a new step.
 */
export function restoreWorkflowSecrets<T extends StepLike>(
	steps: T[],
	savedSteps: readonly StepLike[] = [],
): SecretsRestore<T[]> {
	const restored: T[] = [];
	for (const step of steps) {
		const saved =
			step._id === undefined
				? undefined
				: savedSteps.find((candidate) => candidate._id === step._id);
		const result = restoreStepSecrets(step, saved);
		if (!result.ok) return result;
		restored.push(result.value);
	}

	return { ok: true, value: restored };
}

/** One step's `restoreWorkflowSecrets`; `saved` is the same step as stored, or undefined for a new step. */
export function restoreStepSecrets<T extends StepLike>(
	step: T,
	saved: StepLike | undefined,
): SecretsRestore<T> {
	const controlValues = asRecord(step.controlValues);
	if (!controlValues || !holdsHiddenSecret(step)) {
		return { ok: true, value: step };
	}

	const result = restoreHttpRequestSecrets(
		controlValues,
		saved?.type === HTTP_REQUEST_STEP_TYPE ? asRecord(saved.controlValues) : undefined,
		step.stepId ?? step.name ?? step._id ?? "",
	);

	return result.ok ? { ok: true, value: { ...step, controlValues: result.value } } : result;
}

/**
 * An HTTP request step's control values with each placeholder replaced by the stored value it stands for: a header by
 * name, a body value by key or JSON path, and the URL as a whole. A placeholder counts only where the stored value
 * shows as exactly what was sent back, and only where that place is unambiguous. `stepLabel` names the step in the
 * refusal.
 */
function restoreHttpRequestSecrets(
	controlValues: JsonObject,
	saved: JsonObject | undefined,
	stepLabel: string,
): SecretsRestore<JsonObject> {
	const restored = inStoredOrder(controlValues, saved);
	if (hasHiddenSecret(controlValues.headers)) {
		// Sent back as shown, the stored headers stand for all of them, two that share a name included.
		restored.headers = isSentAsShown(controlValues.headers, redactHeaders(saved?.headers))
			? saved?.headers
			: restoreKeyValues(controlValues.headers, saved?.headers, redactHeader, true);
	}
	if (hasHiddenSecret(controlValues.body)) {
		restored.body = restoreBody(controlValues.body, saved?.body);
	}
	if (hasHiddenSecret(controlValues.url) && controlValues.url === redactUrl(saved?.url)) {
		restored.url = saved?.url;
	}

	const step = stepLabel ? `HTTP request step "${stepLabel}"` : "the HTTP request step";
	const stored = storedStrings(saved);
	const field = (["headers", "body", "url"] as const).find((key) =>
		hasUnrestoredSecret(restored[key], stored),
	);
	if (field) {
		return { error: hiddenValueError(step, field, saved !== undefined), ok: false };
	}

	// A hidden value stays with the request it was written for. An edit that points the step at another host (the
	// authority compared as written, user info included) would otherwise send the stored credential elsewhere. So would
	// a first URL for a step stored without one.
	if (originOf(restored.url) !== originOf(saved?.url)) {
		const hasStoredUrl = typeof saved?.url === "string" && saved.url.trim() !== "";

		return {
			error: hasStoredUrl
				? `The URL of ${step} now points at another host, so its hidden values ("${HIDDEN_SECRET}") can't move with it. Keep the URL's host, or have the user enter the secrets for the new host in the dashboard.`
				: `${step} has no URL stored, so its hidden values ("${HIDDEN_SECRET}") can't be kept with a new one. Have the user enter the URL in the dashboard.`,
			ok: false,
		};
	}

	// The worker renders all of a step's control values but `skip` as one Liquid template over their JSON, and only
	// `{{ }}` output without `raw` is JSON-escaped. A tag (`{% echo %}`, `{% cycle %}`, a block spanning two fields), a
	// `{{` the engine leaves open, or `raw` can rewrite the rendered JSON, the URL included, so a new one never travels
	// with a hidden value. Strings the step already stored are the user's own, in their stored order: moving or
	// dropping one (an `{% assign %}` the URL reads) changes what the others render.
	const rewrites = renderedStrings(restored).filter(canRewriteRender);
	const storedRewrites = renderedStrings(saved).filter(canRewriteRender);
	if (
		rewrites.length !== storedRewrites.length ||
		rewrites.some((value, index) => value !== storedRewrites[index])
	) {
		return {
			error: `${step} keeps hidden values ("${HIDDEN_SECRET}"), so a value with Liquid that can rewrite the request (a {% %} tag, the raw filter, or a {{ }} that is left open or holds a double quote or a character outside ASCII) can't be added, changed, moved or removed. Send each such value back exactly as it was shown, a whole body or URL included, and use only {{ variable }} output, with single quotes around any text inside it, in what you change. Otherwise have the user make this change in the dashboard.`,
			ok: false,
		};
	}

	return { ok: true, value: restored };
}

/**
 * `controlValues` with its keys in the stored step's order, then any new ones. The worker renders the values in the
 * order they are stored, and the tools' schema parses them into its own: a step that keeps hidden values is saved in
 * the order it had, so its stored tags still render in the order the user wrote them.
 */
function inStoredOrder(controlValues: JsonObject, saved: JsonObject | undefined): JsonObject {
	const keys = [
		...Object.keys(saved ?? {}).filter((key) => key in controlValues),
		...Object.keys(controlValues),
	];

	return Object.fromEntries(keys.map((key) => [key, controlValues[key]]));
}

/**
 * A `{{ }}` output the worker's engine closes inside its own value, as this pattern does: printable ASCII but quotes
 * and braces, and single-quoted text. The engine skips a `}}` inside quotes, can't end a double-quoted string inside a
 * value (the rendered template is JSON, where that quote is escaped), and skips blanks before a filter name that `\s`
 * doesn't know. Any other spelling counts as left open.
 */
const CLOSED_OUTPUT_PATTERN = /\{\{(?:'[^'{]*'|[\t\n\r !#-&(-/0-9:-@A-Z[-`a-z|~])*\}\}/g;

/**
 * Whether a control value's Liquid can write unescaped text into the rendered JSON of a step's control values: a tag,
 * the raw filter, or a `{{` left open to close in another field. A lone `}}` is ordinary JSON, as in a nested body.
 */
function canRewriteRender(value: string): boolean {
	if (value.includes("{%") || RAW_FILTER_PATTERN.test(value)) return true;

	return value.replace(CLOSED_OUTPUT_PATTERN, "").includes("{{");
}

function hiddenValueError(step: string, field: string, hasStoredStep: boolean): string {
	const where = hasStoredStep
		? "To keep a hidden value, send it back unchanged in the same header, body field or URL of the same step."
		: "A new step can't copy hidden values, and an existing step must be sent with its _id so its stored values can be found.";

	return `The ${field} of ${step} holds the hidden value "${HIDDEN_SECRET}" where no stored value exists, so it can't be saved. ${where} For a new secret, reference an environment variable such as {{env.API_KEY}}, or have the user enter it in the dashboard.`;
}

/** Every string in `value`, at any depth, keys of nested objects included. */
function stringsOf(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(stringsOf);
	const record = asRecord(value);

	return record
		? Object.entries(record).flatMap(([key, entry]) => [key, ...stringsOf(entry)])
		: [];
}

/** Whether a field was sent back exactly as it shows, so the stored field stands for all of it. */
function isSentAsShown(sent: unknown, shown: unknown): boolean {
	return shown !== undefined && JSON.stringify(sent) === JSON.stringify(shown);
}

/** Every string the stored step holds, the strings inside a JSON body included. */
function storedStrings(saved: JsonObject | undefined): ReadonlySet<string> {
	const strings = stringsOf(saved);

	return new Set([...strings, ...strings.flatMap((text) => stringsOf(parseJsonContainer(text)))]);
}

/** Bullets and nothing else: the placeholder, or one cut short, whatever the stored step holds. */
const ONLY_BULLETS_PATTERN = /^•+$/;

/**
 * Whether a restored value still holds a placeholder. Text the stored step holds itself is not one, even with a run of
 * bullets in it ("Card •••• 4242"): a restore put it back, or the caller sent it back as it shows.
 */
function hasUnrestoredSecret(value: unknown, stored: ReadonlySet<string>): boolean {
	if (typeof value === "string") {
		if (stored.has(value) && !ONLY_BULLETS_PATTERN.test(value)) return false;
		if (!hasHiddenSecret(value)) return false;
		const parsed = parseJsonContainer(value);

		return parsed === undefined || hasUnrestoredSecret(parsed, stored);
	}
	if (Array.isArray(value)) return value.some((entry) => hasUnrestoredSecret(entry, stored));

	return Object.entries(asRecord(value) ?? {}).some(
		([key, entry]) => hasUnrestoredSecret(key, stored) || hasUnrestoredSecret(entry, stored),
	);
}

/** The strings of a step's control values in the order the worker renders them, which leaves `skip` out. */
function renderedStrings(controlValues: JsonObject | undefined): string[] {
	const { skip: _skip, ...rendered } = controlValues ?? {};

	return stringsOf(rendered);
}

function isTemplateOnly(value: string): boolean {
	return value
		.replace(TEMPLATE_PATTERN, " ")
		.split(/\s+/)
		.every((word) => word === "" || AUTH_SCHEME_PATTERN.test(word));
}

function isShownValue(value: unknown): boolean {
	return (
		value === undefined ||
		value === null ||
		(typeof value === "string" && isTemplateOnly(value))
	);
}

function isKeyValue(value: unknown): value is KeyValue {
	return asRecord(value) !== undefined && typeof (value as KeyValue).key === "string";
}

function redactHeader(header: KeyValue): KeyValue {
	const isShown =
		SAFE_HEADER_NAMES.has(header.key.trim().toLowerCase()) || isShownValue(header.value);

	return isShown ? header : { ...header, value: HIDDEN_SECRET };
}

function redactBodyPair(pair: KeyValue): KeyValue {
	return isShownValue(pair.value) ? pair : { ...pair, value: HIDDEN_SECRET };
}

function redactKeyValues(pairs: unknown[], redact: (pair: KeyValue) => KeyValue): unknown[] {
	return pairs.map((pair) => (isKeyValue(pair) ? redact(pair) : HIDDEN_SECRET));
}

function redactHeaders(headers: unknown): unknown {
	if (headers === undefined || headers === null) return headers;

	return Array.isArray(headers) ? redactKeyValues(headers, redactHeader) : HIDDEN_SECRET;
}

function redactBody(body: unknown): unknown {
	if (body === undefined || body === null) return body;
	if (Array.isArray(body)) return redactKeyValues(body, redactBodyPair);
	if (typeof body !== "string") return HIDDEN_SECRET;
	if (isTemplateOnly(body)) return body;

	const parsed = parseJsonContainer(body);
	if (parsed === undefined) return HIDDEN_SECRET;

	// With nothing to hide, the body shows as it is stored: written out again it would lose its formatting, and an
	// integer past 2^53 its last digits, and a caller that sends it back would save that.
	const redacted = JSON.stringify(redactJson(parsed));
	if (redacted === JSON.stringify(parsed)) return body;

	// A body with such an integer and a value to hide shows whole as the placeholder, so it is kept or replaced and
	// never rebuilt with the integer rounded.
	return holdsUnsafeInteger(parsed) ? HIDDEN_SECRET : redacted;
}

/** Whether a parsed JSON value holds an integer that `JSON.parse` has already rounded. */
function holdsUnsafeInteger(value: unknown): boolean {
	if (typeof value === "number") return Number.isInteger(value) && !Number.isSafeInteger(value);
	if (Array.isArray(value)) return value.some(holdsUnsafeInteger);

	return Object.values(asRecord(value) ?? {}).some(holdsUnsafeInteger);
}

function redactJson(value: unknown): unknown {
	if (typeof value === "string") return isTemplateOnly(value) ? value : HIDDEN_SECRET;
	if (Array.isArray(value)) return value.map(redactJson);
	const record = asRecord(value);
	if (record) {
		return Object.fromEntries(
			Object.entries(record).map(([key, entry]) => [key, redactJson(entry)]),
		);
	}

	return value;
}

function redactUrl(url: unknown): unknown {
	if (url === undefined || url === null) return url;
	if (typeof url !== "string") return HIDDEN_SECRET;
	if (isTemplateOnly(url)) return url;

	// A template can hold "/", "?" or "#": set templates aside so they can't split the URL.
	const templates: string[] = [];
	const marked = asUrlParserReads(
		url.replace(
			TEMPLATE_PATTERN,
			(template) => `${STAND_IN_OPEN}${templates.push(template) - 1}${STAND_IN_CLOSE}`,
		),
	);
	// A scheme without `//` and a host right after it (`https:///host`, `https:/host`, `{{payload.scheme}}://host`)
	// still sends for the worker's URL parser, which finds the user info where the pattern below doesn't look. Such a
	// URL is hidden whole.
	if (SCHEME_PATTERN.test(marked) && !ORIGIN_PATTERN.test(marked)) return HIDDEN_SECRET;

	const match = URL_PATTERN.exec(marked);
	if (!match) return HIDDEN_SECRET;

	const [, scheme = "", authority = "", path = "", query, fragment] = match;
	// A Liquid expression left in the authority holds quoted text or is never closed, so where the rendered user info
	// and host end is unknown, as in `{{ payload.url | default: 'https://user:password@host' }}`. Such a URL is hidden
	// whole, as the host check compares it whole.
	if (/\{[{%]/.test(authority)) return HIDDEN_SECRET;

	const redacted = [
		scheme,
		redactAuthority(authority),
		path.split("/").map(redactPathSegment).join("/"),
		query === undefined ? "" : `?${query.split("&").map(redactQueryPair).join("&")}`,
		fragment === undefined ? "" : `#${isTemplateOnly(fragment) ? fragment : HIDDEN_SECRET}`,
	].join("");

	// With nothing to hide, the URL shows as it is stored, the blanks around it included: sent back, it is the same
	// string.
	return redacted === marked
		? url
		: redacted.replace(STAND_IN_PATTERN, (_, index: string) => templates[Number(index)]);
}

/**
 * A URL as the worker's URL parser reads it: without the blanks and control characters around it, and without the
 * tabs and line breaks inside it. Other blanks around it go too (a no-break space, a byte order mark): with one the
 * URL never sends, and its scheme is still found here.
 */
function asUrlParserReads(url: string): string {
	const isBlank = (index: number) => url.charCodeAt(index) <= 0x20 || url[index].trim() === "";
	let start = 0;
	let end = url.length;
	while (start < end && isBlank(start)) start++;
	while (end > start && isBlank(end - 1)) end--;

	return url.slice(start, end).replace(/[\t\n\r]/g, "");
}

function redactAuthority(authority: string): string {
	const at = authority.lastIndexOf("@");
	if (at === -1) return authority;

	// `{{env.USER}}:{{env.PASSWORD}}` is two templates around the separator, and holds nothing literal.
	const userInfo = authority.slice(0, at);
	const isShown = isTemplateOnly(userInfo.replace(":", " "));

	return `${isShown ? userInfo : HIDDEN_SECRET}${authority.slice(at)}`;
}

/**
 * The scheme and the whole authority as written, user info and templates included: a template or `@` there can change
 * the host the rendered URL sends to, so any change to them counts as another host. A URL that doesn't start with a
 * literal `scheme://` and its host, such as `https:///host` or `{{payload.scheme}}://host`, counts whole: the worker's
 * URL parser can find its host where this check doesn't.
 */
function originOf(url: unknown): string | undefined {
	if (typeof url !== "string") return undefined;

	// Every Liquid expression, quoted text included, is set aside first: a "/" inside one must not end the authority.
	const expressions: string[] = [];
	const marked = asUrlParserReads(
		url.replace(
			LIQUID_EXPRESSION_PATTERN,
			(expression) => `${STAND_IN_OPEN}${expressions.push(expression) - 1}${STAND_IN_CLOSE}`,
		),
	);
	const found = ORIGIN_PATTERN.exec(marked)?.[0];
	if (found === undefined) return url.trim();

	// Hosts compare in any case, but Liquid variable names don't: `{{payload.Host}}` reads another value.
	const origin = found
		.toLowerCase()
		.replace(STAND_IN_PATTERN, (_, index: string) => expressions[Number(index)]);

	// The engine skips a `}}` inside quotes, and the pattern that set the expressions aside doesn't. An expression
	// with a quote can so end later for the engine, past what reads as the path here: such a URL counts whole.
	return /['"]/.test(origin) ? url.trim() : origin;
}

/** A literal scheme, `//` and a host: the spelling whose authority ends where the worker's URL parser ends it. */
const ORIGIN_PATTERN = /^[a-z][a-z\d+.-]*:\/\/[^/\\?#]+/i;
/** A scheme, written out or held in templates, whatever follows it. */
const SCHEME_PATTERN = new RegExp(`^(?:[a-z\\d+.-]|${STAND_IN_OPEN}\\d+${STAND_IN_CLOSE})+:`, "i");
/** Any Liquid output or tag, quoted text included, up to its close or the next opening, whichever comes first. */
const LIQUID_EXPRESSION_PATTERN = /\{\{(?:(?!\{\{)[\s\S])*?\}\}|\{%(?:(?!\{%)[\s\S])*?%\}/g;

/** A path segment, with its `;key=value` parameters redacted like query values. */
function redactPathSegment(segment: string): string {
	const [name, ...parameters] = segment.split(";");

	return [looksLikeToken(name) ? HIDDEN_SECRET : name, ...parameters.map(redactQueryPair)].join(
		";",
	);
}

function redactQueryPair(pair: string): string {
	const equals = pair.indexOf("=");
	if (equals === -1) return looksLikeToken(pair) ? HIDDEN_SECRET : pair;

	const value = pair.slice(equals + 1);

	return isTemplateOnly(value) ? pair : `${pair.slice(0, equals + 1)}${HIDDEN_SECRET}`;
}

/** Whether the literal text of a path segment, or of any part of a bare query value, reads like a token. */
function looksLikeToken(segment: string): boolean {
	if (isTemplateOnly(segment)) return false;

	// A bare query value can hold a "/", which the segment rule never spans.
	return segment.replace(TEMPLATE_PATTERN, "").split("/").some(isSecretLikeSegment);
}

/** A JSON object or array; undefined for anything else, which the body then hides whole. */
function parseJsonContainer(text: string): unknown {
	try {
		const parsed: unknown = JSON.parse(text);

		return typeof parsed === "object" && parsed !== null ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Each pair whose placeholder value stands for the stored pair with the same key. Headers match in any case, an exact
 * match first; a name that two stored headers share in different cases is ambiguous and left unrestored.
 */
function restoreKeyValues(
	pairs: unknown,
	savedPairs: unknown,
	redact: (pair: KeyValue) => KeyValue,
	ignoreCase = false,
): unknown {
	if (!Array.isArray(pairs)) return pairs;

	const saved = Array.isArray(savedPairs) ? savedPairs.filter(isKeyValue) : [];
	const findStored = (key: string): KeyValue | undefined => {
		const exact = saved.filter((candidate) => candidate.key === key);
		if (exact.length > 0 || !ignoreCase) return exact.length === 1 ? exact[0] : undefined;

		const anyCase = saved.filter(
			(candidate) => candidate.key.toLowerCase() === key.toLowerCase(),
		);

		return anyCase.length === 1 ? anyCase[0] : undefined;
	};

	return pairs.map((pair) => {
		if (!isKeyValue(pair) || !hasHiddenSecret(pair.value)) return pair;

		const stored = findStored(pair.key);
		const shown = stored && ("shown" in stored ? stored.shown : redact(stored).value);

		return stored && sameJson(shown, pair.value)
			? { key: pair.key, value: stored.value }
			: pair;
	});
}

/**
 * A stored JSON body's top-level string values as key-value pairs: the Copilot's edit tool sends a body only as pairs,
 * even for a step the dashboard saved with a JSON body.
 */
function toBodyPairs(savedBody: unknown): unknown {
	if (typeof savedBody !== "string") return savedBody;

	const parsed = asRecord(parseJsonContainer(savedBody));

	// A nested object or array goes as its JSON text, which is how the model can send it back as a pair's value.
	return Object.entries(parsed ?? {}).map(
		([key, value]): KeyValue =>
			typeof value === "string"
				? { key, value }
				: { key, shown: JSON.stringify(redactJson(value)), value: JSON.stringify(value) },
	);
}

/** Two values that are the same text, or the same JSON written with different spacing. */
function sameJson(a: unknown, b: unknown): boolean {
	const normalize = (value: unknown) => {
		const parsed = typeof value === "string" ? parseJsonContainer(value) : undefined;

		return parsed === undefined ? value : JSON.stringify(parsed);
	};

	return normalize(a) === normalize(b);
}

/**
 * Pairs sent back for a stored JSON body, as that JSON body again: a value that is the JSON text of a stored object,
 * array, number or boolean goes back as that value, so a restore never turns `{"auth":{…}}` into a string.
 */
function toJsonBody(pairs: unknown, stored: JsonObject): unknown {
	if (!Array.isArray(pairs) || !pairs.every(isKeyValue)) return pairs;

	return JSON.stringify(
		Object.fromEntries(
			pairs.map(({ key, value }) => {
				const storedValue = stored[key];
				const isStoredValue =
					storedValue !== undefined &&
					typeof storedValue !== "string" &&
					sameJson(JSON.stringify(storedValue), value);

				return [key, isStoredValue ? storedValue : value];
			}),
		),
	);
}

function restoreBody(body: unknown, savedBody: unknown): unknown {
	// Sent back as shown: keep the stored body as it was written.
	const shown = redactBody(savedBody);
	if (isSentAsShown(body, shown)) return savedBody;
	// A body that shows whole as the placeholder restores whole or not at all: none of its parts was shown.
	if (shown === HIDDEN_SECRET) return body;
	if (Array.isArray(body)) {
		const restored = restoreKeyValues(body, toBodyPairs(savedBody), redactBodyPair);
		const storedJson =
			typeof savedBody === "string" ? asRecord(parseJsonContainer(savedBody)) : undefined;

		return storedJson ? asStoredText(toJsonBody(restored, storedJson), savedBody) : restored;
	}
	if (typeof body !== "string") return body;

	const parsed = parseJsonContainer(body);
	const savedParsed = typeof savedBody === "string" ? parseJsonContainer(savedBody) : undefined;
	if (parsed === undefined || savedParsed === undefined) return body;

	return JSON.stringify(restoreJson(parsed, savedParsed));
}

/**
 * The JSON body rebuilt from pairs, or the stored text when both are the same JSON. Pairs can't be sent back "as
 * shown" for a JSON body, so this is how a body with nothing changed keeps its formatting and its long integers, and
 * stays the same string to the Liquid check, which compares a stored tag's whole string. A pair carries a number as
 * text, so one digit changed in a long integer is still a change here.
 */
function asStoredText(rebuilt: unknown, savedBody: unknown): unknown {
	return sameJson(rebuilt, savedBody) ? savedBody : rebuilt;
}

/**
 * `value` with each string that shows `saved`'s string at the same path replaced by it. Array items match by index only
 * while the array keeps its length: after an item is added or removed, a placeholder could stand for another item.
 */
function restoreJson(value: unknown, saved: unknown): unknown {
	if (typeof value === "string") {
		return hasHiddenSecret(value) && typeof saved === "string" && redactJson(saved) === value
			? saved
			: value;
	}
	if (Array.isArray(value)) {
		const sameLength = Array.isArray(saved) && saved.length === value.length;

		return value.map((entry, index) =>
			restoreJson(entry, sameLength ? saved[index] : undefined),
		);
	}
	const record = asRecord(value);
	if (record) {
		const savedRecord = asRecord(saved);

		return Object.fromEntries(
			Object.entries(record).map(([key, entry]) => [
				key,
				restoreJson(entry, savedRecord?.[key]),
			]),
		);
	}

	return value;
}
