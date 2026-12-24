export const BOX = process.env.BOX_HOME ?? '/opt/box';
export const DATA = '/data';
export const REPO = `${DATA}/novu`;
export const NX = 'node_modules/.bin/nx';
export const BAKED = `${DATA}/.baked.json`;
export const APPLIED = `${DATA}/.applied.json`;
export const APPLYING = `${DATA}/.applying.json`;
export const MIGRATED = `${DATA}/.migrated`;
export const FLAGS = `${DATA}/flags.json`;
// The flags the API, worker and dashboard last restarted with; `box flag` restarts them until it matches FLAGS.
export const FLAGS_APPLIED = `${DATA}/.flags-applied.json`;
export const RUN = `${DATA}/run`;
export const LOCK = `${RUN}/box.lock`;
export const PC_SOCKET = `${RUN}/process-compose.sock`;
export const PC_LOG = `${DATA}/logs/process-compose.log`;
export const DEPLOY = `${DATA}/deploy`;
export const BULLMQ_PRO = `${DATA}/bullmq-pro`;
export const REDIS_TLS = `${DATA}/redis/tls`;
export const REDIS_PORTS = [7000, 7001, 7002] as const;
export const MAIL_HOST = 'mail.box.internal';
export const SINK_URL = 'http://sink.box.internal:8026';
export const BRIDGE_URL = 'http://bridge.box.internal:4000/api/novu';
export const BRIDGE_SECRET = `${DATA}/bridge/secret-key`;
// Per-box key for encrypting integration credentials at rest. Created once (at bake) and reused, so the
// seeded data stays decryptable across restarts; see `prepareRuntime` in lifecycle.ts.
export const STORE_ENCRYPTION_KEY_FILE = `${DATA}/store/encryption-key`;
// The socket worker's wrangler secrets (per-boot JWT_SECRET and INTERNAL_API_KEY). The socket process writes this
// file from its environment at start (image/process-compose.yaml), and `quiesce` removes it before every snapshot,
// so no per-box signing secret is ever saved into a sleep snapshot or the baked `base`.
export const SOCKET_DEV_VARS = `${REPO}/enterprise/workers/socket/.dev.vars`;
export const BRIDGE_APP_ID = `${DATA}/bridge/app-id`;
export const BRIDGE_SUBSCRIBER_ID = `${DATA}/bridge/subscriber-id`;
export const MANAGED_AGENT = 'box-managed';
export const REPO_URL = process.env.BOX_REPO_URL ?? 'https://github.com/novuhq/novu.git';
export const API = 'http://127.0.0.1:3000';
export const API_HEALTH = `${API}/v1/health-check`;
export const WORKER_HEALTH = 'http://127.0.0.1:3004/v1/health-check';
