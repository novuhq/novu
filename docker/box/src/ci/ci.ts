#!/usr/bin/env node

import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import * as z from 'zod';
import { FLAGS } from '../box/paths.ts';
import { INSTALL_FILES, PATH_PROCESSES } from '../box/processes.ts';
import { type CloudTarget, cloudTarget } from '../cli/cloud.ts';
import { hostBoxes, hubToken } from '../cli/cloud-http.ts';
import { runCommand } from '../node/commands.ts';
import { fetchJson, HttpError } from '../node/http.ts';
import { log, main } from '../node/main.ts';
import { poll } from '../node/poll.ts';
import {
  BoxList,
  BoxState,
  decode,
  fromJson,
  needsBake,
  OidcToken,
  PrunedUsers,
  Pull,
  PullRequestEvent,
  PullText,
  TesterArmyCancelled,
  TesterArmyFullStarted,
  type TesterArmyPullRequest,
  type TesterArmyStart,
  TesterArmyStarted,
} from '../shared/contracts.ts';
import { messageOf } from '../shared/errors.ts';
import {
  BOX_CLI,
  boxFlagsOf,
  boxOrigin,
  CLERK_USERS_LIMIT,
  detached,
  OIDC_AUDIENCE,
  prBox,
  prOfBox,
} from '../shared/names.ts';
import {
  canWrite,
  comment,
  deployed,
  github,
  isDeployed,
  LABEL,
  labeler,
  pullFiles,
  REPO,
  undeployed,
  unlessMissing,
} from './github.ts';

const MAX_BOXES = 50;
// What a box builds and runs: its apps, what they build from, and the root files every Nx build reads. A PR that
// changes none of it (docs, CI, agent rules) gets a box only with the label.
const BOX_PATHS = [
  'apps/api/',
  'apps/worker/',
  'apps/ws/',
  'apps/dashboard/',
  'libs/',
  'packages/',
  'enterprise/',
  ...Object.keys(PATH_PROCESSES),
  ...INSTALL_FILES,
  'package.json',
  'nx.json',
  'tsconfig.json',
];
// A name of their own every run: a deleted box's name keeps its Durable Object, so its location (see
// `Box.introduce`). The cleanup deletes those earlier runs left.
const RUN = process.env.GITHUB_RUN_ID ?? String(Date.now());
const REBAKE_BOX = `base-next-${RUN}`;
const NIGHTLY_BOX = `nightly-${RUN}`;
// With the names runs had before they got their own.
const RUN_BOX = /^(base-next|nightly)(-\d+)?$/;
// Another run's rebake (a refresh of next starts one) is never that long idle: it checks the bake every 10 s.
const RUN_BOX_IDLE_MS = 60 * 60_000;
const APPLY_MINUTES = 20;
const SETTLE_SECONDS = 3 * 60;
// Past a day since base's bake, a nightly rebake was skipped (a refresh that waited replaced it).
const REBAKE_HOURS = 26;
const CLI = 'node docker/box/src/cli/main.ts';
const RUN_URL =
  process.env.GITHUB_RUN_ID && `${process.env.GITHUB_SERVER_URL}/${REPO}/actions/runs/${process.env.GITHUB_RUN_ID}`;
const started = Date.now();
const DEADLINE = started + 55 * 60_000;

class ApplyFailed extends Error {
  readonly log: string;

  constructor(message: string, log: string) {
    super(message);
    this.log = log;
  }
}

let oidc: { readonly value: string; readonly exp: number } | undefined;

async function boxToken(): Promise<string> {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: requestToken = '' } = process.env;
  if (!url) return hubToken();
  if (oidc && oidc.exp - 60 > Date.now() / 1000) return oidc.value;
  const { value } = await fetchJson(`${url}&audience=${OIDC_AUDIENCE}`, OidcToken, {
    headers: { Authorization: `Bearer ${requestToken}` },
  }).catch((error: Error) => {
    if (error instanceof HttpError)
      throw new Error(`the OIDC token request answered ${error.status}; the job needs id-token: write`);
    throw new Error(`the OIDC token request: ${error.message}`);
  });
  const [, payload = ''] = value.split('.');
  const exp = fromJson(z.object({ exp: z.number() })).safeParse(Buffer.from(payload, 'base64url').toString()).data?.exp;
  oidc = { value, exp: exp ?? 0 };

  return value;
}

