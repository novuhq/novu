import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { CacheService, PinoLogger } from '@novu/application-generic';
import { AGENT_REPORTED_SETUP_STEPS, type AgentSetupStepEnum } from '@novu/shared';

/** What the agent said about one step. */
export type AgentSetupStepReport = { at: string; note?: string };

/** The agent's reports for one environment. A step is reported once: a later report of it keeps the first time. */
export type AgentSetupReports = {
  steps: Partial<Record<AgentSetupStepEnum, AgentSetupStepReport>>;
  lastReportAt?: string;
};

type Scope = { organizationId: string; environmentId: string };

const CACHE_KEY_PREFIX = 'agent-setup-reports:';

/**
 * A setup takes minutes. The reports only have to outlast it and a coffee break: what stays true afterwards (the
 * workflows, the Inbox connection, the messages) is read from Novu's own data, not from here.
 */
export const AGENT_SETUP_REPORTS_TTL_SECONDS = 24 * 60 * 60;

/**
 * The steps of the agent setup that leave no trace in Novu's data, kept in the cache for a day. Nothing here is on
 * the trigger path: the CLI writes a few times per setup, and the dashboard reads while the setup screen is open.
 */
@Injectable()
export class AgentSetupReportsService {
  constructor(
    private readonly cacheService: CacheService,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Without a cache there is nothing to read: the steps Novu reads from its own data still show. */
  async get(scope: Scope): Promise<AgentSetupReports> {
    if (!this.cacheService.cacheEnabled()) {
      return { steps: {} };
    }

    return parseReports(await this.cacheService.get(cacheKey(scope)));
  }

  /**
   * Throws when the report cannot be saved. Two reports at the same moment could lose one of them. One agent reports its steps one after the other, so the
   * record is read and written back without a lock.
   */
  async report(
    scope: Scope,
    step: AgentSetupStepEnum,
    note: string | undefined,
    now: Date
  ): Promise<AgentSetupReports> {
    if (!this.cacheService.cacheEnabled()) {
      throw notSaved();
    }

    const reports = await this.get(scope);
    const at = now.toISOString();
    const previous = reports.steps[step];
    const cleanNote = note?.trim();

    reports.steps[step] = {
      at: previous?.at ?? at,
      ...(cleanNote ? { note: cleanNote } : previous?.note ? { note: previous.note } : {}),
    };
    reports.lastReportAt = at;

    const saved = await this.cacheService.set(cacheKey(scope), JSON.stringify(reports), {
      ttl: AGENT_SETUP_REPORTS_TTL_SECONDS,
    });
    if (!saved) {
      throw notSaved();
    }

    return reports;
  }
}

/** The caller must not read an unsaved report as a saved one, so it gets an error instead of the old progress. */
function notSaved(): ServiceUnavailableException {
  return new ServiceUnavailableException('Novu could not save the setup step. Try again in a moment.');
}

/** Both ids are in the key, so one organization or environment never reads another's reports. */
function cacheKey(scope: Scope): string {
  return `${CACHE_KEY_PREFIX}${scope.organizationId}:${scope.environmentId}`;
}

function parseReports(raw: string | null | undefined): AgentSetupReports {
  if (!raw) {
    return { steps: {} };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<AgentSetupReports> | null;
    const reports: AgentSetupReports = { steps: {} };

    for (const step of AGENT_REPORTED_SETUP_STEPS) {
      const report = parsed?.steps?.[step];
      if (report && typeof report.at === 'string') {
        reports.steps[step] = { at: report.at, ...(typeof report.note === 'string' ? { note: report.note } : {}) };
      }
    }
    if (typeof parsed?.lastReportAt === 'string') {
      reports.lastReportAt = parsed.lastReportAt;
    }

    return reports;
  } catch {
    return { steps: {} };
  }
}
