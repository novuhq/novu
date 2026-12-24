import type { EnvVarDefinition } from './env';

/**
 * Environment variables that application-generic or more than one app reads. A variable only one app
 * needs goes in that app's `src/config/env.ts`. How to declare, check and rename one: AGENTS.md.
 *
 * Variables that aren't declared yet are still read from `process.env` and checked in each app's
 * `config/env.validators.ts`.
 */
export const envSchema = {} satisfies Record<string, EnvVarDefinition>;