const target = (box: string) => cloudTarget({ box, token: boxToken, deadline: DEADLINE });

const hostList = async () => (await hostBoxes('boxes', BoxList, { token: boxToken })).boxes;

async function pr(): Promise<number> {
  const event = decode(
    PullRequestEvent,
    fs.readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'),
    'the pull_request event'
  );
  const { action, number, pull_request: pull } = event;
  if (['labeled', 'unlabeled'].includes(action) && event.label?.name !== LABEL) {
    log(`#${number} ${action}: nothing for the box to do`);

    return 0;
  }
  if (action === 'closed') return deleteBox(number, 'the PR was closed');
  const policy = await boxPolicy(number, pull);
  if (!policy.box) return deleteBox(number, policy.why);
  if (policy.box === 'label') {
    const by = await labeler(event);
    if (!(await canWrite(by))) {
      await comment(
        number,
        `🚫 No Novu Box: ${by ? `@${by}` : 'whoever'} added \`${LABEL}\` without write access to ${REPO}. While we battle-test boxes, only Novu members with write access can start one.`
      );

      return 0;
    }
  }

  return applyHead(number, pull);
}

type BoxPolicy = { readonly box: 'auto' | 'label' } | { readonly box: null; readonly why: string };

// A box merges the PR onto next. A PR that gets none on its own gets one with the label.
async function boxPolicy(number: number, pull: Pull): Promise<BoxPolicy> {
  if (pull.state !== 'open') return { box: null, why: `the PR is ${pull.state}` };
  const why = await noAutoBox(number, pull);
  if (!why) return { box: 'auto' };
  if (pull.labels.some((label) => label.name === LABEL)) return { box: 'label' };

  return { box: null, why: `${why}, and it isn't labeled \`${LABEL}\`` };
}

async function noAutoBox(number: number, pull: Pull): Promise<string | null> {
  if (pull.draft) return 'the PR is a draft';
  if (pull.base.ref !== 'next') return `the PR targets ${pull.base.ref}, not next`;
  const files = await pullFiles(number);
  if (!files.some((file) => BOX_PATHS.some((path) => file.startsWith(path))))
    return 'the PR changes nothing a box runs';

  return null;
}

async function deleteBox(number: number, why: string): Promise<number> {
  const box = prBox(number);
  if (!(await hostList()).includes(box)) {
    log(`#${number}: no box, ${why}`);

    return 0;
  }
  await retire(box);
  await target(box).delete();
  await comment(number, `🗑️ Novu Box \`${box}\` deleted: ${why}.`, { onlyUpdate: true });

  return 0;
}

