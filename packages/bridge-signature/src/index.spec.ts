import { describe, expect, it } from 'vitest';
import {
  type ReceivedRequest,
  type SignedRequest,
  signNovuRequest,
  type VerifyResult,
  verifyNovuSignature,
} from './index';

const KEY = 'sk_test_env_A';
const OTHER_ENV_KEY = 'sk_test_env_B';
const OLD_KEY = 'sk_test_old';
const NEW_KEY = 'sk_test_new';
const NOW = 1_765_000_000_000;
const BRIDGE = 'https://customer.example/api/novu';
const EXEC_BODY = '{"payload":{"token":"abc"},"controls":{},"state":[],"subscriber":{"subscriberId":"s1"}}';

function bridgeUrl(params: Record<string, string>, base = BRIDGE): URL {
  const url = new URL(base);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);

  return url;
}

/** A request to a bridge: Novu sets its query params. */
type BridgeRequest = SignedRequest & { url: URL };

function novuRequest(method: string, params: Record<string, string>, body?: string): BridgeRequest {
  return { method, url: bridgeUrl(params), signedParams: Object.keys(params), body };
}

function received(request: BridgeRequest): ReceivedRequest {
  return { method: request.method, url: new URL(request.url), body: request.body };
}

const discover = novuRequest('GET', { action: 'discover' });
const execA = novuRequest('POST', { action: 'execute', workflowId: 'welcome', stepId: 'send-email' }, EXEC_BODY);
const previewA = novuRequest('POST', { action: 'preview', workflowId: 'welcome', stepId: 'send-email' }, EXEC_BODY);

async function sign(request: SignedRequest, opts: { keys?: string | string[]; now?: number } = {}) {
  return signNovuRequest({ secretKeys: opts.keys ?? [KEY], request, now: opts.now ?? NOW });
}

async function verify(
  header: string | null | undefined,
  request: ReceivedRequest,
  opts: { keys?: string[]; requireV2?: boolean; now?: number } = {}
): Promise<VerifyResult> {
  return verifyNovuSignature({
    header,
    secretKeys: opts.keys ?? [KEY],
    request,
    requireV2: opts.requireV2,
    now: opts.now ?? NOW,
  });
}

function withParams(request: ReceivedRequest, params: Record<string, string>): ReceivedRequest {
  const url = new URL(request.url);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);

  return { ...request, url };
}

function stripV2(header: string): string {
  return header
    .split(',')
    .filter((field) => !field.startsWith('v2=') && !field.startsWith('q='))
    .join(',');
}

const OK_V2: VerifyResult = { ok: true, version: 'v2' };
const OK_V1: VerifyResult = { ok: true, version: 'v1' };
const MISMATCH: VerifyResult = { ok: false, reason: 'mismatch' };

/** What an older Novu sends for execA with KEY: `t` plus `v1` over `t.body` (openssl, see the wire-format vectors). */
const LEGACY_V1_EXEC = `t=${NOW},v1=80f9a7a14caf6f166158715bc174d5f9adfecae8eaf039334d00f0a72588db0c`;

