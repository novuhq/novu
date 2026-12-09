import { HttpRequestHeaderKeysEnum } from '@novu/application-generic';
import { ExecutionDetailsRepository, SubscriberEntity } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  PermissionsEnum,
  StepTypeEnum,
} from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';

const RAW_WITH_CREDENTIALS = '{"config":{"headers":{"api-key":"provider-secret"}}}';

describe('Execution details - permissions - /v1/execution-details (GET) #novu-v2', () => {
  const executionDetailsRepository = new ExecutionDetailsRepository();
  let previousRbac: string | undefined;
  let session: UserSession;
  let subscriber: SubscriberEntity;
  let notificationId: string;

  before(() => {
    previousRbac = process.env.IS_RBAC_ENABLED;
    (process.env as Record<string, string>).IS_RBAC_ENABLED = 'true';
  });

  after(() => {
    if (previousRbac === undefined) {
      delete process.env.IS_RBAC_ENABLED;
    } else {
      process.env.IS_RBAC_ENABLED = previousRbac;
    }
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    subscriber = await new SubscribersService(session.organization._id, session.environment._id).createSubscriber();
    notificationId = ExecutionDetailsRepository.createObjectId();
    await executionDetailsRepository.create({
      _jobId: ExecutionDetailsRepository.createObjectId(),
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      _notificationId: notificationId,
      _notificationTemplateId: ExecutionDetailsRepository.createObjectId(),
      _subscriberId: subscriber._id,
      providerId: '',
      transactionId: 'transactionId',
      channel: StepTypeEnum.EMAIL,
      detail: '',
      source: ExecutionDetailsSourceEnum.INTERNAL,
      status: ExecutionDetailsStatusEnum.FAILED,
      isTest: false,
      isRetry: false,
      raw: RAW_WITH_CREDENTIALS,
    });
  });

  function getExecutionDetails() {
    return session.testAgent
      .get('/v1/execution-details')
      .query({ notificationId, subscriberId: subscriber.subscriberId })
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, session.token);
  }

  it('returns 403 to a member without notification read', async () => {
    await session.updateEETokenClaims({ org_permissions: [PermissionsEnum.WORKFLOW_READ] });

    const response = await getExecutionDetails();

    expect(response.statusCode).to.equal(403);
    expect(response.body.message).to.include('Insufficient permissions');
  });

  it('keeps raw data for a dashboard member with notification read', async () => {
    await session.updateEETokenClaims({ org_permissions: [PermissionsEnum.NOTIFICATION_READ] });

    const response = await getExecutionDetails();

    expect(response.statusCode).to.equal(200);
    expect(response.body.data[0].raw).to.equal(RAW_WITH_CREDENTIALS);
  });
});
