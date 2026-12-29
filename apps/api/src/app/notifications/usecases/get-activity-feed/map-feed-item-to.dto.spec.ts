import { ActivitiesResponseDto$inboundSchema } from '@novu/api/models/components';
import { NotificationFeedItemEntity } from '@novu/dal';
import { FieldLogicalOperatorEnum, FieldOperatorEnum, FilterPartTypeEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import { mapFeedItemToDto } from './map-feed-item-to.dto';

describe('mapFeedItemToDto', () => {
  it('returns run-level overrides from the notification, also when it has no jobs', () => {
    const overrides = { email: { to: 'override@example.com' } };

    const dto = mapFeedItemToDto({
      _id: 'notification-id',
      overrides,
      jobs: [],
    } as unknown as NotificationFeedItemEntity);

    expect(dto.overrides).to.deep.equal(overrides);
  });

  it('never takes run-level overrides from a job', () => {
    const entity = {
      _id: 'notification-id',
      jobs: [
        {
          _id: 'job-id',
          type: StepTypeEnum.EMAIL,
          executionDetails: [],
          step: { _id: 'step-id' },
          overrides: { email: { to: 'job@example.com' } },
        },
      ],
    } as unknown as NotificationFeedItemEntity;

    expect(mapFeedItemToDto(entity).overrides).to.equal(undefined);
  });

  it("returns each job's step identifier and name", () => {
    const entity = {
      _id: 'notification-id',
      jobs: [
        {
          _id: 'job-id',
          type: StepTypeEnum.EMAIL,
          executionDetails: [],
          step: { _id: 'step-id', stepId: 'email-step', name: 'Email' },
        },
      ],
    } as unknown as NotificationFeedItemEntity;

    const step = mapFeedItemToDto(entity).jobs?.[0]?.step;

    expect(step?.stepId).to.equal('email-step');
    expect(step?.name).to.equal('Email');
  });

  it('maps nested step filter groups in filter children without throwing', () => {
    const entity = {
      _id: 'notification-id',
      jobs: [
        {
          _id: 'job-id',
          type: StepTypeEnum.EMAIL,
          status: 'completed',
          executionDetails: [],
          step: {
            _id: 'step-id',
            active: true,
            filters: [
              {
                isNegated: false,
                type: 'GROUP',
                value: FieldLogicalOperatorEnum.AND,
                children: [
                  {
                    isNegated: false,
                    type: 'GROUP',
                    value: FieldLogicalOperatorEnum.OR,
                    children: [
                      {
                        on: FilterPartTypeEnum.PAYLOAD,
                        field: 'status',
                        value: 'active',
                        operator: FieldOperatorEnum.EQUAL,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    } as unknown as NotificationFeedItemEntity;

    const dto = mapFeedItemToDto(entity);
    const job = dto.jobs?.[0];

    expect(job).to.exist;
    expect(job!.step.filters).to.have.length(1);
    expect(job!.step.filters[0].value).to.equal(FieldLogicalOperatorEnum.OR);
    expect(job!.step.filters[0].children).to.have.length(1);
    expect(job!.step.filters[0].children[0].on).to.equal(FilterPartTypeEnum.PAYLOAD);
  });

  it('preserves parent negation when promoting a nested-only filter group', () => {
    const entity = {
      _id: 'notification-id',
      jobs: [
        {
          _id: 'job-id',
          type: StepTypeEnum.EMAIL,
          status: 'completed',
          executionDetails: [],
          step: {
            _id: 'step-id',
            active: true,
            filters: [
              {
                isNegated: true,
                type: 'GROUP',
                value: FieldLogicalOperatorEnum.AND,
                children: [
                  {
                    isNegated: false,
                    type: 'GROUP',
                    value: FieldLogicalOperatorEnum.OR,
                    children: [
                      {
                        on: FilterPartTypeEnum.PAYLOAD,
                        field: 'status',
                        value: 'active',
                        operator: FieldOperatorEnum.EQUAL,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    } as unknown as NotificationFeedItemEntity;

    const dto = mapFeedItemToDto(entity);
    const filters = dto.jobs?.[0]?.step.filters;

    expect(filters).to.have.length(1);
    expect(filters![0].isNegated).to.equal(true);
    expect(filters![0].value).to.equal(FieldLogicalOperatorEnum.OR);
    expect(filters![0].children[0].on).to.equal(FilterPartTypeEnum.PAYLOAD);
  });

  it('keeps leaf children on the parent while promoting sibling nested groups', () => {
    const entity = {
      _id: 'notification-id',
      jobs: [
        {
          _id: 'job-id',
          type: StepTypeEnum.EMAIL,
          status: 'completed',
          executionDetails: [],
          step: {
            _id: 'step-id',
            active: true,
            filters: [
              {
                isNegated: false,
                type: 'GROUP',
                value: FieldLogicalOperatorEnum.AND,
                children: [
                  {
                    on: FilterPartTypeEnum.PAYLOAD,
                    field: 'plan',
                    value: 'pro',
                    operator: FieldOperatorEnum.EQUAL,
                  },
                  {
                    isNegated: false,
                    type: 'GROUP',
                    value: FieldLogicalOperatorEnum.OR,
                    children: [
                      {
                        on: FilterPartTypeEnum.PAYLOAD,
                        field: 'status',
                        value: 'active',
                        operator: FieldOperatorEnum.EQUAL,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    } as unknown as NotificationFeedItemEntity;

    const dto = mapFeedItemToDto(entity);
    const filters = dto.jobs?.[0]?.step.filters;

    expect(filters).to.have.length(2);
    expect(filters![0].value).to.equal(FieldLogicalOperatorEnum.AND);
    expect(filters![0].children).to.have.length(1);
    expect(filters![0].children[0].on).to.equal(FilterPartTypeEnum.PAYLOAD);
    expect((filters![0].children[0] as { field?: string }).field).to.equal('plan');
    expect(filters![1].value).to.equal(FieldLogicalOperatorEnum.OR);
    expect(filters![1].children[0].on).to.equal(FilterPartTypeEnum.PAYLOAD);
  });

  describe('job overrides', () => {
    function buildEntity(jobOverrides: Record<string, unknown> | undefined, notificationOverrides?: object) {
      return {
        _id: 'notification-id',
        overrides: notificationOverrides,
        jobs: [
          {
            _id: 'job-id',
            type: StepTypeEnum.EMAIL,
            status: 'completed',
            executionDetails: [],
            step: { _id: 'step-id', active: true },
            overrides: jobOverrides,
          },
        ],
      } as unknown as NotificationFeedItemEntity;
    }

    it('returns the job overrides when the job carries them', () => {
      const dto = mapFeedItemToDto(
        buildEntity(
          { email: { toRecipient: 'job@example.com' } },
          { email: { toRecipient: 'notification@example.com' } }
        )
      );

      expect(dto.jobs?.[0].overrides).to.deep.equal({ email: { toRecipient: 'job@example.com' } });
    });

    it('falls back to the notification overrides for overrides-dedup jobs', () => {
      const dto = mapFeedItemToDto(buildEntity(undefined, { email: { toRecipient: 'notification@example.com' } }));

      expect(dto.jobs?.[0].overrides).to.deep.equal({ email: { toRecipient: 'notification@example.com' } });
    });

    it('returns an empty object when neither carries overrides', () => {
      const dto = mapFeedItemToDto(buildEntity(undefined));

      expect(dto.jobs?.[0].overrides).to.deep.equal({});
    });
  });

  it('keeps a null subscriber phone on the activity response', () => {
    const entity = {
      _id: 'notification-id',
      jobs: [],
      subscriber: {
        _id: 'subscriber-internal-id',
        subscriberId: 'subscriber-id',
        firstName: null,
        lastName: null,
        email: null,
        phone: null,
      },
    } as unknown as NotificationFeedItemEntity;

    const dto = mapFeedItemToDto(entity);

    expect(dto.subscriber?.phone).to.equal(null);
    expect(dto.subscriber?.email).to.equal(null);
    expect(dto.subscriber?.firstName).to.equal(null);
    expect(dto.subscriber?.lastName).to.equal(null);
  });
});

describe('mapFeedItemToDto filtered values', () => {
  function mapRun(run: Pick<NotificationFeedItemEntity, 'payload' | 'overrides' | 'sensitiveFields'>) {
    return mapFeedItemToDto({ _id: 'notification-id', jobs: [], ...run } as unknown as NotificationFeedItemEntity);
  }

  it('lists the payload and override values Filter replaced, with the word each one matched', () => {
    const dto = mapRun({
      payload: { otp: '[filtered]', name: 'Ada', user: { loginLink: '[filtered]' } },
      overrides: { email: { apiKey: '[filtered]' } },
      sensitiveFields: ['otp', 'login link', 'api key'],
    });

    expect(dto.redaction).to.deep.equal({
      hidden: [],
      wholeBlocks: [],
      filtered: [
        { path: 'payload.otp', word: 'otp' },
        { path: 'payload.user.loginLink', word: 'login link' },
        { path: 'overrides.email.apiKey', word: 'api key' },
      ],
    });
  });

  it("leaves the note out for a run that hasn't ended yet, whose values are still real", () => {
    expect(mapRun({ payload: { otp: '123456' }, sensitiveFields: ['otp'] }).redaction).to.equal(undefined);
  });

  it('leaves the note out for a run without sensitive fields, whatever its values read', () => {
    expect(mapRun({ payload: { otp: '[filtered]' } }).redaction).to.equal(undefined);
  });

  it("lists the jobs' copies of the payload and their digest events too, since Filter replaced them as well", () => {
    const dto = mapFeedItemToDto({
      _id: 'notification-id',
      payload: { name: 'Ada' },
      sensitiveFields: ['otp'],
      jobs: [
        {
          _id: 'job-id',
          type: StepTypeEnum.DIGEST,
          executionDetails: [],
          step: { _id: 'step-id' },
          payload: { otp: '[filtered]' },
          digest: { type: 'regular', amount: 5, unit: 'minutes', events: [{ otp: '[filtered]' }] },
        },
      ],
    } as unknown as NotificationFeedItemEntity);

    expect(dto.redaction?.filtered).to.deep.equal([
      { path: 'jobs.0.payload.otp', word: 'otp' },
      { path: 'jobs.0.digest.events.0.otp', word: 'otp' },
    ]);
  });

  it('finds a value under a key named like a root, such as the word payload in the payload', () => {
    const dto = mapRun({ payload: { payload: '[filtered]' }, sensitiveFields: ['payload'] });

    expect(dto.redaction?.filtered).to.deep.equal([{ path: 'payload.payload', word: 'payload' }]);
  });
});

describe('mapFeedItemToDto raw execution details', () => {
  const entity = {
    _id: 'notification-id',
    jobs: [
      {
        _id: 'job-id',
        type: StepTypeEnum.EMAIL,
        step: { _id: 'step-id' },
        executionDetails: [
          {
            _id: 'detail-id',
            detail: 'Message sending failed',
            raw: '{"config":{"headers":{"api-key":"provider-secret"}}}',
          },
        ],
      },
    ],
  } as unknown as NotificationFeedItemEntity;

  it('leaves raw data out unless asked, since it can hold provider credentials', () => {
    expect(mapFeedItemToDto(entity).jobs?.[0].executionDetails[0].raw).to.equal(undefined);
    expect(mapFeedItemToDto(entity, { includeRawTraces: false }).jobs?.[0].executionDetails[0].raw).to.equal(undefined);
  });

  it('keeps raw data when asked', () => {
    expect(mapFeedItemToDto(entity, { includeRawTraces: true }).jobs?.[0].executionDetails[0].raw).to.equal(
      '{"config":{"headers":{"api-key":"provider-secret"}}}'
    );
  });
});

describe('notifications.list subscriber validation', () => {
  function parseActivityList(subscriber: Record<string, unknown>) {
    return ActivitiesResponseDto$inboundSchema.safeParse({
      hasMore: false,
      page: 0,
      pageSize: 10,
      data: [
        {
          _environmentId: 'environment-id',
          _organizationId: 'organization-id',
          _subscriberId: 'subscriber-internal-id',
          transactionId: 'transaction-id',
          subscriber,
        },
      ],
    });
  }

  it('accepts a subscriber with a null phone number', () => {
    const parsed = parseActivityList({
      _id: 'subscriber-internal-id',
      subscriberId: 'subscriber-id',
      firstName: 'Test',
      lastName: 'User',
      email: 'test@example.com',
      phone: null,
    });

    expect(parsed.success).to.equal(true);
    if (!parsed.success) {
      return;
    }

    expect(parsed.data.data[0]?.subscriber?.phone).to.equal(null);
  });

  it('accepts a subscriber whose cleared profile fields are null', () => {
    const parsed = parseActivityList({
      _id: 'subscriber-internal-id',
      subscriberId: 'subscriber-id',
      firstName: null,
      lastName: null,
      email: null,
      phone: null,
    });

    expect(parsed.success).to.equal(true);
    if (!parsed.success) {
      return;
    }

    expect(parsed.data.data[0]?.subscriber?.email).to.equal(null);
    expect(parsed.data.data[0]?.subscriber?.phone).to.equal(null);
  });

  it('accepts a subscriber when the phone field is omitted', () => {
    const parsed = parseActivityList({
      _id: 'subscriber-internal-id',
      subscriberId: 'subscriber-id',
      email: 'test@example.com',
    });

    expect(parsed.success).to.equal(true);
    if (!parsed.success) {
      return;
    }

    expect(parsed.data.data[0]?.subscriber?.phone).to.equal(undefined);
  });
});
