import { Injectable } from '@nestjs/common';
import { AnalyticsService, CacheService, PinoLogger } from '@novu/application-generic';
import {
  AGENT_SETUP_CODING_AGENT_PATTERN,
  AGENT_SETUP_FUNNEL_EVENTS,
  AGENT_SETUP_PATH_UNKNOWN,
  AGENT_SETUP_PATHS,
  type AgentSetupFunnelEvent,
  type AgentSetupPath,
  type AgentSetupProgress,
  AgentSetupStepEnum,
} from '@novu/shared';

/** Who the event is about. The user is the Mixpanel identity, and the organization is what an event is sent once for. */
type Actor = { organizationId: string; userId?: string };

type ChosenPath = { path: AgentSetupPath; codingAgent?: string };

const SENT_KEY_PREFIX = 'agent-setup-funnel:sent:';
const PATH_KEY_PREFIX = 'agent-setup-funnel:path:';

/**
 * The cache has no entry without an end. The KPI is measured in the first day of an organization, so 90 days is
 * "once" for every funnel that is read.
 */
export const AGENT_SETUP_FUNNEL_TTL_SECONDS = 90 * 24 * 60 * 60;

/** The dashboard reads the progress every two seconds. This keeps the events it already sent out of the cache calls. */
const MAX_REMEMBERED = 5000;

/**
 * Mixpanel refuses an event that is more than five days old. A step that old is from an organization that was set up
 * before these events were sent, so its event keeps the time it is sent at, and `completedAt` has the real time.
 */
const MAX_EVENT_AGE_MS = 4 * 24 * 60 * 60 * 1000;

/**
 * Sends the activation funnel of the agent setup to Mixpanel: each event once per organization, with the path the
 * user chose in the dashboard. Nothing here is on the trigger path: it runs when the dashboard or the CLI reads or
 * reports the setup progress. An event is not sent without a cache, because nothing could then say it was sent.
 * A failure never reaches the caller: the setup must not stop for analytics.
 */
@Injectable()
export class AgentSetupFunnelService {
  private readonly remembered = new Set<string>();

  constructor(
    private readonly cacheService: CacheService,
    private readonly analyticsService: AnalyticsService,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** The user copied the prompt, opened it in an agent, or chose to set up by hand. The last choice is the path. */
  async choosePath(actor: Actor, chosen: ChosenPath): Promise<void> {
    if (!this.cacheService.cacheEnabled()) return;

    try {
      await this.cacheService.set(`${PATH_KEY_PREFIX}${actor.organizationId}`, JSON.stringify(chosen), {
        ttl: AGENT_SETUP_FUNNEL_TTL_SECONDS,
      });
    } catch (err) {
      this.logger.warn({ err }, 'Could not save the setup path');

      return;
    }

    if (chosen.path !== 'manual') {
      await this.sendOnce(actor, AGENT_SETUP_FUNNEL_EVENTS.PROMPT_COPIED);
    }
  }

  /** The agent's CLI reported that it signed in. The progress cannot say this: it also infers the step from later ones. */
  async agentSignedIn(actor: Actor): Promise<void> {
    await this.sendOnce(actor, AGENT_SETUP_FUNNEL_EVENTS.AGENT_SIGNED_IN);
  }

  /**
   * The steps Novu reads from its own data, sent when the progress first shows them. `at` is when each one happened.
   * Novu does not save when an app first loaded the Inbox, so that event has the time the progress showed it.
   */
  async progressRead(actor: Actor, progress: AgentSetupProgress): Promise<void> {
    const completedAt = (id: AgentSetupStepEnum) => {
      const step = progress.steps.find((item) => item.id === id);

      return step?.status === 'completed' ? { at: step.completedAt } : undefined;
    };

    const workflows = completedAt(AgentSetupStepEnum.WORKFLOWS_CREATED);
    if (workflows) {
      await this.sendOnce(actor, AGENT_SETUP_FUNNEL_EVENTS.WORKFLOWS_CREATED, {
        ...workflows,
        workflowCount: progress.workflows.length,
      });
    }

    const inbox = completedAt(AgentSetupStepEnum.INBOX_LOADED);
    if (inbox) {
      await this.sendOnce(actor, AGENT_SETUP_FUNNEL_EVENTS.INBOX_LOADED, inbox);
    }

    if (progress.firstNotification) {
      await this.sendOnce(actor, AGENT_SETUP_FUNNEL_EVENTS.FIRST_NOTIFICATION_DELIVERED, {
        at: progress.firstNotification.deliveredAt,
      });
    }
  }

  private async sendOnce(
    actor: Actor,
    event: AgentSetupFunnelEvent,
    details: { at?: string; workflowCount?: number } = {}
  ): Promise<void> {
    const key = `${SENT_KEY_PREFIX}${actor.organizationId}:${event}`;
    if (this.remembered.has(key) || !this.cacheService.cacheEnabled()) return;

    try {
      // The path is read before the event is marked as sent: a read that fails then leaves the event for the next call.
      const chosen = await this.readPath(actor.organizationId);

      // Only the first caller sets the key, so two requests at the same moment send one event.
      const isFirst = await this.cacheService.setIfNotExist(key, '1', { ttl: AGENT_SETUP_FUNNEL_TTL_SECONDS });
      this.remember(key);
      if (!isFirst) return;

      const time = toEventTime(details.at);

      this.analyticsService.track(event, actor.userId ?? '', {
        _organization: actor.organizationId,
        setupPath: chosen?.path ?? AGENT_SETUP_PATH_UNKNOWN,
        ...(chosen?.codingAgent ? { codingAgent: chosen.codingAgent } : {}),
        // Mixpanel's own time of the event. Without it a step that is seen later counts as done later.
        ...(time !== undefined ? { time } : {}),
        ...(details.at ? { completedAt: details.at } : {}),
        ...(details.workflowCount !== undefined ? { workflowCount: details.workflowCount } : {}),
      });
    } catch (err) {
      this.logger.warn({ err }, 'Could not send a setup funnel event');
    }
  }

  private remember(key: string): void {
    if (this.remembered.size >= MAX_REMEMBERED) {
      this.remembered.clear();
    }
    this.remembered.add(key);
  }

  private async readPath(organizationId: string): Promise<ChosenPath | undefined> {
    const raw = await this.cacheService.get(`${PATH_KEY_PREFIX}${organizationId}`);
    if (!raw) return undefined;

    try {
      const parsed = JSON.parse(raw) as Partial<ChosenPath> | null;
      const path = AGENT_SETUP_PATHS.find((item) => item === parsed?.path);
      if (!path) return undefined;

      const codingAgent =
        typeof parsed?.codingAgent === 'string' && AGENT_SETUP_CODING_AGENT_PATTERN.test(parsed.codingAgent)
          ? parsed.codingAgent
          : undefined;

      return { path, ...(codingAgent ? { codingAgent } : {}) };
    } catch {
      return undefined;
    }
  }
}

/** The time Mixpanel gets for a step that happened at `at`, in milliseconds. Absent when Mixpanel would refuse it. */
function toEventTime(at: string | undefined): number | undefined {
  if (!at) return undefined;

  const time = Date.parse(at);
  const now = Date.now();

  return Number.isFinite(time) && time <= now && now - time <= MAX_EVENT_AGE_MS ? time : undefined;
}
