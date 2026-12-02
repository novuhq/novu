import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PinoLogger } from '../../logging';
import { AUDIT_LOG_RECORDER } from '../../utils/constants';
import type { AuditLogRecorder, AuditReport } from './audit-log.types';
import { readAuditRequestFacts } from './audit-request-context';

/**
 * The one hook every config or access change calls after it succeeds. It hands the change to the enterprise
 * audit log package and does nothing when that package isn't loaded. It never throws: a change stands even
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

  async record(report: AuditReport): Promise<void> {
    if (!isEnterpriseEnabled()) {
      return;
    }

    const recorder = this.resolveRecorder();

    if (!recorder) {
      return;
    }

    try {
      await recorder.record(report, readAuditRequestFacts());
    } catch (error) {
      this.logger.error(
        {
          err: error,
          auditLogRecordingFailed: true,
          action: report.action,
          organizationId: report.organizationId,
          resourceId: report.resource.id,
        },
        'Audit log recording failed'
      );
    }
  }

  private resolveRecorder(): AuditLogRecorder | null {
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
  return process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true';
}
