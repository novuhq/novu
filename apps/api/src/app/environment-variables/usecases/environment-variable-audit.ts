import { decryptSecret } from '@novu/application-generic';
import { EnvironmentRepository, EnvironmentVariableEntity } from '@novu/dal';
import { AuditResourceTypeEnum, IAuditEventResource } from '@novu/shared';

type AuditedVariable = Pick<EnvironmentVariableEntity, 'key' | 'type' | 'isSecret' | 'values'>;

/** A variable in the audit log, named by its key. */
export function environmentVariableResource(variable: { _id: string; key: string }): IAuditEventResource {
  return {
    type: AuditResourceTypeEnum.ENVIRONMENT_VARIABLE,
    id: variable._id,
    identifier: variable.key,
    name: variable.key,
  };
}

/**
 * What the audit log keeps of a variable update. The values are decrypted, since each save encrypts them anew, and kept
 * by environment id, so adding, changing or removing an environment's value is one change, `values.<environmentId>`.
 * The names of the environments whose value changed go in `details.environments`, apart from the changes, so the
 * dashboard can name them. A secret variable's values are secret fields: the event shows only that each one changed.
 */
export function environmentVariableUpdate(
  before: AuditedVariable,
  after: AuditedVariable,
  environmentNames: Map<string, string>
) {
  const beforeValues = valuesOf(before);
  const afterValues = valuesOf(after);
  const environmentIds = [...new Set([...Object.keys(beforeValues), ...Object.keys(afterValues)])];
  const changedIds = environmentIds.filter((id) => beforeValues[id] !== afterValues[id]);

  return {
    before: { key: before.key, type: before.type, isSecret: before.isSecret, values: beforeValues },
    after: { key: after.key, type: after.type, isSecret: after.isSecret, values: afterValues },
    secretFields: before.isSecret || after.isSecret ? environmentIds.map((id) => `values.${id}`) : [],
    ...touchedEnvironments(changedIds, environmentNames),
  };
}

/**
 * The environments a variable holds values for, for a create or a delete: the event is found under each of them, and
 * names them in `details.environments`. A variable without values touches none.
 */
export function environmentVariableEnvironments(
  variable: Pick<AuditedVariable, 'values'>,
  environmentNames: Map<string, string>
) {
  return touchedEnvironments(
    [...new Set(variable.values.map((entry) => String(entry._environmentId)))],
    environmentNames
  );
}

/**
 * An organization-wide variable event is tagged with the environments it touched, so the Environment filter finds it
 * under each, and names them apart from the changes.
 */
function touchedEnvironments(ids: string[], environmentNames: Map<string, string>) {
  const named = ids.flatMap((id) => {
    const name = environmentNames.get(id);

    return name ? [[id, name] as const] : [];
  });

  return {
    ...(ids.length > 0 ? { environmentIds: ids } : {}),
    ...(named.length > 0 ? { details: { environments: Object.fromEntries(named) } } : {}),
  };
}

/** Each environment's value, decrypted, by environment id. */
function valuesOf(variable: AuditedVariable): Record<string, string> {
  return Object.fromEntries(variable.values.map((entry) => [String(entry._environmentId), readValue(entry.value)]));
}

/** The names of the environments `variables` hold values for, to label each value in the audit log. */
export async function findValueEnvironmentNames(
  environmentRepository: EnvironmentRepository,
  organizationId: string,
  ...variables: AuditedVariable[]
): Promise<Map<string, string>> {
  const ids = [...new Set(variables.flatMap((variable) => variable.values.map((entry) => entry._environmentId)))];

  if (ids.length === 0) {
    return new Map();
  }

  const environments = await environmentRepository.find(
    { _organizationId: organizationId, _id: { $in: ids } },
    '_id name'
  );

  return new Map(environments.map((environment) => [environment._id, environment.name]));
}

/** A value that can't be decrypted still shows as different from a readable one, without failing the change. */
function readValue(value: Parameters<typeof decryptSecret>[0]): string {
  try {
    return decryptSecret(value);
  } catch {
    return '[unreadable]';
  }
}
