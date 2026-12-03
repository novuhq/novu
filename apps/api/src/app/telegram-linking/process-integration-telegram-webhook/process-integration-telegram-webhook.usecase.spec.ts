import crypto from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { encryptCredentials } from '@novu/application-generic';
import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { ProcessIntegrationTelegramWebhookCommand } from './process-integration-telegram-webhook.command';
import { ProcessIntegrationTelegramWebhook } from './process-integration-telegram-webhook.usecase';

const SECRET_TOKEN = 'e2e-telegram-secret-token';

describe('ProcessIntegrationTelegramWebhook secret token', () => {
  afterEach(() => sinon.restore());

  function makeUsecase() {
    const integrationRepository = {
      findOne: sinon.stub().resolves({
        _id: 'integration-1',
        identifier: 'telegram',
        providerId: ChatProviderIdEnum.Telegram,
        _organizationId: 'org-1',
        credentials: encryptCredentials({ token: SECRET_TOKEN, apiToken: 'bot-token' }),
      }),
    };
    const logger = { setContext: sinon.stub(), warn: sinon.stub() };

    return new ProcessIntegrationTelegramWebhook(
      integrationRepository as any,
      {} as any,
      {} as any,
      {} as any,
      logger as any
    );
  }

  const run = (secretToken: string | undefined) =>
    makeUsecase().execute(
      ProcessIntegrationTelegramWebhookCommand.create({
        environmentId: 'env-1',
        integrationIdentifier: 'telegram',
        secretToken,
        update: {},
      })
    );

  async function rejection(secretToken: string | undefined): Promise<unknown> {
    try {
      await run(secretToken);
    } catch (err) {
      return err;
    }

    return undefined;
  }

  it('accepts the configured token, comparing it in constant time', async () => {
    const compare = sinon.spy(crypto, 'timingSafeEqual');

    await run(SECRET_TOKEN);

    expect(compare.calledOnce).to.equal(true);
  });

  it('rejects a wrong token of the same length', async () => {
    expect(await rejection('e2e-XXXXXXXXXXXXXXXXXXXXX')).to.be.instanceOf(UnauthorizedException);
  });

  it('rejects a token of a different length or a missing token without throwing anything else', async () => {
    expect(await rejection(`${SECRET_TOKEN}-extra`)).to.be.instanceOf(UnauthorizedException);
    expect(await rejection('e2e')).to.be.instanceOf(UnauthorizedException);
    expect(await rejection(undefined)).to.be.instanceOf(UnauthorizedException);
  });
});
