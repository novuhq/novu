import type { AuditReport, AuditReportBuilder, AuditScope, AuditScopedReport } from '@novu/application-generic';
import sinon from 'sinon';

/**
 * Stands in for AuditLogService in unit specs. It keeps what a use case records, building each report the way the
 * hook does: only while `isRecording`, with the organization filled in.
 */
export function fakeAuditLogService({ isRecording = true }: { isRecording?: boolean } = {}) {
  const reports: AuditReport[] = [];

  const scopeFor = (organizationId: string): AuditScope => ({
    isRecording,
    read: async <T>(read: () => T | Promise<T>): Promise<T | undefined> => (isRecording ? read() : undefined),
    record: async (report: AuditScopedReport | AuditReportBuilder) => {
      if (!isRecording) {
        return;
      }

      const built = typeof report === 'function' ? await report() : report;

      if (built) {
        reports.push({ ...built, organizationId });
      }
    },
  });

  const service = {
    forOrganization: sinon.spy(async (organizationId: string) => scopeFor(organizationId)),
    record: sinon.spy(async (reportOrOrganizationId: AuditReport | string, build?: AuditReportBuilder) => {
      if (typeof reportOrOrganizationId === 'string') {
        await scopeFor(reportOrOrganizationId).record(build ?? (() => undefined));

        return;
      }

      const { organizationId, ...report } = reportOrOrganizationId;
      await scopeFor(organizationId).record(report);
    }),
  };

  return { service, reports };
}
