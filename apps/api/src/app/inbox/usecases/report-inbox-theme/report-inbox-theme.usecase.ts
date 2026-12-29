import { Injectable } from '@nestjs/common';
import { IntegrationRepository } from '@novu/dal';
import { ChannelTypeEnum, INBOX_THEME_REPORT_WINDOW_MS, sanitizeInboxTheme } from '@novu/shared';
import { ReportInboxThemeCommand } from './report-inbox-theme.command';

/**
 * Saves how the Inbox of the user's app looks, so the setup screen can draw the same Inbox. Only the app that
 * connected the Inbox is heard, and only for a day after it connected: the session tells that app to report, and a
 * report from any other session changes nothing.
 */
@Injectable()
export class ReportInboxTheme {
  constructor(private readonly integrationRepository: IntegrationRepository) {}

  async execute(command: ReportInboxThemeCommand): Promise<void> {
    const theme = sanitizeInboxTheme({ variables: command.variables, fontFamily: command.fontFamily });
    const scope = {
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      channel: ChannelTypeEnum.IN_APP,
      connected: true,
      'firstConnection.subscriberId': command.subscriberId,
      'firstConnection.connectedAt': { $gte: new Date(Date.now() - INBOX_THEME_REPORT_WINDOW_MS) },
    };

    // An app that went back to the default look reports no values, and the saved theme goes with them.
    await this.integrationRepository.updateOne(
      scope,
      theme ? { $set: { 'firstConnection.theme': theme } } : { $unset: { 'firstConnection.theme': 1 } }
    );
  }
}
