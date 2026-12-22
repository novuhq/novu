import { testServer } from '@novu/testing';
import { expect } from 'chai';
import { signInAsAuthor, signInAsOwner, useDataPrivacyEnv } from '../../../../../e2e/data-privacy-hide';
import { type Answer, type Call, callAll, findUnknownParams, isRead, REQUEST_TIMEOUT_MS } from './leak-check-client';
import { LEAK_CHECK_REQUESTS, LEAK_CHECK_SKIPS } from './leak-check-requests';
import { classifyRoutes, type LeakCheckRoute, listMountedRoutes } from './leak-check-routes';
import { MARKERS, type Seed, seedOrganization } from './leak-check-seed';

/** Reads are independent of each other, so a few run at once to keep the run short. */
const READ_CONCURRENCY = 6;
/**
 * Writes run in this order, so a route that deletes seeded records runs after the ones that read or change them; and
 * for each method the deepest paths first, so `/subscribers/:subscriberId/notifications/:notificationId` deletes the
 * notification before `/subscribers/:subscriberId` deletes the subscriber.
 */
const WRITE_ORDER = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** Mounted routes no controller serves, with what mounts them. */
const NOT_CONTROLLER_ROUTES: [RegExp, string][] = [
  [/^GET \/(api|openapi(\.sdk)?)([-./]|$)/, 'the OpenAPI documents and Swagger UI'],
  [/^[A-Z-]+ \/\{\*path\}$/, 'middleware Nest mounts on every path'],
  [/^POST \/clerk\/organization$/, 'the Enterprise auth module’s middleware for Clerk'],
];

/**
 * Hide applies in Production to members who are neither Owners nor Admins, while Data privacy is on. One organization is
 * seeded with a customer value in every place Hide hides, each holding a marker token; then every route an Author can
 * call is called, and no marker may come back. The Owner calls the same GET routes first, to prove the seed reaches them.
 */
describe('Author leak check - every route an Author can call shows no customer value under Hide #novu-v2', function () {
  // Hundreds of calls, each capped at REQUEST_TIMEOUT_MS.
  this.timeout(5 * 60_000);
  useDataPrivacyEnv({
    IS_TRACE_LOGS_ENABLED: 'true',
    IS_CONVERSATIONAL_AGENTS_ENABLED: 'true',
    IS_AGENT_SETUP_ONBOARDING_ENABLED: 'true',
  });

  let seeding: Promise<Seed> | undefined;
  let authorPass: Promise<Call[]> | undefined;
  let seed: Seed;

  // After useDataPrivacyEnv's hook, so the first test seeds with Data privacy on; the others reuse the seed.
  beforeEach(async () => {
    seeding ??= seedOrganization();
    seed = await seeding;
  });

  it('lists every mounted route with the controller method that serves it', () => {
    const { routes, notRebuilt, notMounted } = listMountedRoutes((token) => testServer.getService(token));
    const keys = new Set(routes.map((route) => route.key));

    expect(notMounted, 'routes rebuilt from the controllers that the router does not hold').to.deep.equal([]);
    expect(
      notRebuilt.filter((key) => !NOT_CONTROLLER_ROUTES.some(([pattern]) => pattern.test(key))),
      'mounted routes no controller method accounts for'
    ).to.deep.equal([]);
    expect(
      [...Object.keys(LEAK_CHECK_REQUESTS), ...Object.keys(LEAK_CHECK_SKIPS)].filter((key) => !keys.has(key)),
      'leak-check-requests.ts names routes the API no longer mounts: remove them'
    ).to.deep.equal([]);
    expect(
      Object.keys(LEAK_CHECK_REQUESTS).filter((key) => key in LEAK_CHECK_SKIPS),
      'routes with both a sample request and a skip reason: keep one'
    ).to.deep.equal([]);
    // Here rather than in a pass, where a missing value would stop the calls halfway through.
    const { reads, writes } = listRoutes();
    expect(
      findUnknownParams([...reads, ...writes], seed.params),
      'routes that need a value the seed doesn’t name: add it to the params seedOrganization returns'
    ).to.deep.equal([]);
  });

  it('shows the Owner every seeded value on some GET route, so the seed reaches the routes', async () => {
    await signInAsOwner(seed.session);
    const calls = await callAll(seed, listRoutes().reads, READ_CONCURRENCY);

    const shown = new Set(calls.flatMap(({ answer }) => findMarkers(answer)));
    const unseen = Object.values(MARKERS).filter((marker) => !shown.has(marker));

    expect(unseen, `the seed didn't reach the routes: ${unseen.join(', ')}`).to.deep.equal([]);
  });

  it('shows an Author no seeded value on any route, at any status', async () => {
    authorPass ??= runAuthorPass(seed);
    const calls = await authorPass;

    const leaks = calls.flatMap(({ route, answer }) => {
      const markers = findMarkers(answer);
      const where = `${route.key} (${route.handler}) answered ${answer.status}`;

      return markers.length ? [`${where} with ${markers.join(', ')}: ${excerpt(answer.text, markers[0])}`] : [];
    });

    expect(leaks, 'customer values an Author can see').to.deep.equal([]);
  });

  it('gets an answer it can check from every route that can reach customer data', async () => {
    authorPass ??= runAuthorPass(seed);
    const calls = await authorPass;

    const unproven = calls.flatMap(({ route, answer }) => {
      if (typeof answer.status === 'string') {
        const why = answer.status === 'timeout' ? `didn't answer in ${REQUEST_TIMEOUT_MS} ms` : answer.status;

        return [`${route.key} (${route.handler}) ${why}: add a reason to LEAK_CHECK_SKIPS`];
      }

      // A marked route's successful answer goes through its redactor: it's called for its errors, at any status.
      if (!route.reach || route.marked || isAccepted(route, answer.status)) {
        return [];
      }

      const fix = isRead(route)
        ? 'add a query to LEAK_CHECK_REQUESTS, seed what it reads or add a reason to LEAK_CHECK_SKIPS'
        : 'add a sample request to LEAK_CHECK_REQUESTS or a reason to LEAK_CHECK_SKIPS';

      return [`${route.key} (${route.handler}) answered ${answer.status}: ${fix}`];
    });

    expect(unproven, 'routes that can reach customer data, with no answer that proves they hide it').to.deep.equal([]);
  });
});

