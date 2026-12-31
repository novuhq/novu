import {
  AGENT_PLATFORM_EVENTS_SUGGESTIONS,
  AGENT_PLATFORM_EVENTS_WILDCARD,
  AgentPlatformEnum,
  ChatProviderIdEnum,
  FeatureFlagsKeysEnum,
  validateAgentPlatformEventsForward,
} from '@novu/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { RiInformationLine } from 'react-icons/ri';
import {
  type AgentIntegrationLink,
  type AgentResponse,
  getAgentIntegrationsQueryKey,
  updateAgentIntegrationPlatformEvents,
} from '@/api/agents';
import { Button } from '@/components/primitives/button';
import { showErrorToast, showSuccessToast } from '@/components/primitives/sonner-helpers';
import { TagInput } from '@/components/primitives/tag-input';
import { requireEnvironment, useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { DetailSection } from './agent-connected-details-shell';

/** Providers whose events Novu can forward today, and the platform each one maps to. */
const PLATFORM_BY_PROVIDER: Partial<Record<string, AgentPlatformEnum>> = {
  [ChatProviderIdEnum.Slack]: AgentPlatformEnum.SLACK,
};

const SETUP_HINT: Partial<Record<AgentPlatformEnum, string>> = {
  [AgentPlatformEnum.SLACK]:
    'Also subscribe to these events in your Slack app (Event Subscriptions → Subscribe to bot events). For ' +
    'link_shared, add your domains under App unfurl domains and the links:read and links:write scopes. ' +
    'message.channels and message.groups forward the channel messages that do not mention the agent.',
};

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

type AgentPlatformEventsSectionProps = {
  agent: AgentResponse;
  integrationLink: AgentIntegrationLink;
  providerId: string;
};

/**
 * Which platform events Novu forwards to the bridge as `onPlatformEvent` (e.g. Slack `link_shared` for unfurling).
 * Only for agents on the customer's own app, behind `IS_AGENT_PLATFORM_EVENTS_ENABLED`.
 */
export function AgentPlatformEventsSection({ agent, integrationLink, providerId }: AgentPlatformEventsSectionProps) {
  const isEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_AGENT_PLATFORM_EVENTS_ENABLED);
  const { currentEnvironment } = useEnvironment();
  const queryClient = useQueryClient();
  const platform = PLATFORM_BY_PROVIDER[providerId];
  const saved = useMemo(() => integrationLink.platformEvents?.forward ?? [], [integrationLink.platformEvents?.forward]);
  const [forward, setForward] = useState<string[]>(saved);

  useEffect(() => {
    setForward(saved);
  }, [saved]);

  const problems = platform ? validateAgentPlatformEventsForward(platform, forward) : [];
  const isDirty = !sameList(forward, saved);

  const { mutate, isPending } = useMutation({
    mutationFn: (next: string[]) =>
      updateAgentIntegrationPlatformEvents(
        requireEnvironment(currentEnvironment, 'No environment selected'),
        agent.identifier,
        integrationLink._id,
        next
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: getAgentIntegrationsQueryKey(currentEnvironment?._id, agent.identifier),
      });
      showSuccessToast('Platform events updated');
    },
    onError: (err: Error) => {
      showErrorToast(err.message, 'Failed to update platform events');
    },
  });

  if (!isEnabled || !platform) {
    return null;
  }

  const ownApp = agent.runtime !== 'managed' && agent.runtime !== 'human_relay';

  return (
    <DetailSection
      title="Platform events"
      action={
        ownApp ? (
          <Button
            size="2xs"
            variant="secondary"
            mode="outline"
            disabled={!isDirty || problems.length > 0 || isPending}
            isLoading={isPending}
            onClick={() => mutate(forward)}
          >
            Save
          </Button>
        ) : undefined
      }
    >
      {ownApp ? (
        <div className="flex flex-col gap-3">
          <p className="text-fg-subtle text-label-xsmall-plus leading-4">
            Forward events Novu doesn&apos;t handle to your bridge&apos;s <code>onPlatformEvent</code> handler, and call
            the platform&apos;s API from it with <code>ctx.platformApi</code>. Use{' '}
            <code>{AGENT_PLATFORM_EVENTS_WILDCARD}</code> to forward every unhandled event (this can be a lot of
            traffic). It leaves out channel messages, which you add by name.
          </p>
          <TagInput
            value={forward}
            suggestions={[...(AGENT_PLATFORM_EVENTS_SUGGESTIONS[platform] ?? []), AGENT_PLATFORM_EVENTS_WILDCARD]}
            onChange={setForward}
            placeholder="Add an event type, e.g. link_shared"
            hasError={problems.length > 0}
            aria-label="Forwarded platform events"
          />
          {problems.length > 0 ? (
            <p className="text-error-base text-label-xsmall-plus leading-4">{problems[0]}</p>
          ) : null}
          {SETUP_HINT[platform] ? (
            <p className="text-fg-muted text-label-xsmall-plus flex items-start gap-1 leading-4">
              <RiInformationLine className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{SETUP_HINT[platform]}</span>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-fg-subtle text-label-xsmall-plus leading-4">
          Platform events are available when you connect your own app to this agent.
        </p>
      )}
    </DetailSection>
  );
}
