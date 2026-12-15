import { CompileTemplate, ConditionsFilter, ConditionsFilterCommand } from '@novu/application-generic';
import { JobEntity, MessageTemplateEntity, NotificationStepEntity } from '@novu/dal';
import {
  BuilderGroupValues,
  FILTER_TO_LABEL,
  FieldLogicalOperatorEnum,
  FieldOperatorEnum,
  FilterParts,
  FilterPartTypeEnum,
  StepTypeEnum,
  TimeOperatorEnum,
} from '@novu/shared';
import * as ssrfUrlValidationModule from '@novu/shared/utils/safe-outbound-http';
import { expect } from 'chai';
import { Duration, sub } from 'date-fns';
import sinon from 'sinon';

describe('Message filter matcher', () => {
  const executionLogQueueService = {
    add: sinon.stub(),
    execute: sinon.stub().resolves(),
  };
  const featureFlagsService = {
    getFlag: sinon.stub().resolves(false),
  };
  const logger = {
    setContext: sinon.stub(),
    info: sinon.stub(),
  };
  const conditionsFilter = new ConditionsFilter(
    undefined as any,
    undefined as any,
    undefined as any,
    undefined as any,
    executionLogQueueService as any,
    new CompileTemplate(featureFlagsService as any),
    featureFlagsService as any,
    logger as any
  );

  it('should filter correct message by the filter value', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.OR, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'firstVar',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 'firstVar',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should filter correct message by the filter variable value', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.OR, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: '{{payload.var}}',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 'firstVar',
            var: 'firstVar',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should match a message for AND filter group', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'firstVar',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'secondVar',
            field: 'secondField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 'firstVar',
            secondField: 'secondVar',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should not match AND group for single bad item', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Title', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'firstVar',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'secondVar',
            field: 'secondField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 'firstVar',
            secondField: 'secondVarBad',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(false);
  });

  it('should match a NOT_EQUAL for EQUAL var', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'firstVar',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
          {
            operator: FieldOperatorEnum.NOT_EQUAL,
            value: 'secondVar',
            field: 'secondField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 'firstVar',
            secondField: 'secondVarBad',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should match a EQUAL for a boolean var', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: true,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should fall thru for no filters item', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match 2', FieldLogicalOperatorEnum.OR, []),
        variables: {
          payload: {
            varField: 'firstVar',
            secondField: 'secondVarBad',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should get larger payload var then filter value', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.LARGER,
            value: '0',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should get smaller payload var then filter value', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.SMALLER,
            value: '3',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 0,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should get larger or equal payload var then filter value', async () => {
    let matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.LARGER_EQUAL,
            value: '0',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);

    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.LARGER_EQUAL,
            value: '3',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });
  it('should check if value is defined in payload', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IS_DEFINED,
            value: '',
            field: 'emailMessage',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            emailMessage: '<b>This works</b>',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should handle IN operator when payload field is missing', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Missing Field', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IN,
            value: 'premium',
            field: 'tags',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {},
        },
      })
    );

    expect(matchedMessage.passed).to.equal(false);
  });

  it('should handle NOT_IN operator when payload field is missing', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Missing Field', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.NOT_IN,
            value: 'blocked',
            field: 'tags',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {},
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should handle IN operator when payload field is a string', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('String Field', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IN,
            value: 'premium',
            field: 'tags',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            tags: 'premium',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should handle NOT_IN operator when payload field is a string', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('String Field', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.NOT_IN,
            value: 'blocked',
            field: 'status',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            status: 'active',
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should handle IN operator with string substring matching for old dashboard variants', async () => {
    const tutorNameMatch = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Tutor Name', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IN,
            value: ' ',
            field: 'classDetails.tutorName',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            classDetails: {
              tutorName: 'Jane Smith',
            },
          },
        },
      })
    );

    expect(tutorNameMatch.passed).to.equal(true);

    const enrollmentStatusMatch = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Enrollment Status', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IN,
            value: 'requested',
            field: 'enrollmentQueriesStatus',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            enrollmentQueriesStatus: 'requested',
          },
        },
      })
    );

    expect(enrollmentStatusMatch.passed).to.equal(true);
  });

  it('should handle IN operator when payload field is not an array or string', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Non Array Field', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IN,
            value: 'premium',
            field: 'tags',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            tags: 42,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(false);
  });

  it('should fail closed when filter evaluation throws', async () => {
    const processFilterEqualityStub = sinon
      .stub(ConditionsFilter.prototype as any, 'processFilterEquality')
      .throws(new TypeError('Cannot read properties of undefined (reading "includes")'));

    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Throws On Eval', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: true,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(false);
    expect(matchedMessage.conditions[0]?.passed).to.equal(false);

    processFilterEqualityStub.restore();
  });

  it('should check if key is defined or not in subscriber data', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.IS_DEFINED,
            value: '',
            field: 'data.nestedKey',
            on: FilterPartTypeEnum.SUBSCRIBER,
          },
        ]),
        variables: {
          subscriber: {
            firstName: '',
            lastName: '',
            email: '',
            subscriberId: '',
            deleted: false,
            createdAt: '',
            updatedAt: '',
            _id: '',
            _organizationId: '',
            _environmentId: '',
            data: {
              nested_Key: 'nestedValue',
            },
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(false);
  });

  it('should get nested custom subscriber data', async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.OR, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'nestedValue',
            field: 'data.nestedKey',
            on: FilterPartTypeEnum.SUBSCRIBER,
          },
        ]),
        variables: {
          subscriber: {
            firstName: '',
            lastName: '',
            email: '',
            subscriberId: '',
            deleted: false,
            createdAt: '',
            updatedAt: '',
            _id: '',
            _organizationId: '',
            _environmentId: '',
            data: {
              nestedKey: 'nestedValue',
            },
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it("should return false with nested data that doesn't exist", async () => {
    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.OR, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'nestedValue',
            field: 'data.nestedKey.doesNotExist',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            data: {
              nestedKey: {
                childKey: 'nestedValue',
              },
            },
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(false);
  });

  it('should get smaller or equal payload var then filter value', async () => {
    let matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.SMALLER_EQUAL,
            value: '3',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 0,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);

    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.SMALLER_EQUAL,
            value: '3',
            field: 'varField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should handle now filters', async () => {
    let matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: {
          _templateId: '123',
          template: {
            subject: 'Test Subject',
            type: StepTypeEnum.EMAIL,
            name: '',
            content: 'Test',
            _organizationId: '123',
            _environmentId: 'asdas',
            _creatorId: '123',
          } as MessageTemplateEntity,
          filters: undefined,
        },
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);

    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: {
          _templateId: '123',
          template: {
            subject: 'Test Subject',
            type: StepTypeEnum.EMAIL,
            name: '',
            content: 'Test',
            _organizationId: '123',
            _environmentId: 'asdas',
            _creatorId: '123',
          } as MessageTemplateEntity,
          filters: [],
        },
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: {
          _templateId: '123',
          template: {
            subject: 'Test Subject',
            type: StepTypeEnum.EMAIL,
            name: '',
            content: 'Test',
            _organizationId: '123',
            _environmentId: 'asdas',
            _creatorId: '123',
          } as MessageTemplateEntity,
          filters: [
            {
              isNegated: false,
              type: 'GROUP',
              value: FieldLogicalOperatorEnum.AND,
              children: [],
            },
          ],
        },
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: {
          _templateId: '123',
          template: {
            subject: 'Test Subject',
            type: StepTypeEnum.EMAIL,
            name: '',
            content: 'Test',
            _organizationId: '123',
            _environmentId: 'asdas',
            _creatorId: '123',
          } as MessageTemplateEntity,
          filters: [
            {
              isNegated: false,
              type: 'GROUP',
              value: FieldLogicalOperatorEnum.AND,
              children: [],
            },
          ],
        },
        variables: {
          payload: {
            varField: 3,
          },
        },
      })
    );

    expect(matchedMessage.passed).to.equal(true);
  });

  it('should handle webhook filter', async () => {
    const safeRequestStub = sinon.stub(ssrfUrlValidationModule, 'safeOutboundJsonRequest').resolves({
      statusCode: 200,
      statusMessage: 'OK',
      headers: {},
      body: { varField: true },
    } as any);

    const matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', undefined, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.WEBHOOK,
            webhookUrl: 'https://www.user.com/webhook',
          },
        ]),
        variables: { payload: {} },
      })
    );

    expect(matchedMessage.passed).to.equal(true);

    safeRequestStub.restore();
  });

  it('should skip async filter if child under OR returned true', async () => {
    const safeRequestStub = sinon
      .stub(ssrfUrlValidationModule, 'safeOutboundJsonRequest')
      .resolves({ statusCode: 200, statusMessage: 'OK', headers: {}, body: { varField: true } } as any);

    let matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.OR, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'payloadVarField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.WEBHOOK,
            webhookUrl: 'https://www.user.com/webhook',
          },
        ]),
        variables: { payload: { payloadVarField: true } },
      })
    );

    let requestsCount = safeRequestStub.callCount;

    expect(requestsCount).to.equal(0);
    expect(matchedMessage.passed).to.equal(true);

    // Reorder children order to make sure it is not random

    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.OR, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.WEBHOOK,
            webhookUrl: 'https://www.user.com/webhook',
          },
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'payloadVarField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: { payload: { payloadVarField: true } },
      })
    );

    requestsCount = safeRequestStub.callCount;

    expect(requestsCount).to.equal(0);
    expect(matchedMessage.passed).to.equal(true);

    safeRequestStub.restore();
  });

  it('should skip async filter if child under AND returned false', async () => {
    const safeRequestStub = sinon
      .stub(ssrfUrlValidationModule, 'safeOutboundJsonRequest')
      .resolves({ statusCode: 200, statusMessage: 'OK', headers: {}, body: { varField: true } } as any);

    let matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'payloadVarField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.WEBHOOK,
            webhookUrl: 'https://www.user.com/webhook',
          },
        ]),
        variables: { payload: { payloadVarField: false } },
      })
    );

    let requestsCount = safeRequestStub.callCount;

    expect(requestsCount).to.equal(0);
    expect(matchedMessage.passed).to.equal(false);

    // Reorder children order to make sure it is not random

    matchedMessage = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'varField',
            on: FilterPartTypeEnum.WEBHOOK,
            webhookUrl: 'https://www.user.com/webhook',
          },
          {
            operator: FieldOperatorEnum.EQUAL,
            value: 'true',
            field: 'payloadVarField',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: { payload: { payloadVarField: false } },
      })
    );

    requestsCount = safeRequestStub.callCount;

    expect(requestsCount).to.equal(0);
    expect(matchedMessage.passed).to.equal(false);

    safeRequestStub.restore();
  });

  describe('is online filters', () => {
    const getSubscriber = (
      { isOnline }: { isOnline?: boolean } = {},
      { subDuration }: { subDuration?: Duration } = {}
    ) => ({
      firstName: 'John',
      lastName: 'Doe',
      isOnline: isOnline ?? true,
      lastOnlineAt: subDuration ? sub(new Date(), subDuration).toISOString() : undefined,
    });

    describe('isOnline', () => {
      it('allows to process multiple filter parts', async () => {
        const filter = new ConditionsFilter(
          { findOne: () => Promise.resolve(getSubscriber()) } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE,
                value: true,
              },
              {
                operator: FieldOperatorEnum.EQUAL,
                value: 'true',
                field: 'payloadVarField',
                on: FilterPartTypeEnum.PAYLOAD,
              },
            ]),
            variables: { payload: { payloadVarField: true } },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });

      it("doesn't allow to process if the subscriber has no online fields set and filter is true", async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () =>
              Promise.resolve({
                firstName: 'John',
                lastName: 'Doe',
              }),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE,
                value: true,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(false);
      });

      it("doesn't allow to process if the subscriber has no online fields set and filter is false", async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () =>
              Promise.resolve({
                firstName: 'John',
                lastName: 'Doe',
              }),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE,
                value: false,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(false);
      });

      it('allows to process if the subscriber is online', async () => {
        const filter = new ConditionsFilter(
          { findOne: () => Promise.resolve(getSubscriber()) } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE,
                value: true,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });

      it("doesn't allow to process if the subscriber is not online", async () => {
        const filter = new ConditionsFilter(
          { findOne: () => Promise.resolve(getSubscriber({ isOnline: false })) } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE,
                value: true,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(false);
      });
    });

    describe('isOnlineInLast', () => {
      it('allows to process multiple filter parts', async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () => Promise.resolve(getSubscriber({ isOnline: true }, { subDuration: { minutes: 3 } })),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 5,
                timeOperator: TimeOperatorEnum.MINUTES,
              },
              {
                operator: FieldOperatorEnum.EQUAL,
                value: 'true',
                field: 'payloadVarField',
                on: FilterPartTypeEnum.PAYLOAD,
              },
            ]),
            variables: { payload: { payloadVarField: true } },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });

      it("doesn't allow to process if the subscriber with no online fields set", async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () =>
              Promise.resolve({
                firstName: 'John',
                lastName: 'Doe',
              }),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 5,
                timeOperator: TimeOperatorEnum.MINUTES,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(false);
      });

      it('allows to process if the subscriber is still online', async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () => Promise.resolve(getSubscriber({ isOnline: true }, { subDuration: { minutes: 10 } })),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 5,
                timeOperator: TimeOperatorEnum.MINUTES,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });

      it('allows to process if the subscriber was online in last 5 min', async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () => Promise.resolve(getSubscriber({ isOnline: false }, { subDuration: { minutes: 4 } })),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 5,
                timeOperator: TimeOperatorEnum.MINUTES,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });

      it("doesn't allow to process if the subscriber was online more that last 5 min", async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () => Promise.resolve(getSubscriber({ isOnline: false }, { subDuration: { minutes: 6 } })),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 5,
                timeOperator: TimeOperatorEnum.MINUTES,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(false);
      });

      it('allows to process if the subscriber was online in last 1 hour', async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () => Promise.resolve(getSubscriber({ isOnline: false }, { subDuration: { minutes: 30 } })),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 1,
                timeOperator: TimeOperatorEnum.HOURS,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });

      it('allows to process if the subscriber was online in last 1 day', async () => {
        const filter = new ConditionsFilter(
          {
            findOne: () => Promise.resolve(getSubscriber({ isOnline: false }, { subDuration: { hours: 23 } })),
          } as any,
          undefined as any,
          undefined as any,
          undefined as any,
          executionLogQueueService as any,
          new CompileTemplate(featureFlagsService as any),
          featureFlagsService as any,
          logger as any
        );
        const matchedMessage = await filter.filter(
          mapConditionsFilterCommand({
            step: makeStep('Correct Match', FieldLogicalOperatorEnum.AND, [
              {
                on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
                value: 1,
                timeOperator: TimeOperatorEnum.DAYS,
              },
            ]),
            variables: { payload: {} },
          })
        );

        expect(matchedMessage.passed).to.equal(true);
      });
    });
  });

  describe('it summarize used filters based on condition', () => {
    it('should add a passed condition', () => {
      const result = ConditionsFilter.sumFilters(
        {
          filters: [],
          failedFilters: [],
          passedFilters: ['payload'],
        },
        {
          filter: FILTER_TO_LABEL.payload,
          field: '',
          expected: '',
          actual: '',
          operator: FieldOperatorEnum.LARGER,
          passed: true,
        }
      );

      expect(result.passedFilters).to.contain('payload');
      expect(result.passedFilters.length).to.eq(1);
      expect(result.filters.length).to.eq(1);
      expect(result.filters).to.contain('payload');
    });

    it('should add a failed condition', () => {
      const result = ConditionsFilter.sumFilters(
        {
          filters: [],
          failedFilters: [],
          passedFilters: [],
        },
        {
          filter: FILTER_TO_LABEL.payload,
          field: '',
          expected: '',
          actual: '',
          operator: FieldOperatorEnum.LARGER,
          passed: false,
        }
      );

      expect(result.failedFilters).to.contain('payload');
      expect(result.failedFilters.length).to.eq(1);
      expect(result.filters.length).to.eq(1);
      expect(result.filters).to.contain('payload');
    });

    it('should add online for both cases of online', () => {
      let result = ConditionsFilter.sumFilters(
        {
          filters: [],
          failedFilters: [],
          passedFilters: [],
        },
        {
          filter: FILTER_TO_LABEL.isOnlineInLast,
          field: '',
          expected: '',
          actual: '',
          operator: FieldOperatorEnum.LARGER,
          passed: true,
        }
      );

      expect(result.passedFilters).to.contain('online');
      expect(result.passedFilters.length).to.eq(1);
      expect(result.filters.length).to.eq(1);
      expect(result.filters).to.contain('online');

      result = ConditionsFilter.sumFilters(
        {
          filters: [],
          failedFilters: [],
          passedFilters: [],
        },
        {
          filter: FILTER_TO_LABEL.isOnline,
          field: '',
          expected: '',
          actual: '',
          operator: FieldOperatorEnum.LARGER,
          passed: true,
        }
      );

      expect(result.passedFilters).to.contain('online');
      expect(result.passedFilters.length).to.eq(1);
      expect(result.filters.length).to.eq(1);
      expect(result.filters).to.contain('online');
    });
  });
});

