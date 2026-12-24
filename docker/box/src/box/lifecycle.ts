import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { dirname } from 'node:path';
import { log } from '../node/main.ts';
import * as proc from '../node/process.ts';
import { type Baked, PackageJson } from '../shared/contracts.ts';
import { messageOf } from '../shared/errors.ts';
import { seedBridge, seedManagedAgent, syncBridge } from './bridge.ts';
import { build, buildBridge, deployApp, dropNxCache, pnpmInstall, prepareDashboard } from './build.ts';
import { fetchRef, gitWithToken } from './git.ts';
import { lockHolder, withLock } from './lock.ts';
import {
  API_HEALTH,
  BAKED,
  BOX,
  BRIDGE_SECRET,
  BRIDGE_URL,
  BULLMQ_PRO,
  DATA,
  LOCK,
  MAIL_HOST,
  PC_SOCKET,
  REDIS_PORTS,
  REDIS_TLS,
  REPO,
  REPO_URL,
  RUN,
  SINK_URL,
  STORE_ENCRYPTION_KEY_FILE,
  WORKER_HEALTH,
} from './paths.ts';
import { DEPLOYED_APPS, PROJECT_PROCESSES } from './processes.ts';
import { allSettled, appendTiming, output, readJson, run, step, vars, waitForHttp } from './runtime.ts';
import { seedChannels, seedTeamTier } from './seed.ts';
import { seedClerk } from './seed-org.ts';
import { SOCKET } from './supervisor.ts';

export async function bake(ref: string, token: string | undefined, thenStart: boolean): Promise<number | undefined> {
  if (fs.existsSync(BAKED)) throw new Error(`${BAKED} exists; bake into an empty /data`);
  ownRoot();
  await withLock('bake', () => bakeLocked(ref, token));

  return thenStart ? start() : undefined;
}

async function bakeLocked(ref: string, token: string | undefined): Promise<void> {
  const sha = await step('clone', async () => {
    fs.mkdirSync(DATA, { recursive: true });
    if (!fs.existsSync(`${REPO}/.git`))
      await run('git', ['clone', '--filter=blob:none', '--no-checkout', REPO_URL, REPO], { cwd: DATA });
    const sha = await fetchRef(ref);
    await run('git', ['checkout', '--force', '--detach', sha]);

    return sha;
  });
  await step('enterprise submodule', () =>
    gitWithToken(token, ['submodule', 'update', '--init', '--depth', '1', '.source'])
  );
  await step('pnpm install', pnpmInstall);
  if (vars.BULL_MQ_PRO_NPM_TOKEN) await step('bullmq pro', installBullMqPro);
  else log('WARN: no BULL_MQ_PRO_NPM_TOKEN; the box runs open-source BullMQ without NOVU_MANAGED_SERVICE');
  await step('build', () => build(Object.keys(PROJECT_PROCESSES)));
  await step('build bridge', buildBridge);
  await step('deploy api worker', () => allSettled(Object.keys(DEPLOYED_APPS).map((name) => deployApp(name))));
  await prepareRuntime();

  const supervisor = startSupervisor();
  try {
    await step('first boot', () => waitForHttp(API_HEALTH, 300));
    const userToken = await step('seed Clerk user and org', seedClerk);
    await step('seed email (Mailpit), SMS, push and chat (sink)', () => seedChannels(userToken));
    await step('seed bridge app (framework)', () => seedBridge(userToken));
    await step('seed Team tier (Stripe)', () => seedTeamTier(userToken));
  } finally {
    await step('shutdown', supervisor.stop);
  }
  await step('drop the nx cache', dropNxCache);

  const baked: Baked = { ref, sha, at: new Date().toISOString() };
  fs.writeFileSync(BAKED, JSON.stringify(baked, null, 2));
  log(`baked ${ref} at ${sha}`);
}

function startSupervisor(): { exited: Promise<number>; stop: () => Promise<void> } {
  const stopper = new AbortController();
  const args = ['up', '--tui=false', '--keep-project', '--config', `${BOX}/process-compose.yaml`, ...SOCKET];
  const exited = proc.exitCode('process-compose', args, {
    cwd: RUN,
    env: { ...vars },
    stdio: 'inherit',
    graceMs: 200_000,
    signal: stopper.signal,
  });

  return {
    exited,
    stop: async () => {
      stopper.abort();
      await exited.catch(() => {});
    },
  };
}

