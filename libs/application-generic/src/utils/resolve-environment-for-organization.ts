import { BaseRepository, EnvironmentEntity, EnvironmentRepository } from '@novu/dal';
import { parseSlugId } from '../pipes/parse-slug-id';

export async function resolveEnvironmentForOrganization(
  environmentRepository: EnvironmentRepository,
  environmentIdOrIdentifier: string,
  organizationId: string,
  select = '-apiKeys'
): Promise<EnvironmentEntity | null> {
  const normalized = parseSlugId(environmentIdOrIdentifier);

  if (BaseRepository.isInternalId(normalized)) {
    return environmentRepository.findOne(
      {
        _id: normalized,
        _organizationId: organizationId,
      },
      select
    );
  }

  const environment = await environmentRepository.findEnvironmentByIdentifier(environmentIdOrIdentifier);

  if (!environment || environment._organizationId !== organizationId) {
    return null;
  }

  return environment;
}