function makeStep(
  name: string,
  groupOperator: BuilderGroupValues = FieldLogicalOperatorEnum.AND,
  filters: FilterParts[],
  channel = StepTypeEnum.EMAIL
): NotificationStepEntity {
  return {
    _templateId: '123',
    template: {
      subject: 'Test Subject',
      type: channel,
      name,
      content: 'Test',
      _organizationId: '123',
      _environmentId: 'asdas',
      _creatorId: '123',
    } as MessageTemplateEntity,
    filters: filters?.length
      ? [
          {
            isNegated: false,
            type: 'GROUP',
            value: groupOperator,
            children: filters,
          },
        ]
      : [],
  };
}

function mapConditionsFilterCommand({
  step,
  variables,
}: {
  step: NotificationStepEntity;
  variables?: any;
}): ConditionsFilterCommand {
  return {
    variables: { ...(variables || {}) },
    filters: [],
    step,
    environmentId: '123',
    organizationId: '123',
    userId: '123',
    job: {
      _notificationId: '123',
      transactionId: '123',
      _environmentId: '123',
      _organizationId: '123',
      _subscriberId: '123',
      subscriberId: '1234',
    } as JobEntity,
  };
}

describe('Message filter matcher - Handlebars turned off for the organization', () => {
  const featureFlagsService = { getFlag: sinon.stub().resolves(true) };
  const conditionsFilter = new ConditionsFilter(
    undefined as any,
    undefined as any,
    undefined as any,
    undefined as any,
    { add: sinon.stub(), execute: sinon.stub().resolves() } as any,
    new CompileTemplate(featureFlagsService as any),
    featureFlagsService as any,
    { setContext: sinon.stub(), info: sinon.stub() } as any
  );

  it('still matches a literal value without rendering it', async () => {
    const result = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Literal', FieldLogicalOperatorEnum.AND, [
          { operator: FieldOperatorEnum.EQUAL, value: 'acme', field: 'tenant', on: FilterPartTypeEnum.PAYLOAD },
        ]),
        variables: { payload: { tenant: 'acme' } },
      })
    );

    expect(result.passed).to.equal(true);
  });

  it('fails a condition whose value needs Handlebars', async () => {
    const result = await conditionsFilter.filter(
      mapConditionsFilterCommand({
        step: makeStep('Templated', FieldLogicalOperatorEnum.AND, [
          {
            operator: FieldOperatorEnum.EQUAL,
            value: '{{payload.expected}}',
            field: 'tenant',
            on: FilterPartTypeEnum.PAYLOAD,
          },
        ]),
        variables: { payload: { tenant: 'acme', expected: 'acme' } },
      })
    );

    expect(result.passed).to.equal(false);
    expect(result.conditions[0].actual).to.include('Legacy (v1) templates are disabled');
  });
});
