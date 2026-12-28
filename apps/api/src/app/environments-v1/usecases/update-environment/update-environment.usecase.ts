import { BadRequestException, Injectable, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { AuditLogService, PinoLogger } from '@novu/application-generic';
import { EnvironmentEntity, EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, EnvironmentEnum, PROTECTED_ENVIRONMENTS } from '@novu/shared';
import {
  assertSafeOutboundUrl,
  resolvePublicAddresses,
  SsrfBlockedError,
} from '@novu/shared/utils/ssrf-url-validation';
import { environmentResource } from '../environment-audit';
import { UpdateEnvironmentCommand } from './update-environment.command';

@Injectable()
export class UpdateEnvironment {
  constructor(
    private environmentRepository: EnvironmentRepository,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: UpdateEnvironmentCommand) {
    const environment = await this.environmentRepository.findOne({
      _id: command.environmentId,
      _organizationId: command.organizationId,
    });

    if (!environment) {
      throw new UnauthorizedException('Environment not found');
    }

    // Prevent renaming Development or Production environments
    if (command.name && command.name !== '' && PROTECTED_ENVIRONMENTS.includes(environment.name as EnvironmentEnum)) {
      throw new UnprocessableEntityException('Cannot update the name of Development or Production environments');
    }

    const updatePayload: Partial<EnvironmentEntity> = {};

    if (command.name && command.name !== '') {
      const normalizedName = command.name.trim();
      if (PROTECTED_ENVIRONMENTS?.map((env) => env.toLowerCase()).includes(normalizedName.toLowerCase())) {
        throw new UnprocessableEntityException('Environment name cannot be Development or Production');
      }

      updatePayload.name = normalizedName;
    }
    if (command._parentId) {
      const parentId = await this.getValidParentId(command._parentId, environment);

      if (command.name !== '') {
        updatePayload._parentId = parentId;
      }
    }

    if (command.identifier && command.name !== '') {
      updatePayload.identifier = command.identifier;
    }

    if (command.color) {
      updatePayload.color = command.color;
    }

    if (command.dns && command.dns.inboundParseDomain && command.dns.inboundParseDomain !== '') {
      updatePayload[`dns.inboundParseDomain`] = command.dns.inboundParseDomain;
    }

    if (command.bridge) {
      const bridgeUrl = command.bridge?.url || '';

      if (bridgeUrl) {
        await this.assertSafeBridgeUrl(bridgeUrl);
      }

      updatePayload['echo.url'] = bridgeUrl;
      updatePayload['bridge.url'] = bridgeUrl;
    }

    const result = await this.environmentRepository.update(
      {
        _id: command.environmentId,
        _organizationId: command.organizationId,
      },
      { $set: updatePayload }
    );

    await this.recordChanges(command, environment, updatePayload);

    return result;
  }

  /** Changes are promoted along `_parentId`, so it must never link environments of two organizations. */
  private async getValidParentId(parentId: string, environment: EnvironmentEntity): Promise<string> {
    const parent = await this.environmentRepository.findByIdAndOrganization(parentId, environment._organizationId);

    if (!parent) {
      throw new BadRequestException('Parent environment not found');
    }

    // Compare the stored IDs: the requested one can be the same ID in another letter case.
    if (String(parent._id) === String(environment._id)) {
      throw new BadRequestException('An environment cannot be its own parent');
    }

    return parent._id;
  }

  /** The settings and the bridge URL are separate actions; each records only what this save changed. */
  private async recordChanges(
    command: UpdateEnvironmentCommand,
    environment: EnvironmentEntity,
    updatePayload: Partial<EnvironmentEntity>
  ): Promise<void> {
    const audit = await this.auditLogService.forOrganization(command.organizationId);
    const after: Record<string, unknown> = updatePayload;
    const name = (after.name as string | undefined) ?? environment.name;
    const report = () => ({ environmentId: environment._id, resource: environmentResource({ ...environment, name }) });

    await audit.record(() => ({
      ...report(),
      action: AuditActionEnum.ENVIRONMENT_UPDATED,
      before: settingsOf(environment),
      after: {
        name,
        identifier: after.identifier ?? environment.identifier,
        color: after.color ?? environment.color,
        parentId: after._parentId ?? environment._parentId,
        inboundParseDomain: after['dns.inboundParseDomain'] ?? environment.dns?.inboundParseDomain,
      },
    }));

    if (command.bridge) {
      await audit.record(() => ({
        ...report(),
        action: AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED,
        before: { bridgeUrl: environment.bridge?.url },
        after: { bridgeUrl: after['bridge.url'] },
      }));
    }
  }

  // Persisted bridge URLs are later used by the worker for EXTERNAL-origin
  // workflow EXECUTE calls. Reject SSRF candidates before they are stored so
  // an environment write cannot repoint outbound bridge traffic at internal
  // hosts (loopback, RFC1918, link-local metadata, embedded credentials).
  private async assertSafeBridgeUrl(bridgeUrl: string): Promise<void> {
    try {
      const parsed = assertSafeOutboundUrl(bridgeUrl);
      await resolvePublicAddresses(parsed.hostname, { useCache: true });
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        this.logger.warn(
          {
            ssrfReason: err.reason,
            bridgeUrlHost: this.getBridgeUrlHostForLog(bridgeUrl),
          },
          'Blocked bridge.url update by outbound SSRF policy'
        );
        throw new BadRequestException('bridge.url is blocked by the outbound SSRF policy.');
      }
      throw err;
    }
  }

  private getBridgeUrlHostForLog(bridgeUrl: string): string | undefined {
    try {
      return new URL(bridgeUrl).hostname;
    } catch {
      return undefined;
    }
  }
}

/** The settings of an environment a person can change, apart from its bridge URL. */
function settingsOf(environment: EnvironmentEntity) {
  return {
    name: environment.name,
    identifier: environment.identifier,
    color: environment.color,
    parentId: environment._parentId,
    inboundParseDomain: environment.dns?.inboundParseDomain,
  };
}
