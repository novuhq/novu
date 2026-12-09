import {
  assertQueueBackendConfig,
  createThrowingEnvReporter,
  parseTlsFlagEnvValue,
  requiresStandaloneRedis,
} from '@novu/application-generic';
import { JobTopicNameEnum, QueueBackend, StringifyEnv } from '@novu/shared';
import { bool, CleanedEnv, cleanEnv, makeValidator, num, port, str, url, ValidatorSpec } from 'envalid';

// Accepts the same values the Redis providers parse (true/false, 1/0, yes/no, on/off).
const tlsFlag = makeValidator(parseTlsFlagEnvValue);

export function validateEnv() {
  const env = cleanEnv(process.env, envValidators, { reporter: createThrowingEnvReporter('ws') });

  // Sockets are the only topic this service touches, and they never carry a
  // delay, so no scheduler config is required here.
  assertQueueBackendConfig({ topics: [JobTopicNameEnum.WEB_SOCKETS] });

  return env;
}

export type ValidatedEnv = StringifyEnv<CleanedEnv<typeof envValidators>>;

export const envValidators = {
  JWT_SECRET: str(),
  API_ROOT_URL: url({ default: undefined }),
  MONGO_AUTO_CREATE_INDEXES: bool({ default: false }),
  MONGO_MAX_IDLE_TIME_IN_MS: num({ default: 1000 * 30 }),
  MONGO_MAX_POOL_SIZE: num({ default: 50 }),
  MONGO_MIN_POOL_SIZE: num({ default: 10 }),
  MONGO_URL: str(),
  NODE_ENV: str({ choices: ['dev', 'test', 'production', 'ci', 'local'], default: 'local' }),
  PORT: port(),
  /*
   * Standalone Redis. Cluster mode uses ElastiCache for the socket adapter, and
   * SQS-only does not open the BullMQ Redis (MemoryDB), so REDIS_HOST is not required.
   */
  ...(requiresStandaloneRedis()
    ? {
        REDIS_HOST: str(),
        REDIS_PORT: port(),
      }
    : {
        REDIS_HOST: str({ default: undefined }),
        REDIS_PORT: str({ default: undefined }),
      }),
  REDIS_TLS: tlsFlag({ default: undefined }),
  IS_IN_MEMORY_CLUSTER_MODE_ENABLED: bool({ default: false }),
  REDIS_CLUSTER_SERVICE_HOST: str({ default: undefined }),
  REDIS_CLUSTER_SERVICE_PORT: str({ default: undefined }),
  REDIS_CLUSTER_SERVICE_PORTS: str({ default: undefined }),
  REDIS_CLUSTER_USERNAME: str({ default: undefined }),
  REDIS_CLUSTER_PASSWORD: str({ default: undefined }),
  REDIS_CLUSTER_TLS: str({ default: undefined }),
  REDIS_MASTER_HOST: str({ default: '' }),
  REDIS_MASTER_PORT: str({ default: '' }),
  REDIS_SLAVE_HOST: str({ default: '' }),
  REDIS_SLAVE_PORT: str({ default: '' }),
  /*
   * Opt-in HTTPS listener for enterprise self-hosted. Only presence is checked here:
   * loadNovuTlsConfig does the real validation at boot. Keeping these optional means
   * deployments that never set them validate exactly as they do today.
   */
  NOVU_TLS_ENABLED: bool({ default: false }),
  NOVU_TLS_CERT_BASE64: str({ default: undefined }),
  NOVU_TLS_CERT_FILE: str({ default: undefined }),
  NOVU_TLS_KEY_BASE64: str({ default: undefined }),
  NOVU_TLS_KEY_FILE: str({ default: undefined }),
  NOVU_TLS_KEY_PASSPHRASE: str({ default: undefined }),
  NOVU_TLS_CA_BASE64: str({ default: undefined }),
  NOVU_TLS_CA_FILE: str({ default: undefined }),
  SENTRY_DSN: str({ default: undefined }),
  TZ: str({ default: 'UTC' }),
  WORKER_DEFAULT_CONCURRENCY: num({ default: undefined }),
  WORKER_DEFAULT_LOCK_DURATION: num({ default: undefined }),
  WEB_SOCKET_WORKER_CONCURRENCY: num({ default: undefined }),
  SQS_DEFAULT_CONCURRENCY: num({ default: undefined }),
  SQS_DEFAULT_VISIBILITY_TIMEOUT: num({ default: undefined }),
  SQS_DEFAULT_BATCH_SIZE: num({ default: undefined }),
  SQS_DEFAULT_WAIT_TIME_SECONDS: num({ default: undefined }),
  /*
   * Which backend this service consumes sockets from. `bullmq` and `sqs_bullmq`
   * both run the BullMQ worker; `sqs` drops it.
   */
  QUEUE_BACKEND: str({ choices: Object.values(QueueBackend), default: QueueBackend.BULLMQ }),
  SQS_QUEUE_URL_WEB_SOCKETS: str({ default: undefined }),
  SQS_ENDPOINT: str({ default: undefined }),
  SQS_PAYLOAD_OFFLOAD_BUCKET: str({ default: undefined }),
  SQS_PAYLOAD_SIZE_THRESHOLD: num({ default: undefined }),
  LAUNCH_DARKLY_SDK_KEY: str({ default: undefined }),
} satisfies Record<string, ValidatorSpec<unknown>>;
