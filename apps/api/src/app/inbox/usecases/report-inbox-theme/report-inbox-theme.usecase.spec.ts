import { IntegrationRepository } from '@novu/dal';
import { ChannelTypeEnum, INBOX_THEME_REPORT_WINDOW_MS } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { isThemeWanted } from '../session/session.usecase';
import { ReportInboxThemeCommand } from './report-inbox-theme.command';
import { ReportInboxTheme } from './report-inbox-theme.usecase';

describe('ReportInboxTheme', () => {
  const scope = { environmentId: 'environment-id', organizationId: 'organization-id', subscriberId: 'user-1' };
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let usecase: ReportInboxTheme;
  let clock: sinon.SinonFakeTimers;

  beforeEach(() => {
    clock = sinon.useFakeTimers(new Date('2026-01-02T00:00:00.000Z'));
    integrationRepository = sinon.createStubInstance(IntegrationRepository);
    usecase = new ReportInboxTheme(integrationRepository as unknown as IntegrationRepository);
  });

  afterEach(() => {
    clock.restore();
  });

  it('saves the theme on the connection of the subscriber that connected the Inbox, within the window', async () => {
    await usecase.execute(
      ReportInboxThemeCommand.create({ ...scope, variables: { colorPrimary: '#dd2450' }, fontFamily: 'Inter' })
    );

    const [query, update] = integrationRepository.updateOne.firstCall.args;
    expect(query).to.deep.equal({
      _environmentId: 'environment-id',
      _organizationId: 'organization-id',
      channel: ChannelTypeEnum.IN_APP,
      connected: true,
      'firstConnection.subscriberId': 'user-1',
      'firstConnection.connectedAt': { $gte: new Date(Date.now() - INBOX_THEME_REPORT_WINDOW_MS) },
    });
    expect(update).to.deep.equal({
      $set: { 'firstConnection.theme': { variables: { colorPrimary: '#dd2450' }, fontFamily: 'Inter' } },
    });
  });

  it('keeps only the known variables with a plain CSS value', async () => {
    await usecase.execute(
      ReportInboxThemeCommand.create({
        ...scope,
        variables: {
          colorPrimary: 'oklch(0.6 0.2 20)',
          colorBackground: 'red; } body { display: none',
          borderRadius: 8,
          unknownVariable: '#fff',
        },
      })
    );

    const [, update] = integrationRepository.updateOne.firstCall.args;
    expect(update).to.deep.equal({
      $set: { 'firstConnection.theme': { variables: { colorPrimary: 'oklch(0.6 0.2 20)' } } },
    });
  });

  it('removes the saved theme when the app reports the default look', async () => {
    await usecase.execute(ReportInboxThemeCommand.create({ ...scope, variables: {} }));

    const [, update] = integrationRepository.updateOne.firstCall.args;
    expect(update).to.deep.equal({ $unset: { 'firstConnection.theme': 1 } });
  });
});

describe('isThemeWanted', () => {
  const now = new Date('2026-01-02T00:00:00.000Z').getTime();
  const connection = { subscriberId: 'user-1', _subscriberId: 'id', connectedAt: new Date(now - 60 * 1000) };

  it('asks the session that connects the Inbox', () => {
    expect(isThemeWanted({ integration: { connected: false }, subscriberId: 'user-1', now })).to.equal(true);
  });

  it('asks the subscriber that connected the Inbox again within the window', () => {
    const integration = { connected: true, firstConnection: connection };

    expect(isThemeWanted({ integration, subscriberId: 'user-1', now })).to.equal(true);
  });

  it('does not ask another subscriber', () => {
    const integration = { connected: true, firstConnection: connection };

    expect(isThemeWanted({ integration, subscriberId: 'user-2', now })).to.equal(false);
  });

  it('does not ask after the window', () => {
    const connectedAt = new Date(now - INBOX_THEME_REPORT_WINDOW_MS - 1);
    const integration = { connected: true, firstConnection: { ...connection, connectedAt } };

    expect(isThemeWanted({ integration, subscriberId: 'user-1', now })).to.equal(false);
  });

  it('does not ask an Inbox that connected before Novu saved when', () => {
    const integration = { connected: true, firstConnection: { subscriberId: 'user-1', _subscriberId: 'id' } };

    expect(isThemeWanted({ integration, subscriberId: 'user-1', now })).to.equal(false);
  });
});
