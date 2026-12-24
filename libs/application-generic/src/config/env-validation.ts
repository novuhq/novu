import { bool, port, str, url, type ValidatorSpec } from 'envalid';
import type { EnvBootRule, EnvCondition, EnvSchema, EnvService, EnvVarDefinition } from './env';
import { requiresStandaloneRedis } from './queue-backend';

const ENV_CONDITIONS: Record<EnvCondition, () => boolean> = {
  'standalone-redis': requiresStandaloneRedis,
};

function validatorSpecOf(definition: EnvVarDefinition): ValidatorSpec<unknown> {
  switch (definition.format ?? definition.type) {
    case 'boolean':
      return bool();
    case 'port':
      return port();
    case 'url':
      return url();
    default:
      return str();
  }
}

function isRequired(rule: EnvBootRule): boolean {
  return typeof rule === 'string' ? rule === 'required' : Boolean(rule.required);
}

/**
 * The envalid checks for `service`, built from the `boot` rules in `schema`. Call it at boot, when the
 * environment is complete: the conditions read it.
 */
export function buildBootValidators(service: EnvService, schema: EnvSchema): Record<string, ValidatorSpec<unknown>> {
  const validators: Record<string, ValidatorSpec<unknown>> = {};

  for (const [name, definition] of Object.entries(schema)) {
    const rule = definition.boot?.[service];

    if (!rule || (typeof rule === 'object' && !ENV_CONDITIONS[rule.when]())) {
      continue;
    }

    const spec = validatorSpecOf(definition);

    // envalid treats a spec with a `default` key, even `undefined`, as optional.
    validators[name] = isRequired(rule) ? spec : { ...spec, default: undefined };
  }

  return validators;
}
