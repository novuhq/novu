import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { env } from '../../config/env';
import { Instrument } from '../../instrumentation';
import { PinoLogger } from '../../logging';
import { AUDIT_LOG_RECORDER } from '../../utils/constants';
import type {
  AuditLogRecorder,
  AuditReport,
  AuditReportBuilder,
  AuditScope,
  AuditScopedReport,
} from './audit-log.types';
import { isAuditRecordingMuted, readAuditRequestFacts } from './audit-request-context';

/**
 * The one hook every config or access change calls after it succeeds. It hands the change to the enterprise
 * audit log package, and does nothing when that package isn't loaded or the organization's changes aren't recorded
 * (the IS_AUDIT_LOGS_ENABLED flag and, on Cloud, a plan with audit logs). It never throws: a change stands even
 * when recording it fails, and the failure is logged.
 */
@Injectable()
export class AuditLogService {
  /** `null` once looking it up failed: the enterprise package isn't loaded. */
  private recorder: AuditLogRecorder | null | undefined;

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Records a change. `build` runs only while the organization's changes are recorded, so it may read or decrypt
   * what the event needs without anything extra running while audit logs are off; a failure in it is logged
   * instead of failing the change.
   */
  async record(organizationId: string, build: AuditReportBuilder): Promise<void>;
  /** Records a report built up front, when the organization's changes are recorded. */
  async record(report: AuditReport): Promise<void>;
  @Instrument()
  async record(reportOrOrganizationId: AuditReport | string, build?: AuditReportBuilder): Promise<void> {
    if (typeof reportOrOrganizationId !== 'string') {
      const { organizationId, ...report } = reportOrOrganizationId;
      await (await this.forOrganization(organizationId)).record(report);

      return;
    }

    if (build) {
      await (await this.forOrganization(reportOrOrganizationId)).record(build);
    }
  }

  /**
   * Checks once whether an organization's changes are recorded, for a change that must read something before it
   * happens, such as the value it replaces. Reads and reports through the scope run only while recording.
   */
  async forOrganization(organizationId: string): Promise<AuditScope> {
    const isRecording = await this.isRecordedFor(organizationId);
    let hasFailedRead = false;

    return {
      isRecording,
      read: async <T>(read: () => T | Promise<T>): Promise<T | undefined> => {
        if (!isRecording) {
          return undefined;
        }

        try {
          return await read();
        } catch (error) {
          hasFailedRead = true;
          this.logger.error(
            { err: error, auditLogRecordingFailed: true, organizationId },
            'Audit log read failed; the change is not recorded'
          );

          return undefined;
        }
      },
      record: async (report: AuditScopedReport | AuditReportBuilder): Promise<void> => {
        const recorder = this.activeRecorder();

        if (!isRecording || hasFailedRead || !recorder) {
          return;
        }

        await this.handOver(recorder, organizationId, report);
      },
    };
  }

  /**
   * The audit logs of a change that must look its organizations up first, such as a sign-in, which belongs to every
   * organization of the account: the flag is checked for each organization `findOrganizationIds` finds. It runs only
   * with the enterprise package loaded; a failure in it is logged and nothing is recorded. Returns the logs of the
   * found organizations whose changes are recorded.
   */
  async forOrganizations(findOrganizationIds: () => Promise<string[]>): Promise<AuditScope[]> {
    return [...(await this.logsByOrganization(findOrganizationIds)).values()];
  }

  /** `forOrganizations`, keyed by organization id, for a change whose report differs per organization. */
  async logsByOrganization(findOrganizationIds: () => Promise<string[]>): Promise<Map<string, AuditScope>> {
    if (!this.activeRecorder()) {
      return new Map();
    }

    let organizationIds: string[];

    try {
      organizationIds = await findOrganizationIds();
    } catch (error) {
      this.logger.error(
        { err: error, auditLogRecordingFailed: true },
        'Audit log lookup failed; the change is not recorded'
      );

      return new Map();
    }

    const ids = [...new Set(organizationIds)];
    const scopes = await Promise.all(ids.map((id) => this.forOrganization(id)));

    return new Map(
      ids.flatMap((id, index) => (scopes[index].isRecording ? [[id, scopes[index]] as [string, AuditScope]] : []))
    );
  }

  private async handOver(
    recorder: AuditLogRecorder,
    organizationId: string,
    report: AuditScopedReport | AuditReportBuilder
  ): Promise<void> {
    let built: AuditScopedReport | undefined;

    try {
      built = typeof report === 'function' ? await report() : report;

      if (!built) {
        return;
      }

      await recorder.record({ ...built, organizationId }, readAuditRequestFacts());
    } catch (error) {
      this.logger.error(
        {
          err: error,
          auditLogRecordingFailed: true,
          action: built?.action,
          organizationId,
          resourceId: built?.resource?.id,
        },
        'Audit log recording failed'
      );
    }
  }

  private async isRecordedFor(organizationId: string): Promise<boolean> {
    const recorder = this.activeRecorder();

    if (!recorder) {
      return false;
    }

    try {
      return (await recorder.isRecordedFor?.(organizationId)) ?? true;
    } catch (error) {
      this.logger.error(
        { err: error, auditLogRecordingFailed: true, organizationId },
        'Audit log check failed; the change is not recorded'
      );

      return false;
    }
  }

  /** The enterprise recorder, unless there is none or recording is off here. */
  private activeRecorder(): AuditLogRecorder | null {
    if (!isEnterpriseEnabled() || isAuditRecordingMuted()) {
      return null;
    }

    if (this.recorder !== undefined) {
      return this.recorder;
    }

    try {
      this.recorder = this.moduleRef.get<AuditLogRecorder>(AUDIT_LOG_RECORDER, { strict: false });
    } catch {
      this.recorder = null;
    }

    return this.recorder;
  }
}

function isEnterpriseEnabled(): boolean {
  return env.NOVU_ENTERPRISE === 'true' || env.CI_EE_TEST;
}