// .npmrc-cloud references ${BULL_MQ_PRO_NPM_TOKEN}, so the token itself never reaches the disk.
async function installBullMqPro(): Promise<void> {
  const pkg = readJson(`${REPO}/libs/application-generic/package.json`, PackageJson);
  const version = pkg?.optionalDependencies?.['@taskforcesh/bullmq-pro'];
  if (!version) throw new Error("libs/application-generic doesn't name a @taskforcesh/bullmq-pro version");
  fs.rmSync(BULLMQ_PRO, { recursive: true, force: true });
  fs.mkdirSync(BULLMQ_PRO, { recursive: true });
  fs.copyFileSync(`${REPO}/.npmrc-cloud`, `${BULLMQ_PRO}/.npmrc`);
  await run('npm', ['init', '-y'], { cwd: BULLMQ_PRO, stdio: 'ignore' });
  await run('npm', ['install', '--no-fund', '--no-audit', `@taskforcesh/bullmq-pro@${version}`], { cwd: BULLMQ_PRO });
  vars.NOVU_MANAGED_SERVICE = 'true';
}

async function ensureRedisTls(): Promise<void> {
  if (fs.existsSync(`${REDIS_TLS}/box.crt`)) return;
  fs.mkdirSync(REDIS_TLS, { recursive: true });
  const subject = '-subj /CN=localhost -addext subjectAltName=IP:127.0.0.1,DNS:localhost';
  await run(
    'openssl',
    `req -x509 -newkey rsa:2048 -nodes -days 3650 ${subject} -keyout box.key -out box.crt`.split(' '),
    {
      cwd: REDIS_TLS,
      stdio: 'ignore',
    }
  );
}

async function prepareRuntime(): Promise<void> {
  const dirs = [
    'logs',
    'run',
    'mongo',
    ...REDIS_PORTS.map((port) => `redis/${port}`),
    'clickhouse',
    's3',
    'sqs',
    'mail',
  ];
  for (const dir of [...dirs, 'pnpm-store']) fs.mkdirSync(`${DATA}/${dir}`, { recursive: true });

  const pm2Homes = fs
    .readdirSync(RUN)
    .filter((name) => name.startsWith('pm2-'))
    .map((name) => `${RUN}/${name}`);
  const ownLock = lockHolder()?.pid === process.pid;
  const stale = [`${DATA}/mongo/mongod.lock`, `${DATA}/clickhouse/status`, `${REPO}/.git/index.lock`, PC_SOCKET];
  for (const file of [...stale, ...(ownLock ? [] : [LOCK]), ...pm2Homes])
    fs.rmSync(file, { recursive: true, force: true });

  await ensureRedisTls();
  const bundle = `${RUN}/ca-bundle.pem`;
  const platformCa = process.env.NODE_EXTRA_CA_CERTS;
  fs.writeFileSync(
    bundle,
    [
      fs.readFileSync(`${REDIS_TLS}/box.crt`, 'utf8'),
      platformCa && fs.existsSync(platformCa) ? fs.readFileSync(platformCa, 'utf8') : '',
    ].join('\n')
  );
  vars.NODE_EXTRA_CA_CERTS = bundle;

  vars.AWS_ACCESS_KEY_ID = randomBytes(10).toString('hex');
  vars.AWS_SECRET_ACCESS_KEY = randomBytes(20).toString('hex');

  // Per-box signing secrets, replacing the shared placeholders committed in box.env. Regenerated on
  // every boot and kept only in this process environment, so no two boxes — and no two boots of one box —
  // share them. The socket worker needs JWT_SECRET and INTERNAL_API_KEY in a wrangler `.dev.vars`; its own
  // process writes that file from the environment at start (image/process-compose.yaml) and `quiesce` removes
  // it before every snapshot, so no boot secret is ever saved into a sleep snapshot or the baked `base`. They
  // sign only transient things (subscriber sessions via JWT_SECRET, the internal socket call via
  // INTERNAL_SERVICES_API_KEY), so a fresh value each boot costs nothing but invalidating live sessions.
  vars.JWT_SECRET = randomBytes(32).toString('hex');
  vars.INTERNAL_SERVICES_API_KEY = randomBytes(32).toString('hex');
  vars.NOVU_SECRET_KEY = randomBytes(32).toString('hex');

  // STORE_ENCRYPTION_KEY encrypts integration credentials at rest (application-generic's cipher.ts), so
  // unlike the above it must stay constant from bake through every start or the seeded data stops
  // decrypting. Generated once and persisted under /data; it rides along in the baked snapshot, so boxes
  // cloned from one `base` share it — acceptable because in a box it only guards the seeded local
  // Mailpit/sink credentials, never a real secret. It must be exactly 32 chars (AES-256 key).
  vars.STORE_ENCRYPTION_KEY = persistedSecret(STORE_ENCRYPTION_KEY_FILE, 16);

  // The signing secret of `stripe listen` (the `stripe` process) for this key; Stripe returns the same one every time.
  vars.STRIPE_CONNECT_SECRET = await output('stripe', ['listen', '--print-secret', '--skip-update']);

  await addHosts();
  prepareDashboard();

  // The socket worker's .dev.vars (JWT_SECRET, INTERNAL_API_KEY) is written by the socket process itself from its
  // environment at start, so the per-boot secrets are never placed on disk here and are removed before every
  // snapshot (see quiesce). THALAMUS_CF_API_KEY is a committed shared secret, not a per-boot one, so it is written
  // here as before.
  fs.writeFileSync(`${REPO}/enterprise/workers/thalamus-observer/.dev.vars`, `API_KEY=${vars.THALAMUS_CF_API_KEY}\n`);
}

