import type { EnvVarDefinition } from './env';

/** Variables that more than one app reads. One app's own variables go in its `src/config/env.ts`. */
export const envSchema = {
  API_ROOT_URL: {
    format: 'url',
    boot: { api: 'required', ws: 'checked' },
    description: 'Address of the api. In the worker and ws it can be an internal one: they only call the api with it.',
  },
  /** @deprecated */
  IN_MEMORY_CLUSTER_MODE_ENABLED: {
    deprecated: 'Use IS_IN_MEMORY_CLUSTER_MODE_ENABLED instead.',
    description: 'Old name of IS_IN_MEMORY_CLUSTER_MODE_ENABLED. Self-hosted deployments may still set it.',
  },
  IS_IN_MEMORY_CLUSTER_MODE_ENABLED: {
    type: 'boolean',
    replaces: 'IN_MEMORY_CLUSTER_MODE_ENABLED',
    boot: { api: 'checked', ws: 'checked' },
    description: 'Connects to Redis in cluster mode instead of a standalone instance.',
  },
  REDIS_HOST: {
    boot: {
      api: { when: 'standalone-redis', required: true },
      ws: { when: 'standalone-redis', required: true },
    },
    description: 'Standalone Redis host, for the cache, WebSockets and BullMQ.',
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
