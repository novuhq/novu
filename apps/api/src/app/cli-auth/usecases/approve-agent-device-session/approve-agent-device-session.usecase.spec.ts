import { NotFoundException } from '@nestjs/common';
import {
  AGENT_AUTH_AUDIENCE,
  CLI_DEVICE_SESSION_NAME_AGENT_SETUP,
  CLI_DEVICE_SESSION_NAME_HUMAN_CLI,
  FeatureFlagsKeysEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

import { CliDeviceSessionNotFoundError } from '../../services/cli-device-session.service';
import { ApproveAgentDeviceSessionCommand } from './approve-agent-device-session.command';
import { ApproveAgentDeviceSession } from './approve-agent-device-session.usecase';

const USER_ID = '6650a0000000000000000001';
const ORGANIZATION_ID = '6650a0000000000000000002';
const DEVELOPMENT_ID = '6650a0000000000000000003';

function command(overrides: { impersonatorId?: string } = {}) {
  return ApproveAgentDeviceSessionCommand.create({
    userCode: 'BCDF-GHJK',
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    userEmail: 'ada@example.com',
    userFirstName: 'Ada',
    userLastName: null,
    ...overrides,
  });
}

function claimsOf(accessToken: string) {
  return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString());
}

function setup({ sessionName = CLI_DEVICE_SESSION_NAME_AGENT_SETUP, isFlagEnabled = true } = {}) {
  const cliDeviceSessionService = {
    getPendingByUserCode: sinon
      .stub()
      .resolves({ deviceCode: 'device_code', name: sessionName, machineName: 'ada-laptop' }),
    approve: sinon.stub().resolves({ name: sessionName, machineName: 'ada-laptop' }),
  };
  const environmentRepository = {
    findOne: sinon
      .stub()
      .resolves({ _id: DEVELOPMENT_ID, name: 'Development', type: 'dev', _organizationId: ORGANIZATION_ID }),
  };
  const featureFlagsService = { getFlag: sinon.stub().resolves(isFlagEnabled) };
  const auditLogService = { record: sinon.stub().resolves() };

  const usecase = new ApproveAgentDeviceSession(
    cliDeviceSessionService as never,
    environmentRepository as never,
    featureFlagsService as never,
    auditLogService as never
  );

  return { usecase, cliDeviceSessionService, environmentRepository, featureFlagsService, auditLogService };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  return expect.fail('expected the approval to be refused');
}

describe('ApproveAgentDeviceSession', () => {
  let previousSecret: string | undefined;
  let previousEnterprise: string | undefined;

  beforeEach(() => {
    previousSecret = process.env.NOVU_AGENT_AUTH_SECRET;
    previousEnterprise = process.env.NOVU_ENTERPRISE;
    process.env.NOVU_AGENT_AUTH_SECRET = 'agent-secret-for-tests';
    process.env.NOVU_ENTERPRISE = 'true';
  });

  afterEach(() => {
    for (const [key, value] of [
      ['NOVU_AGENT_AUTH_SECRET', previousSecret],
      ['NOVU_ENTERPRISE', previousEnterprise],
    ] as const) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("approves the session with a token for the member's Development environment, and no API key", async () => {
    const { usecase, cliDeviceSessionService, environmentRepository, featureFlagsService } = setup();

    expect(await usecase.execute(command())).to.deep.equal({ ok: true });

    expect(featureFlagsService.getFlag.firstCall.args[0]).to.deep.include({
      key: FeatureFlagsKeysEnum.IS_AGENT_SETUP_ONBOARDING_ENABLED,
      organization: { _id: ORGANIZATION_ID },
    });
    // The environment comes from the member's own organization, never from the request.
    expect(environmentRepository.findOne.firstCall.args[0]).to.deep.equal({
      _organizationId: ORGANIZATION_ID,
      name: 'Development',
    });

    const approval = cliDeviceSessionService.approve.firstCall.args[0];
    expect(approval).to.deep.include({
      deviceCode: 'device_code',
      approvedByUserId: USER_ID,
      environmentId: DEVELOPMENT_ID,
      organizationId: ORGANIZATION_ID,
    });
    expect(approval.credential).to.have.keys(['accessToken', 'accessTokenExpiresAt']);

    const claims = claimsOf(approval.credential.accessToken);
    expect(claims).to.not.have.property('act');
    expect(claims).to.deep.include({
      sub: USER_ID,
      organizationId: ORGANIZATION_ID,
      environmentId: DEVELOPMENT_ID,
      aud: AGENT_AUTH_AUDIENCE,
    });
  });

  it('names the Novu staff member in the token when they approve while impersonating the member', async () => {
    const { usecase, cliDeviceSessionService } = setup();

    await usecase.execute(command({ impersonatorId: 'user_clerk_staff' }));

    const { accessToken } = cliDeviceSessionService.approve.firstCall.args[0].credential;
    expect(claimsOf(accessToken).act).to.deep.equal({ sub: 'user_clerk_staff' });
  });

  it('mints nothing for a production environment that is named Development', async () => {
    const { usecase, cliDeviceSessionService, environmentRepository } = setup();
    environmentRepository.findOne.resolves({
      _id: DEVELOPMENT_ID,
      name: 'Development',
      type: 'prod',
      _organizationId: ORGANIZATION_ID,
    });

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(cliDeviceSessionService.approve.called).to.equal(false);
  });

  it('keeps the token out of the audit log', async () => {
    const { usecase, cliDeviceSessionService, auditLogService } = setup();

    await usecase.execute(command());

    const [organizationId, buildReport] = auditLogService.record.firstCall.args;
    const { accessToken } = cliDeviceSessionService.approve.firstCall.args[0].credential;
    expect(organizationId).to.equal(ORGANIZATION_ID);
    expect(JSON.stringify(buildReport())).to.not.include(accessToken);
    expect(JSON.stringify(buildReport())).to.not.include('device_code');
  });

  it('refuses a code that another CLI is waiting on', async () => {
    const { usecase, cliDeviceSessionService } = setup({ sessionName: CLI_DEVICE_SESSION_NAME_HUMAN_CLI });

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(cliDeviceSessionService.approve.called).to.equal(false);
  });

  it('refuses when no session is waiting for the code', async () => {
    const { usecase, cliDeviceSessionService } = setup();
    cliDeviceSessionService.getPendingByUserCode.resolves(null);

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(cliDeviceSessionService.approve.called).to.equal(false);
  });

  it('answers not found when the session was approved or expired in the meantime', async () => {
    const { usecase, cliDeviceSessionService, auditLogService } = setup();
    cliDeviceSessionService.approve.rejects(new CliDeviceSessionNotFoundError());

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(auditLogService.record.called).to.equal(false);
  });

  it('touches nothing for an organization without the agent setup flag', async () => {
    const { usecase, cliDeviceSessionService } = setup({ isFlagEnabled: false });

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(cliDeviceSessionService.getPendingByUserCode.called).to.equal(false);
  });

  it('touches nothing on a deployment without the agent secret', async () => {
    process.env.NOVU_AGENT_AUTH_SECRET = '';
    const { usecase, cliDeviceSessionService, featureFlagsService } = setup();

    expect(await rejection(usecase.execute(command()))).to.be.instanceOf(NotFoundException);
    expect(featureFlagsService.getFlag.called).to.equal(false);
    expect(cliDeviceSessionService.getPendingByUserCode.called).to.equal(false);
  });
});
