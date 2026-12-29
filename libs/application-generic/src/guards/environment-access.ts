import { BaseRepository, type EnvironmentRepository } from '@novu/dal';
import { ApiAuthSchemeEnum, EnvironmentTypeEnum, type UserSessionData } from '@novu/shared';
import { parseSlugId } from '../pipes/parse-slug-id';

/** Whether the caller acts as an environment, not as a member: an API key or a keyless session. */
export function actsAsEnvironment({ scheme }: UserSessionData): boolean {
  return scheme === ApiAuthSchemeEnum.API_KEY || scheme === ApiAuthSchemeEnum.KEYLESS;
}

/** Whether an environment is a development one. One that is unknown or in another organization is not. */
export async function isDevelopment(
  environmentRepository: EnvironmentRepository,
  target: Pick<UserSessionData, 'environmentId' | 'organizationId'>
): Promise<boolean> {
  // The dashboard can send the environment as a slug.
  const environmentId = parseSlugId(target.environmentId);
  if (!BaseRepository.isInternalId(environmentId)) {
    return false;
  }

  // Environments saved before `type` existed get theirs from `name`, so both are read.
  const environment = await environmentRepository.findOne(
    { _id: environmentId, _organizationId: target.organizationId },
    'type name'
  );

  return environment?.type === EnvironmentTypeEnum.DEV;
}
