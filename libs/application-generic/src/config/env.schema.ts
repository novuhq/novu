import type { EnvVarDefinition } from './env';

/**
 * Environment variables that application-generic or more than one app reads. A variable only one app
 * needs goes in that app's `src/config/env.ts`. How to declare, check and rename one: AGENTS.md.
 *
 * Variables that aren't declared yet are still read from `process.env` and checked in each app's
 * `config/env.validators.ts`.
 */
export const envSchema = {
  /** @deprecated Use IS_IN_MEMORY_CLUSTER_MODE_ENABLED. */
  IN_MEMORY_CLUSTER_MODE_ENABLED: {
    type: 'boolean',
    deprecated: 'Use IS_IN_MEMORY_CLUSTER_MODE_ENABLED instead.',
    description: 'Old name of IS_IN_MEMORY_CLUSTER_MODE_ENABLED. "true" still turns cluster mode on.',
  },
  IS_IN_MEMORY_CLUSTER_MODE_ENABLED: {
    type: 'boolean',
    replaces: 'IN_MEMORY_CLUSTER_MODE_ENABLED',
    boot: { api: 'checked', ws: 'checked' },
    description: 'Connects to Redis in cluster mode (ElastiCache, MemoryDB or Azure) instead of a standalone instance.',
  },
  REDIS_HOST: {
    boot: {
      api: { when: 'standalone-redis', required: true },
      ws: { when: 'standalone-redis', required: true },
    },
    description:
      'Standalone Redis host, for the cache, WebSockets and BullMQ. Not needed in cluster mode without BullMQ.',
  },
  REDIS_PORT: {
    format: 'port',
    boot: {
      api: { when: 'standalone-redis', required: true },
      ws: { when: 'standalone-redis', required: true },
    },
    description: 'Standalone Redis port.',
  },
} satisfies Record<string, EnvVarDefinition>;
