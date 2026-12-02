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
 * A variable as the audit log compares it: its values decrypted, since each save encrypts them anew, and named by
 * environment. A secret variable's values are passed as secret fields, so the event shows only that they changed.
 */
export function environmentVariableAuditView(variable: AuditedVariable, environmentNames: Map<string, string>) {
  return {
    key: variable.key,
    type: variable.type,
    isSecret: variable.isSecret,
    values: variable.values.map((entry) => ({
      id: entry._environmentId,
      name: environmentNames.get(entry._environmentId),
      value: readValue(entry.value),
    })),
  };
}

/** The secret fields of an update: the values, when the variable is secret before or after it. */
export function environmentVariableSecretFields(...variables: AuditedVariable[]): string[] {
  return variables.some((variable) => variable.isSecret) ? ['value'] : [];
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