/**
 * The routes the test calls: GET routes, all of them, and write routes that can reach customer data. An unmarked write
 * is called to prove its label right; a marked one because its redactor masks only a successful answer, so its errors
 * are checked too. Routes of exempt controllers and skipped routes aren't called.
 */
function listRoutes(): { reads: LeakCheckRoute[]; writes: LeakCheckRoute[] } {
  const routes = classifyRoutes(listMountedRoutes((token) => testServer.getService(token)).routes).filter(
    (route) => !route.exempt && !(route.key in LEAK_CHECK_SKIPS)
  );
  const depth = (route: LeakCheckRoute) => route.path.split('/').length;
  const byWriteOrder = (left: LeakCheckRoute, right: LeakCheckRoute) =>
    WRITE_ORDER.indexOf(left.method) - WRITE_ORDER.indexOf(right.method) || depth(right) - depth(left);

  return {
    reads: routes.filter(isRead),
    writes: routes.filter((route) => !isRead(route) && route.reach).sort(byWriteOrder),
  };
}

/** Every GET route, then the write routes, POST to DELETE, as an Author. */
async function runAuthorPass(seed: Seed): Promise<Call[]> {
  await signInAsAuthor(seed.session);
  const { reads, writes } = listRoutes();

  return [...(await callAll(seed, reads, READ_CONCURRENCY)), ...(await callAll(seed, writes, 1))];
}

/** A read proves itself by answering or refusing; a write also by refusing an Author who may not make it. */
function isAccepted(route: LeakCheckRoute, status: number): boolean {
  const succeeded = status >= 200 && status < 300;

  return isRead(route) ? succeeded || status === 403 : succeeded || status === 401 || status === 403;
}

/** The markers in an answer, case-insensitive. */
function findMarkers(answer: Answer): string[] {
  const text = answer.text.toLowerCase();

  return Object.values(MARKERS).filter((marker) => text.includes(marker));
}

function excerpt(text: string, marker: string): string {
  const at = text.toLowerCase().indexOf(marker);

  return `…${text.slice(Math.max(0, at - 120), at + marker.length + 60)}…`;
}
