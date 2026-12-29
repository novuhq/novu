import { LEAK_CHECK_REQUESTS, type LeakCheckRequest } from './leak-check-requests';
import type { LeakCheckRoute } from './leak-check-routes';
import type { Seed } from './leak-check-seed';

/**
 * How the Author leak test (`author-leak-check.e2e-ee.ts`) calls a route: with its path parameters and its sample
 * request filled in from the seed, keeping what it answered as one text to search.
 */

/** Long enough for any route that answers, short enough that a stream or a long poll can't hold up the run. */
export const REQUEST_TIMEOUT_MS = 5_000;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * What a route answered: its status, or `timeout` or `failed: <why>` when it didn't answer, and its body and headers as
 * one text to search.
 */
export type Answer = { status: number | string; text: string };
/** A route the test called, and what it answered. */
export type Call = { route: LeakCheckRoute; answer: Answer };

/** A GET, HEAD or OPTIONS route, which is called without a body. */
export function isRead(route: LeakCheckRoute): boolean {
  return READ_METHODS.has(route.method);
}

/** Calls the routes, `concurrency` at a time, and returns what each answered. */
export async function callAll(seed: Seed, routes: LeakCheckRoute[], concurrency: number): Promise<Call[]> {
  const calls: Call[] = [];
  let next = 0;
  const worker = async () => {
    while (next < routes.length) {
      const route = routes[next];
      next += 1;
      calls.push({ route, answer: await call(seed, route) });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  return calls;
}

/**
 * Each route that needs a value the seed doesn't name, with the names: a path parameter its sample request doesn't
 * give, or a `:name` in its sample request. The first test lists them all before any route is called; `call` would
 * otherwise stop a pass at the first one.
 */
export function findUnknownParams(routes: LeakCheckRoute[], params: Record<string, string>): string[] {
  return routes.flatMap((route) => {
    const sample = LEAK_CHECK_REQUESTS[route.key] ?? {};
    const pathNames = [...route.path.matchAll(/[:*](\w+)/g)]
      .map(([, name]) => name)
      .filter((name) => sample.params?.[name] === undefined);
    const unknown = [...new Set([...pathNames, ...sampleNames(sample)])].filter((name) => params[name] === undefined);

    return unknown.length
      ? [`${route.key} (${route.handler}) needs ${unknown.map((name) => `:${name}`).join(', ')}`]
      : [];
  });
}

/** The `:name` strings anywhere in a sample request, as `fillSample` finds them. */
function sampleNames(value: unknown): string[] {
  if (typeof value === 'string') {
    const name = /^:(\w+)$/.exec(value)?.[1];

    return name ? [name] : [];
  }

  if (Array.isArray(value)) {
    return value.flatMap(sampleNames);
  }

  return value && typeof value === 'object' ? Object.values(value).flatMap(sampleNames) : [];
}

/** Calls a route with its path parameters filled in and its sample request, if it has one. */
async function call(seed: Seed, route: LeakCheckRoute): Promise<Answer> {
  const sample: LeakCheckRequest = fillSample(LEAK_CHECK_REQUESTS[route.key] ?? {}, seed.params, route);
  const agent = seed.session.testAgent;
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options' | 'head';
  const path = fillPath(route, { ...seed.params, ...sample.params });
  let request = agent[method](path).timeout({ deadline: REQUEST_TIMEOUT_MS });
  if (sample.query) {
    request = request.query(sample.query);
  }
  if (!isRead(route)) {
    request = request.send(sample.body ?? {});
  }

  try {
    const response = await request;

    return { status: response.status, text: `${responseBody(response)}\n${JSON.stringify(response.headers)}` };
  } catch (error) {
    const failure = error as { timeout?: number; message?: string };

    return { status: failure.timeout ? 'timeout' : `failed: ${failure.message}`, text: '' };
  }
}

/** The body as text; a binary body, such as an image, as UTF-8. */
function responseBody(response: { text?: string; body?: unknown }): string {
  if (typeof response.text === 'string') {
    return response.text;
  }

  return Buffer.isBuffer(response.body) ? response.body.toString('utf8') : JSON.stringify(response.body ?? '');
}

/** The route's path with each `:param` replaced by its seeded value; a parameter with none fails the test. */
function fillPath(route: LeakCheckRoute, params: Record<string, string>): string {
  return route.path.replace(/[:*](\w+)/g, (_, name: string) => encodeURIComponent(paramValue(name, params, route)));
}

/** A sample request with each `:name` string replaced by the seeded value `name`. */
function fillSample<T>(value: T, params: Record<string, string>, route: LeakCheckRoute): T {
  if (typeof value === 'string') {
    const param = /^:(\w+)$/.exec(value)?.[1];

    return (param ? paramValue(param, params, route) : value) as T;
  }

  if (Array.isArray(value)) {
    return value.map((item) => fillSample(item, params, route)) as T;
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillSample(item, params, route)])) as T;
  }

  return value;
}

// Only a guard: the first test already fails on any name the seed doesn't give (`findUnknownParams`).
function paramValue(name: string, params: Record<string, string>, route: LeakCheckRoute): string {
  const value = params[name];
  if (value === undefined) {
    throw new Error(`${route.key} (${route.handler}) needs :${name}, which the seed doesn't name: add it to the seed`);
  }

  return value;
}
