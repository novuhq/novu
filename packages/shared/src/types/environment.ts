export type EnvironmentId = string;

export enum EnvironmentEnum {
  DEVELOPMENT = 'Development',
  PRODUCTION = 'Production',
}

export enum EnvironmentTypeEnum {
  DEV = 'dev',
  PROD = 'prod',
}

export const PROTECTED_ENVIRONMENTS = [EnvironmentEnum.DEVELOPMENT, EnvironmentEnum.PRODUCTION] as const;

/**
 * Whether this is an organization's Development environment, for credentials that must never act anywhere
 * else. The name alone is not proof: it has to be the protected Development name on an environment that is
 * not of the production type. Environments from before `type` existed have none, so a missing type passes.
 */
export function isDevelopmentEnvironment(environment: { name?: string; type?: EnvironmentTypeEnum | null }): boolean {
  return environment.name === EnvironmentEnum.DEVELOPMENT && environment.type !== EnvironmentTypeEnum.PROD;
}

export type EnvironmentName = EnvironmentEnum | string;

export interface EnvironmentSystemVariables {
  name: string;
  type: EnvironmentTypeEnum;
}