describe('novu-signature failure modes', () => {
  it('1. accepts a legit GET discover and a legit POST execute', async () => {
    expect(await verify(await sign(discover), received(discover))).toEqual(OK_V2);
    expect(await verify(await sign(execA), received(execA))).toEqual(OK_V2);
  });

  it('2. rejects a GET discover header replayed as action=code&workflowId=x', async () => {
    const header = await sign(discover);
    const code = { method: 'GET', url: bridgeUrl({ action: 'code', workflowId: 'x' }) };

    expect(await verify(header, code)).toEqual(MISMATCH);
  });

  it('3. rejects a POST execute header and body replayed with another workflowId or stepId', async () => {
    const header = await sign(execA);

    expect(await verify(header, withParams(received(execA), { workflowId: 'password-reset' }))).toEqual(MISMATCH);
    expect(await verify(header, withParams(received(execA), { stepId: 'reset' }))).toEqual(MISMATCH);
  });

  it('4. rejects a POST execute header replayed as action=preview', async () => {
    expect(await verify(await sign(execA), received(previewA))).toEqual(MISMATCH);
  });

  it('5. rejects a POST header sent as GET', async () => {
    expect(await verify(await sign(execA), { ...received(execA), method: 'GET' })).toEqual(MISMATCH);
  });

  it('6. rejects a GET header (no body) sent as POST with body {}', async () => {
    const header = await sign(discover);

    expect(await verify(header, { ...received(discover), method: 'POST', body: '{}' })).toEqual(MISMATCH);
    expect(await verify(header, { ...received(discover), body: '{}' })).toEqual(MISMATCH);
  });

  it('7. rejects a tampered body', async () => {
    const tampered = EXEC_BODY.replace('abc', 'evil');

    expect(await verify(await sign(execA), { ...received(execA), body: tampered })).toEqual(MISMATCH);
  });

  it('9. accepts a header signed over bytes JSON.stringify would not produce, verified on those raw bytes', async () => {
    const raw = '{ "amount": 1.0, "name": "Ren\\u00e9" }';
    const request = novuRequest('POST', { action: 'execute', workflowId: 'w', stepId: 's' }, raw);
    const header = await sign(request);

    expect(await verify(header, { ...received(request), body: new TextEncoder().encode(raw) })).toEqual(OK_V2);
    expect(await verify(header, { ...received(request), body: JSON.stringify(JSON.parse(raw)) })).toEqual(MISMATCH);
  });

  it('10. rejects a header 5 min + 1 s old or 5 min + 1 s in the future', async () => {
    const expired: VerifyResult = { ok: false, reason: 'expired' };

    expect(await verify(await sign(discover, { now: NOW - 301_000 }), received(discover))).toEqual(expired);
    expect(await verify(await sign(discover, { now: NOW + 301_000 }), received(discover))).toEqual(expired);
  });

  it('11. accepts a header 4 min 50 s old', async () => {
    expect(await verify(await sign(discover, { now: NOW - 290_000 }), received(discover))).toEqual(OK_V2);
  });

  it('12. accepts a header signed with [old, new] whichever keys the bridge holds', async () => {
    const header = await sign(execA, { keys: [OLD_KEY, NEW_KEY] });

    expect(await verify(header, received(execA), { keys: [NEW_KEY] })).toEqual(OK_V2);
    expect(await verify(header, received(execA), { keys: [OLD_KEY] })).toEqual(OK_V2);
    expect(await verify(header, received(execA), { keys: [NEW_KEY, OLD_KEY] })).toEqual(OK_V2);
  });

  it("13. rejects a header signed with another environment's key", async () => {
    expect(await verify(await sign(discover, { keys: OTHER_ENV_KEY }), received(discover))).toEqual(MISMATCH);
  });

  it('14. accepts an older v1-only header unless v2 is required', async () => {
    const header = LEGACY_V1_EXEC;

    expect(await verify(header, received(execA))).toEqual(OK_V1);
    expect(await verify(header, received(execA), { requireV2: true })).toEqual({ ok: false, reason: 'v2-required' });
  });

  it('15. a captured header with v2 stripped replays to another action only without strict mode', async () => {
    const stripped = stripV2(await sign(execA));

    expect(await verify(stripped, received(previewA))).toEqual(OK_V1);
    expect(await verify(stripped, received(previewA), { requireV2: true })).toEqual({
      ok: false,
      reason: 'v2-required',
    });
  });

  it('16. rejects a reserved param added outside q, and a listed param sent twice', async () => {
    const header = await sign(previewA);
    const withJobId = withParams(received(previewA), { jobId: 'job-1' });
    const duplicated = received(previewA);
    duplicated.url.searchParams.append('workflowId', 'password-reset');

    expect(await verify(header, withJobId)).toEqual(MISMATCH);
    expect(await verify(header, duplicated)).toEqual(MISMATCH);
  });

  it('16b. rejects the bracket form of a signed or reserved param, which Express parses into the same key', async () => {
    const header = await sign(previewA);
    const bracketed = received(previewA);
    bracketed.url.searchParams.append('skipLayoutRendering[]', 'true');

    expect(await verify(header, bracketed)).toEqual(MISMATCH);
  });

  it('17. accepts a request a proxy added an unrelated param to, under another basePath', async () => {
    const header = await sign(execA);
    const proxied = new URL(execA.url.search, 'https://edge.example/novu');
    proxied.searchParams.set('utm_source', 'proxy');

    expect(await verify(header, { ...received(execA), url: proxied })).toEqual(OK_V2);
  });

  it('18. rejects a wrong v2 even with a valid v1 next to it', async () => {
    const real = await sign(execA);
    const forgedV2 = (await sign(execA, { keys: OTHER_ENV_KEY })).split(',').find((f) => f.startsWith('v2='));
    const header = real
      .split(',')
      .map((field) => (field.startsWith('v2=') ? forgedV2 : field))
      .join(',');

    expect(await verify(header, received(execA))).toEqual(MISMATCH);
  });

  it('19. rejects an HTTP-step GET header replayed at the bridge as ?action=discover', async () => {
    const hook = 'https://third-party.example/hook';
    const header = await sign({ method: 'GET' });

    expect(await verify(header, { method: 'GET', url: new URL(hook) })).toEqual(OK_V2);
    expect(await verify(header, received(discover))).toEqual(MISMATCH);
    expect(await verify(header, { method: 'GET', url: bridgeUrl({ action: 'discover' }, hook) })).toEqual(MISMATCH);
  });

  it('20. reports malformed headers, missing headers and missing keys', async () => {
    const malformed: VerifyResult = { ok: false, reason: 'malformed' };
    const header = await sign(discover);

    expect(await verify('garbage', received(discover))).toEqual(malformed);
    expect(await verify(`t=soon,${header.split(',').slice(1).join(',')}`, received(discover))).toEqual(malformed);
    expect(await verify(`t=${NOW}`, received(discover))).toEqual(malformed);
    expect(await verify(undefined, received(discover))).toEqual({ ok: false, reason: 'missing' });
    expect(await verify(header, received(discover), { keys: [] })).toEqual({ ok: false, reason: 'no-keys' });
  });
});