async function applyHead(number: number, pull: PullRequestEvent['pull_request']): Promise<number> {
  const box = prBox(number);
  const { sha } = pull.head;
  // A re-run is a request to apply again.
  if (process.env.GITHUB_RUN_ATTEMPT === '1' && (await isDeployed(box, sha))) {
    log(`#${number}: ${box} runs ${sha.slice(0, 10)} already`);

    return 0;
  }
  const short = sha.slice(0, 10);
  const origin = boxOrigin(box);
  const cloud = target(box);
  const boxRow: Row = ['Box', `[${new URL(origin).host}](${origin}) · [Mailpit](${origin}/mail)`];
  const commitRow: Row = ['Commit', `[\`${short}\`](https://github.com/${REPO}/commit/${sha})`];
  const runLog = RUN_URL ? ` · [log](${RUN_URL})` : '';
  const logRows: Array<Row> = RUN_URL ? [['Log', `[this run](${RUN_URL})`]] : [];
  await comment(number, card('⏳ Novu Box applying', [boxRow, commitRow, ...logRows]));
  try {
    await retire(box);
    if (!(await startOrReach(cloud, box, number))) return 0;
    const plan = await apply(cloud, sha);
    // From the API, not the event: a re-run replays the event, and edits since then count.
    const { title, body } = await github(`/repos/${REPO}/pulls/${number}`, PullText);
    const flags = boxFlagsOf(body);
    // A box that never forced a flag has none to clear: this skips the restart, and boxes on an image older
    // than `box flag`. Any other failure fails the job, so TesterArmy never tests flags the PR didn't ask for.
    if (flags.length || (await cloud.runOutput(['sh', '-c', `test -e ${FLAGS} && echo forced || true`])) === 'forced')
      log(await cloud.boxOutput(['flag', '--only', ...flags]));
    const flagRows: Array<Row> = flags.length ? [['Flags', flags.map((key) => `\`${key}\``).join(', ')]] : [];
    const report = await cloud.settled(Math.min(SETTLE_SECONDS, (DEADLINE - Date.now()) / 1000));
    const took = duration(Math.round((Date.now() - started) / 1000));
    const problems = report?.ok ? [] : (report?.problems ?? ['the box gave no doctor report']);
    // No report: the box didn't answer the doctor, so it wouldn't answer for its logs either.
    if (report && !report.ok)
      await cloud
        .box(['logs', '--errors', '--tail', '100'])
        .catch((error: unknown) => log(`WARN: the box's logs: ${messageOf(error)}`));
    // A box that's ready stays ready when TesterArmy doesn't start. When it does, its own checks report on the PR.
    const testerArmy = problems.length
      ? []
      : await startTesterArmy(box, {
          number,
          title,
          ...(body && { description: body.slice(0, 65_536) }),
          baseBranch: pull.base.ref,
          headBranch: pull.head.ref,
          commitSha: sha,
        }).then(
          () => [],
          (error: unknown) => {
            log(`WARN: starting TesterArmy: ${messageOf(error)}`);
            const [first = ''] = messageOf(error).split('\n');

            return [['TesterArmy', `⚠️ didn't start: ${cell(first.slice(0, 300))}`] as Row];
          }
        );
    await comment(
      number,
      card(
        problems.length ? "⚠️ Novu Box isn't healthy" : '✅ Novu Box ready',
        [boxRow, commitRow, ...flagRows, ['Took', `${took}${runLog}`], ...testerArmy],
        [
          ...(problems.length
            ? [`**Problems** (\`${CLI} doctor --box ${box}\`):`, ...problems.map((problem) => `- ${problem}`), '']
            : []),
          '<details><summary>Sign-in, what was rebuilt, how this box works</summary>',
          '',
          `- **Sign in** as \`agent@novu.co\` with the Novu Box seed password from the password manager, or sign up with your own \`@novu.co\` address.`,
          `- **Rebuilt:** ${plan.replace(/^plan: /, '')}.`,
          `- Every push applies the new head here. The box sleeps after an hour without requests and wakes on the next one (about 40 s). Closing the PR or turning it back into a draft deletes it, unless it's labeled \`${LABEL}\`.`,
          `- **Logs:** \`${CLI} logs --box ${box}\``,
          '',
          '</details>',
        ]
      )
    );
    if (!problems.length)
      await deployed({ box, sha, url: origin, logUrl: RUN_URL }).catch((error: unknown) =>
        log(`WARN: the GitHub deployment: ${messageOf(error)}`)
      );

    return 0;
  } catch (error) {
    const message = messageOf(error);
    log(`ERROR: ${message}`);
    const [first = ''] = message.split('\n');
    await comment(
      number,
      card(
        '❌ Novu Box failed',
        [commitRow, ['Error', cell(first.slice(0, 400))], ...logRows],
        error instanceof ApplyFailed ? [`The apply's log: \`${CLI} exec --box ${box} -- cat ${error.log}\``] : []
      )
    );

    return 1;
  }
}

type Row = readonly [string, string];

