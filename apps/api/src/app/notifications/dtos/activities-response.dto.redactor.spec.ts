import { buildRedactionPolicy, type RedactionPolicy, UNRESTRICTED_POLICY } from '@novu/application-generic';
import {
  type DataPrivacySettings,
  DelayTypeEnum,
  DigestTypeEnum,
  DigestUnitEnum,
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
} from '@novu/shared';
import { expect } from 'chai';
import type { ActivityNotificationResponseDto } from './activities-response.dto';
import { ActivityNotificationResponseDtoRedactor } from './activities-response.dto.redactor';

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(
    resolveDataPrivacySettings({ hide: { enabled: true, ...hide }, sensitiveFields: ['token'] })
  );
}

const SENSITIVE_ONLY = hiding({ payload: 'sensitive', messageContent: false, subscriber: false });
const PAYLOADS_ALL_ONLY = hiding({ payload: 'all', messageContent: false, subscriber: false });
const PAYLOADS_SHOWN = hiding({ payload: 'off', messageContent: true, subscriber: true });

function redactSettings(metadata: unknown, policy: RedactionPolicy) {
  const step = { _id: 'step-1', active: true, filters: [], _templateId: 'template-1', name: 'Wait', metadata };
  const run = { _id: 'run-1', jobs: [{ _id: 'job-1', step }] } as unknown as ActivityNotificationResponseDto;
  const redacted = ActivityNotificationResponseDtoRedactor.redact(run, policy) as ActivityNotificationResponseDto & {
    redaction?: { hidden: string[]; wholeBlocks: string[] };
  };
  const { metadata: settings, ...rest } = redacted.jobs?.[0].step ?? {};
  const { metadata: _metadata, ...unchanged } = step;

  expect(rest).to.deep.equal(unchanged);

  return { settings, note: redacted.redaction };
}

describe("ActivityNotificationResponseDtoRedactor - a step's settings", () => {
  const renderedKey = { type: DelayTypeEnum.DYNAMIC, dynamicKey: 'tok_4821', timed: { weekDays: [], monthDays: [] } };

  for (const [name, policy] of [
    ['Sensitive fields only', SENSITIVE_ONLY],
    ['All payloads', PAYLOADS_ALL_ONLY],
  ] as const) {
    it(`hides a dynamic delay's key that isn't a path in the payload, and only it, with "${name}"`, () => {
      const { settings, note } = redactSettings(renderedKey, policy);

      expect(settings).to.deep.equal({ ...renderedKey, dynamicKey: HIDDEN_VALUE });
      expect(note).to.deep.include({ hidden: ['jobs.0.step.metadata'], wholeBlocks: [] });
    });
  }

  it('shows it while payloads are shown, and to a caller Hide does not restrict', () => {
    for (const policy of [PAYLOADS_SHOWN, UNRESTRICTED_POLICY]) {
      expect(redactSettings(renderedKey, policy)).to.deep.equal({ settings: renderedKey, note: undefined });
    }
  });

  it("shows every other step's settings", () => {
    const shown = [
      { type: DelayTypeEnum.DYNAMIC, dynamicKey: 'payload.tokenExpiry' },
      { type: DelayTypeEnum.DYNAMIC },
      { type: DigestTypeEnum.REGULAR, amount: 5, unit: DigestUnitEnum.MINUTES, digestKey: 'payload.orderId' },
      null,
      undefined,
    ];

    for (const metadata of shown) {
      expect(redactSettings(metadata, SENSITIVE_ONLY)).to.deep.equal({ settings: metadata, note: undefined });
    }
  });
});