describe('novu-signature wire format', () => {
  // Known-answer vectors, computed outside the module with openssl, t = NOW:
  //   v1 = printf '%s' "$t.$body" | openssl dgst -sha256 -hmac "$key"            (hex; body '{}' when empty)
  //   v2 = printf 'novu-bridge-v2\n%s\n%s\n%s\n%s' "$t" "$METHOD" "$query" \
  //          "$(printf '%s' "$body" | openssl dgst -sha256 -binary | base64url)" \
  //        | openssl dgst -sha256 -hmac "$key" -binary | base64url
  // Older SDKs read t and the v1 fields by position, so the whole string is pinned.
  it.each<[string, SignedRequest, string[], string]>([
    [
      'POST with params: t in ms, every v1 then every v2 in key order, sorted q',
      novuRequest('post', { workflowId: 'welcome', action: 'execute', stepId: 'send email' }, EXEC_BODY),
      [OLD_KEY, NEW_KEY],
      `t=${NOW},v1=dafbcb8d26c48dfc3c3d85e3dc6674292c3e625ba75496e79bc1ec3f4f3e7086,v1=822cc076c5435201211bb9e8bc32f228987f303e82f9ff15ee4df7165eb8fc47,v2=B_Re34fhjpzZ9_ywYw1WbmoSuGrMs_Gx2DW-pWZKNtw,v2=OHzn4bYHkJUaWEGJpyrFXFFoJLQToFOhfpknnDpUNGM,q=action.stepId.workflowId`,
    ],
    [
      'GET without body or params: v1 over {}, v2 over the empty query and body, no q',
      { method: 'GET' },
      [KEY],
      `t=${NOW},v1=dfebf02f38b9782c4b0d38031bc1cb5a5e491f53a7a5ce95dd5c525e2f77b240,v2=5Q1o7paCeo7sIvz9cc_trlvu9JmEwezFgGIWnnIKiyU`,
    ],
  ])('signs the reference vector: %s', async (_name, request, keys, expected) => {
    expect(await sign(request, { keys })).toBe(expected);
  });

  it('signs a listed param missing from the URL as an empty value', async () => {
    const request: BridgeRequest = {
      method: 'GET',
      url: bridgeUrl({ action: 'health-check' }),
      signedParams: ['action', 'event'],
    };
    const header = await sign(request);

    expect(await verify(header, received(request))).toEqual(OK_V2);
    expect(await verify(header, withParams(received(request), { event: 'x' }))).toEqual(MISMATCH);
  });

  it('refuses to sign without keys or with a param name the q field cannot carry', async () => {
    await expect(sign(discover, { keys: [] })).rejects.toThrow();
    await expect(sign({ ...discover, signedParams: ['a.b'] })).rejects.toThrow();
    await expect(sign({ ...discover, signedParams: ['1st'] })).rejects.toThrow();
  });
});
