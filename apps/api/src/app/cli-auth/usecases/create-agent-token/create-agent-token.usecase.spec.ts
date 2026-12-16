import { NotFoundException } from '@nestjs/common';
import { AGENT_AUTH_AUDIENCE, AGENT_AUTH_TOKEN_TTL_SECONDS, AuditActionEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

import { CreateAgentTokenCommand } from './create-agent-token.command';
import { CreateAgentToken } from './create-agent-token.usecase';

const USER_ID = '6650a0000000000000000001';
const ORGANIZATION_ID = '6650a0000000000000000002';
const DEVELOPMENT_ID = '6650a0000000000000000003';
const ENV_KEYS = ['NOVU_AGENT_AUTH_SECRET', 'NOVU_ENTERPRISE', 'EE_AUTH_PROVIDER'] as const;

function command(overrides: { impersonatorId?: string } = {}) {
  return CreateAgentTokenCommand.create({ userId: USER_ID, organizationId: ORGANIZATION_ID, ...overrides });
}

function claimsOf(accessToken: string) {
  return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString());
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  throw new Error('Expected the promise to reject');
}

function setup({ flag = true }: { flag?: boolean } = {}) {
  const environmentRepository = {
    findOne: sinon
      .stub()
      .resolves({ _id: DEVELOPMENT_ID, name: 'Development', type: 'dev', _organizationId: ORGANIZATION_ID }),
  };
  const featureFlagsService = { getFlag: sinon.stub().resolves(flag) };
  const auditLogService = { record: sinon.stub().resolves() };
  const usecase = new CreateAgentToken(
    environmentRepository as never,
    featureFlagsService as never,
    auditLogService as never
  );

  return { usecase, environmentRepository, featureFlagsService, auditLogService };
}

describe('CreateAgentToken', () => {
  const previous: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      previous[key] = process.env[key];
    }
    process.env.NOVU_AGENT_AUTH_SECRET = 'agent-secret';
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.EE_AUTH_PROVIDER;
  });

  afterEach(() => {
    sinon.restore();
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    }
  });

  it("gives the member a token for their organization's Development environment", async () => {
    const { usecase, environmentRepository } = setup();

    const result = await usecase.execute(command());

    expect(environmentRepository.findOne.firstCall.args[0]).to.deep.equal({
      _organizationId: ORGANIZATION_ID,
      name: 'Development',
    });
    expect(result).to.include({ environmentId: DEVELOPMENT_ID, organizationId: ORGANIZATION_ID });

    const claims = claimsOf(result.accessToken);
    expect(claims).to.deep.include({
      sub: USER_ID,
      organizationId: ORGANIZATION_ID,
      environmentId: DEVELOPMENT_ID,
      aud: AGENT_AUTH_AUDIENCE,
    });
    expect(claims).to.not.have.property('act');
    expect(claims.exp - claims.iat).to.equal(AGENT_AUTH_TOKEN_TTL_SECONDS);
    expect(result.accessTokenExpiresAt).to.equal(new Date(claims.exp * 1000).toISOString());
  });

  it('names the Novu staff member in the token when they ask while impersonating the member', async () => {
    const { usecase } = setup();

    const result = await usecase.execute(command({ impersonatorId: 'user_clerk_staff' }));

    expect(claimsOf(result.accessToken).act).to.deep.equal({ sub: 'user_clerk_staff' });
  });

  it('gives nothing to an organization without the agent setup flag', async () => {
    const { usecase, featureFlagsService, environmentRepository, auditLogService } = setup({ flag: false });

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(featureFlagsService.getFlag.firstCall.args[0].organization).to.deep.equal({ _id: ORGANIZATION_ID });
    expect(environmentRepository.findOne.called).to.equal(false);
    expect(auditLogService.record.called).to.equal(false);
  });

  it('gives nothing on a deployment without the secret, and does not ask for the flag', async () => {
    process.env.NOVU_AGENT_AUTH_SECRET = '';
    const { usecase, featureFlagsService } = setup();

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(featureFlagsService.getFlag.called).to.equal(false);
  });

  it('gives nothing when the organization has no Development environment', async () => {
    const { usecase, environmentRepository, auditLogService } = setup();
    environmentRepository.findOne.resolves(null);

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(auditLogService.record.called).to.equal(false);
  });

  it('gives nothing for a production environment that is named Development', async () => {
    const { usecase, environmentRepository } = setup();
    environmentRepository.findOne.resolves({
      _id: DEVELOPMENT_ID,
      name: 'Development',
      type: 'prod',
      _organizationId: ORGANIZATION_ID,
    });

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
  });

  it('records the token in the audit log by its hash, never the token itself', async () => {
    const { usecase, auditLogService } = setup();

    const result = await usecase.execute(command());

    expect(auditLogService.record.firstCall.args[0]).to.equal(ORGANIZATION_ID);
    const event = auditLogService.record.firstCall.args[1]();
    expect(event.action).to.equal(AuditActionEnum.CLI_LOGIN_APPROVED);
    expect(event.environmentId).to.equal(DEVELOPMENT_ID);
    expect(event.details).to.deep.equal({ credential: 'agent token', expiresAt: result.accessTokenExpiresAt });
    expect(JSON.stringify(event)).to.not.include(result.accessToken);
  });
});