// Like Netlify's and Vercel's PR comments: a heading, a short table of links, everything else below it.
function card(heading: string, rows: ReadonlyArray<Row>, below: ReadonlyArray<string> = []): string {
  return [
    `### ${heading}`,
    '',
    '| | |',
    '|:--|:--|',
    ...rows.map(([name, value]) => `| ${name} | ${value} |`),
    ...(below.length ? ['', ...below] : []),
  ].join('\n');
}

function cell(text: string): string {
  return text.replaceAll('|', '\\|');
}

function duration(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

// The apply restarts the API, so the box only has to answer before it.
async function startOrReach(cloud: CloudTarget, box: string, number: number): Promise<boolean> {
  const current = await cloud.state();
  if (!current || needsBake(current)) {
    const others = (await hostList()).filter((name) => prOfBox(name) && name !== box);
    if (others.length >= MAX_BOXES) {
      await comment(
        number,
        `⏸️ No Novu Box: ${others.length} PR boxes exist, and ${MAX_BOXES} is the most at once. Once one is deleted (its PR closed or turned into a draft), push again or add \`${LABEL}\` here.`
      );

      return false;
    }
  }
  await cloud.up({ fromBase: true, reachable: true });
  const stopped = await cloud.boxOutput(['stop-apply']);
  if (stopped) log(stopped);

  return true;
}

// TesterArmy reports results on the PR itself, as checks and a comment.
async function startTesterArmy(box: string, pullRequest: TesterArmyPullRequest): Promise<void> {
  const start: TesterArmyStart = { pullRequest };
  const { exploration, groups, signUpUsersDeleted } = await hostBoxes(`testerarmy/${box}`, TesterArmyStarted, {
    method: 'POST',
    body: JSON.stringify(start),
    token: boxToken,
  });
  if (signUpUsersDeleted.length) log(`deleted throwaway Clerk users: ${signUpUsersDeleted.join(', ')}`);
  const suites = [
    exploration.status === 'skipped' ? 'exploration (skipped)' : 'exploration',
    ...groups.map((group) => `${group.name} (${group.runs} runs)`),
  ];
  log(`TesterArmy started on ${box}: ${suites.join(', ')}`);
}

// Before the box applies another head or is deleted: TesterArmy's runs on the earlier head are pointless now, and
// they'd test the box while it applies; its deployment would link a box that's changing or gone. Never fails the job.
async function retire(box: string): Promise<void> {
  try {
    const { cancelled } = await hostBoxes(`testerarmy/${box}`, TesterArmyCancelled, {
      method: 'DELETE',
      token: boxToken,
    });
    if (cancelled.length) log(`cancelled ${cancelled.length} TesterArmy runs of an earlier head`);
  } catch (error) {
    log(`WARN: cancelling TesterArmy's runs: ${messageOf(error)}`);
  }
  await undeployed(box).catch((error: unknown) => log(`WARN: the GitHub deployment: ${messageOf(error)}`));
}

async function apply(cloud: CloudTarget, sha: string, { baseline = false } = {}): Promise<string> {
  const file = `/data/logs/apply-${sha.slice(0, 12)}.log`;
  log(`applying ${sha}; the box logs it to ${file}`);
  await cloud.runOutput(detached([...BOX_CLI, 'apply', sha, ...(baseline ? ['--baseline'] : [])], file), {
    github: true,
  });
  const deadline = Math.min(Date.now() + APPLY_MINUTES * 60_000, DEADLINE);
  let lastSeen = Date.now();
  const applying = async () => {
    try {
      const [stateLine = '', ...last] = (
        await cloud.runOutput(['sh', '-c', `${BOX_CLI.join(' ')} state && tail -n 1 "$0"`, file])
      ).split('\n');
      lastSeen = Date.now();
      const still = decode(BoxState, stateLine, '`box state`').lock?.command === 'apply';
      if (still) log(`still applying: ${last.join(' ').slice(0, 200)}`);

      return still;
    } catch (error) {
      if (Date.now() - lastSeen <= 3 * 60_000) return true;
      throw new ApplyFailed(`the box stopped answering: ${messageOf(error)}`, file);
    }
  };
  await sleep(10_000);
  await poll(async () => !(await applying()), {
    timeoutMs: deadline - Date.now(),
    everyMs: 10_000,
    orElse: () => {
      throw new ApplyFailed(
        deadline === DEADLINE
          ? "the job's time ran out during the apply"
          : `the apply runs for over ${APPLY_MINUTES} minutes`,
        file
      );
    },
  });
  const output = await cloud.runOutput(['cat', file]);
  console.log(output);
  const { baked, applied, applying: unfinished } = await cloud.boxState();
  if ((baseline ? baked?.sha : applied?.head) !== sha || unfinished)
    throw new ApplyFailed(
      output.match(/ERROR: .*$/gm)?.at(-1) ?? `the apply ended without applying ${sha.slice(0, 10)}`,
      file
    );

  return output.match(/plan: .*$/gm)?.at(-1) ?? 'plan: nothing';
}

async function cleanup(): Promise<number> {
  const boxes = await hostList();
  let failed = await cleanupRunBoxes(boxes);
  for (const box of boxes) {
    const number = prOfBox(box);
    if (!number) continue;
    try {
      const pull = await github(`/repos/${REPO}/pulls/${number}`, Pull).catch(unlessMissing);
      const policy: BoxPolicy = pull ? await boxPolicy(number, pull) : { box: null, why: 'the PR is missing' };
      if (policy.box) continue;
      log(`${box}: ${policy.why}`);
      await retire(box);
      await target(box).delete();
      if (pull)
        await comment(number, `🗑️ Novu Box \`${box}\` deleted by the nightly cleanup: ${policy.why}.`, {
          onlyUpdate: true,
        });
    } catch (error) {
      log(`ERROR: ${box}: ${messageOf(error)}`);
      failed++;
    }
  }
  if (!(await cleanupUsers())) failed++;

  return failed ? 1 : 0;
}

// After the boxes, so the users of those just deleted go too. Fails the job while there's still time: at 100 users
// Clerk refuses every sign-up, on every box.
async function cleanupUsers(): Promise<boolean> {
  try {
    const { pruned, total } = await hostBoxes('users', PrunedUsers, { method: 'DELETE', token: boxToken });
    log(`${total} Clerk users left; deleted ${pruned.length ? pruned.join(', ') : 'none'}`);
    if (total < CLERK_USERS_LIMIT) return true;
    log(
      `ERROR: Clerk has ${total} users, over ${CLERK_USERS_LIMIT - 1}, that the cleanup may not delete; remove some in its dashboard`
    );
  } catch (error) {
    log(`ERROR: Clerk's users: ${messageOf(error)}`);
  }

  return false;
}

// Last night's full-suite box, and a rebake box a cancelled run left; never this run's, which may not answer yet.
async function cleanupRunBoxes(boxes: ReadonlyArray<string>): Promise<number> {
  let failed = 0;
  for (const box of boxes.filter((name) => RUN_BOX.test(name) && name !== REBAKE_BOX && name !== NIGHTLY_BOX)) {
    try {
      const current = await target(box).state();
      const idle = Date.now() - (current ? Date.parse(current.lastActivity) : 0);
      if (idle < RUN_BOX_IDLE_MS) continue;
      log(`${box}: left by an earlier run, idle for ${Math.round(idle / 60_000)} minutes`);
      await target(box).delete();
    } catch (error) {
      log(`ERROR: ${box}: ${messageOf(error)}`);
      failed++;
    }
  }

  return failed;
}

// Bakes next in a box of its own and saves it, then base takes over that snapshot: a new snapshot chain, younger than
// Cloudflare's 30 days, so the refreshes' deltas don't pile up forever. Until the new snapshot is saved, base keeps
// its own, and a failed bake leaves it.
async function rebake(): Promise<number> {
  const baking = target(REBAKE_BOX);
  try {
    await baking.delete();
    await baking.up({ ref: 'next' });
    if ((await baking.down()) !== 0) throw new Error(`${baking.name} stopped without a new snapshot`);
    const snapshot = (await baking.state())?.snapshot?.id;
    if (!snapshot) throw new Error(`${baking.name} has no snapshot`);
    await target('base').adopt(snapshot);
  } finally {
    await baking.delete().catch((error: unknown) => log(`WARN: deleting ${baking.name}: ${messageOf(error)}`));
  }

  return 0;
}

// Puts next's head on base and saves it, so a new PR box starts from it and builds only its own changes. A failed
// apply stops base without a save, so it keeps its last snapshot, and the next push tries again; a half-applied
// base would be saved by its idle sleep, and every new PR box would start from that.
async function refresh(): Promise<number> {
  const base = target('base');
  const { sha } = await github(`/repos/${REPO}/commits/next`, z.object({ sha: z.string() }));
  try {
    await base.readyFor({ reachable: true });
  } catch (error) {
    return rebakeBecause(`${base.name} doesn't wake: ${messageOf(error)}`);
  }
  let tooOld: string | null = null;
  try {
    const { baked, applied, applying } = await base.boxState();
    if (!baked) throw new Error(`${base.name} isn't baked`);
    const hours = (Date.now() - Date.parse(baked.at)) / 3_600_000;
    tooOld = hours > REBAKE_HOURS ? `${base.name} was baked ${Math.round(hours)} hours ago` : null;
    if (!tooOld) {
      if (baked.sha === sha && !applied && !applying) {
        log(`${base.name} is on next's head ${sha.slice(0, 10)} already`);
        await base.discard();

        return 0;
      }
      log(await apply(base, sha, { baseline: true }));

      return await base.down();
    }
  } catch (error) {
    log(`ERROR: refreshing ${base.name} failed, so it keeps its last snapshot: ${messageOf(error)}`);
    await base.discard();

    return 1;
  }
  await base.discard();

  return rebakeBecause(tooOld);
}

// The full TesterArmy suite on a fresh copy of base: the tests' data never lands in base; the next cleanup deletes it.
// TesterArmy posts the results to Slack; its runs carry the commit they're for.
async function full(): Promise<number> {
  const box = target(NIGHTLY_BOX);
  await box.delete();
  await box.up({ fromBase: true });
  const { baked, applied } = await box.boxState();
  const commitSha = applied?.head ?? baked?.sha;
  log(`${NIGHTLY_BOX} runs next at ${commitSha ?? 'an unknown commit'}`);
  const start: TesterArmyStart = { suite: 'full', ...(commitSha && { commitSha }) };
  const { groups, signUpUsersDeleted } = await hostBoxes(`testerarmy/${NIGHTLY_BOX}`, TesterArmyFullStarted, {
    method: 'POST',
    body: JSON.stringify(start),
    token: boxToken,
  });
  if (signUpUsersDeleted.length) log(`deleted throwaway Clerk users: ${signUpUsersDeleted.join(', ')}`);
  for (const group of groups) log(`TesterArmy started ${group.name} (${group.runs} runs)`);

  return 0;
}

function rebakeBecause(why: string): Promise<number> {
  log(`${why}: baking base again instead`);

  return rebake();
}

await main('ci', () =>
  runCommand('ci', {
    pr: {
      usage: '',
      help: "the pull_request event in GITHUB_EVENT_PATH: start or update the PR's box pr-<number>,\nor delete it; one sticky PR comment says how it went",
      run: pr,
    },
    cleanup: {
      usage: '',
      help: 'delete pr-* boxes whose PR is closed or no longer gets a box, and base-next-* and nightly-* boxes\nof earlier runs idle for an hour, then expired throwaway Clerk users',
      run: cleanup,
    },
    rebake: { usage: '', help: 'bake base again from next and save it to its snapshot (a new chain)', run: rebake },
    refresh: { usage: '', help: "put next's head on base (merges onto it from then on) and save it", run: refresh },
    full: {
      usage: '',
      help: 'start box nightly-<run id> from base and the Full TesterArmy groups on it',
      run: full,
    },
  })
);
