import { HttpService } from '@nestjs/axios';
import { BadRequestException, Injectable } from '@nestjs/common';
import { AnalyticsService, AuditLogService } from '@novu/application-generic';
import { OrganizationRepository, PartnerTypeEnum } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import { lastValueFrom } from 'rxjs';
import { env } from '../../../../config/env';
import { CreateVercelIntegrationResponseDto } from '../../dtos/create-vercel-integration-response.dto';
import { vercelIntegrationResource } from '../vercel-audit';
import { CreateVercelIntegrationCommand } from './create-vercel-integration.command';

@Injectable()
export class CreateVercelIntegration {
  constructor(
    private httpService: HttpService,
    private organizationRepository: OrganizationRepository,
    private analyticsService: AnalyticsService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: CreateVercelIntegrationCommand): Promise<CreateVercelIntegrationResponseDto> {
    try {
      const tokenData = await this.getVercelToken(command.vercelIntegrationCode);

      const configuration = {
        accessToken: tokenData.accessToken,
        configurationId: command.configurationId,
        teamId: tokenData.teamId,
        partnerType: PartnerTypeEnum.VERCEL,
      };

      await this.organizationRepository.upsertPartnerConfiguration({
        organizationId: command.organizationId,
        configuration,
      });

      // Which configuration and Vercel team were connected; never the access token.
      await this.auditLogService.record({
        organizationId: command.organizationId,
        action: AuditActionEnum.VERCEL_CONNECTED,
        resource: vercelIntegrationResource(command.configurationId),
        details: {
          configurationId: command.configurationId,
          ...(tokenData.teamId ? { teamId: tokenData.teamId } : {}),
        },
      });

      this.analyticsService.track('Create Vercel Integration - [Partner Integrations]', command.userId, {
        _organization: command.organizationId,
      });

      return {
        success: true,
      };
    } catch (error) {
      throw new BadRequestException(
        error?.response?.data?.error_description || error?.response?.data?.message || error.message
      );
    }
  }

  private async getVercelToken(code: string): Promise<{
    accessToken: string;
    teamId: string;
  }> {
    try {
      const postData = new URLSearchParams({
        code: code as string,
        client_id: env.VERCEL_CLIENT_ID as string,
        client_secret: env.VERCEL_CLIENT_SECRET as string,
        redirect_uri: env.VERCEL_REDIRECT_URI as string,
      });

      const response = await lastValueFrom(
        this.httpService.post(`${env.VERCEL_BASE_URL}/v2/oauth/access_token`, postData, {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        })
      );

      const { data } = response;

      return {
        accessToken: data.access_token,
        teamId: data.team_id,
      };
    } catch (error) {
      throw new BadRequestException(
        error?.response?.data?.error_description || error?.response?.data?.message || error.message
      );
    }
  }
}