// A hex secret of `bytes` random bytes kept in `file` (0600). Created on first use and reused after, so the
// value is stable for the life of a box's /data while never appearing in the repo.
function persistedSecret(file: string, bytes: number): string {
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  fs.mkdirSync(dirname(file), { recursive: true });
  const secret = randomBytes(bytes).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });

  return secret;
}

// The SSRF guards reject localhost and literal private IPs, so Mailpit, the sink and the bridge app are
// reached by names in NOVU_SAFE_OUTBOUND_ALLOW. Cloudflare mounts /etc/hosts read-only, so there a writable copy
// is bound over it (the container has CAP_SYS_ADMIN); the mount lasts until the container stops.
async function addHosts(): Promise<void> {
  const hosts = fs.readFileSync('/etc/hosts', 'utf8');
  const missing = [MAIL_HOST, new URL(SINK_URL).hostname, new URL(BRIDGE_URL).hostname].filter(
    (host) => !hosts.includes(` ${host}`)
  );
  if (!missing.length) return;
  const lines = missing.map((host) => `127.0.0.1 ${host}\n`).join('');
  try {
    fs.appendFileSync('/etc/hosts', lines);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EROFS')) throw error;
    fs.writeFileSync(`${RUN}/hosts`, hosts + lines);
    await run('mount', ['--bind', `${RUN}/hosts`, '/etc/hosts']);
  }
}

// The container starts with `/` owned by another uid, not root as in the image. @swc/core 1.16 won't load its native
// binding under a directory another user can replace, so `nest build` and the Mocha loader fail until root owns `/`.
function ownRoot(): void {
  if (fs.statSync('/').uid !== 0) fs.chownSync('/', 0, 0);
}

export async function start(): Promise<number> {
  if (!fs.existsSync(BAKED)) throw new Error('No golden data in /data. Run `box bake` first.');
  ownRoot();
  const started = Date.now();
  await prepareRuntime();
  const supervisor = startSupervisor();
  const exited = new AbortController();
  supervisor.exited.finally(() => exited.abort()).catch(() => {});
  try {
    await waitForHttp(API_HEALTH, 600, exited.signal);
    await waitForHttp(WORKER_HEALTH, 600, exited.signal);
  } catch (error) {
    if (exited.signal.aborted) return supervisor.exited;
    log(`WARN: ${messageOf(error)}; the box keeps running`);

    return supervisor.exited;
  }
  const seconds = (Date.now() - started) / 1000;
  appendTiming('api+worker healthy', seconds, 'start');
  log(`box ready in ${seconds.toFixed(1)}s`);
  if (fs.existsSync(BRIDGE_SECRET))
    await syncBridge().catch((error) => log(`WARN: bridge sync failed: ${error.message}`));
  if (vars.NOVU_MANAGED_CLAUDE_API_KEY)
    await seedManagedAgent().catch((error) => log(`WARN: managed agent seed failed: ${error.message}`));

  return supervisor.exited;
}
