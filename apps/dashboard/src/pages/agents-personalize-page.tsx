import { motion } from 'motion/react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { RiExpandUpDownLine } from 'react-icons/ri';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AgentOnboardingPreview } from '@/components/onboarding/agent-onboarding-preview';
import { OnboardingContinueFooter } from '@/components/onboarding/onboarding-continue-footer';
import { OnboardingShell } from '@/components/onboarding/onboarding-shell';
import { ChannelChip } from '@/components/onboarding/personalize/channel-chip';
import {
  AGENT_AUDIENCE_OPTIONS,
  AGENT_CHANNEL_OPTIONS,
  AGENT_INTERACTION_OPTIONS,
  AGENT_READINESS_OPTIONS,
  type AgentAudience,
  type AgentChannel,
  type AgentInteraction,
  type AgentReadiness,
  type PersonalizeOption,
} from '@/components/onboarding/personalize/personalize-options';
import { OnboardingStepHeader } from '@/components/onboarding/step-header';
import { PageMeta } from '@/components/page-meta';
import { Label } from '@/components/primitives/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { useAuth } from '@/context/auth/hooks';
import { useAreConversationalAgentsAvailable } from '@/hooks/use-are-conversational-agents-available';
import { useLaunchDarklyReady } from '@/hooks/use-feature-flag';
import { useOnboardingProvisioningActive, useOnboardingProvisioningDismiss } from '@/hooks/use-onboarding-provisioning';
import { useTelemetry } from '@/hooks/use-telemetry';
import { beginOnboardingProvisioning, isOnboardingProvisioningActive } from '@/utils/connect/onboarding-session';
import { readPendingProductType } from '@/utils/product-type-pending';
import { ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';

type PersonalizeLocationState = {
  /** Set when setup returns a `product_type=agents` user whose pending marker was already cleared. */
  suppressBack?: boolean;
};

type SetupHandoffState = {
  from: 'personalize';
  suppressPersonalizeBack: boolean;
};

const PAGE_TITLE = 'Help us personalize your experience';

/**
 * Wraps each question so it rises into place as the previous answer reveals it. Hidden questions
 * stay mounted so the column keeps its full height — otherwise the vertically centered layout would
 * drag the title and step header upwards every time an answer revealed the next question.
 */
function RevealedField({ isRevealed, children }: { isRevealed: boolean; children: ReactNode }) {
  return (
    <motion.div
      inert={!isRevealed}
      initial={false}
      animate={{ opacity: isRevealed ? 1 : 0, y: isRevealed ? 0 : 12 }}
      transition={{ duration: 0.28, ease: [0.4, 0, 0.2, 1] }}
    >
      {children}
    </motion.div>
  );
}

function QuestionSelect<TValue extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: PersonalizeOption<TValue>[];
  value: TValue | undefined;
  onChange: (value: TValue) => void;
}) {
  // The trigger is a button, not a form control, so the label has to be associated explicitly.
  const labelId = useId();

  return (
    <div className="flex max-w-[350px] flex-col gap-1.5">
      <Label id={labelId} className="text-fg-subtle cursor-default font-normal">
        {label}
      </Label>
      <Select value={value} onValueChange={(next) => onChange(next as TValue)}>
        <SelectTrigger
          size="2xs"
          aria-labelledby={labelId}
          rightIcon={<RiExpandUpDownLine className="text-fg-muted size-4" />}
        >
          <SelectValue placeholder="Select an option" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ChannelQuestion({
  selected,
  onToggle,
}: {
  selected: AgentChannel[];
  onToggle: (value: AgentChannel) => void;
}) {
  const labelId = useId();

  return (
    <fieldset aria-labelledby={labelId} className="flex flex-col gap-2 border-0 p-0">
      <Label id={labelId} className="text-fg-subtle cursor-default font-normal">
        Where do you want to connect your agent?
      </Label>
      <div className="flex max-w-[400px] flex-wrap gap-2">
        {AGENT_CHANNEL_OPTIONS.map((option) => (
          <ChannelChip
            key={option.value}
            label={option.label}
            icon={option.icon}
            accent={option.accent}
            isSelected={selected.includes(option.value)}
            onToggle={() => onToggle(option.value)}
          />
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Optional single-select chips. Clicking the selected chip again clears the answer so the
 * question stays skippable without a required pick.
 */
function InteractionQuestion({
  selected,
  onSelect,
}: {
  selected: AgentInteraction | undefined;
  onSelect: (value: AgentInteraction) => void;
}) {
  const labelId = useId();

  return (
    <fieldset aria-labelledby={labelId} className="flex flex-col gap-2 border-0 p-0">
      <Label id={labelId} className="text-fg-subtle cursor-default font-normal">
        How should users interact with your agent?
      </Label>
      <div className="flex max-w-[400px] flex-wrap gap-2">
        {AGENT_INTERACTION_OPTIONS.map((option) => (
          <ChannelChip
            key={option.value}
            label={option.label}
            icon={option.icon}
            accent={option.accent}
            isSelected={selected === option.value}
            onToggle={() => onSelect(option.value)}
          />
        ))}
      </div>
    </fieldset>
  );
}

export function AgentsPersonalizePage() {
  const areAgentsAvailable = useAreConversationalAgentsAvailable();
  const isLaunchDarklyReady = useLaunchDarklyReady();
  const { currentOrganization } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const telemetry = useTelemetry();
  const provisioningActive = useOnboardingProvisioningActive();

  const [readiness, setReadiness] = useState<AgentReadiness | undefined>(undefined);
  const [audience, setAudience] = useState<AgentAudience | undefined>(undefined);
  const [channels, setChannels] = useState<AgentChannel[]>([]);
  const [interaction, setInteraction] = useState<AgentInteraction | undefined>(undefined);

  // `product_type=agents` signups land here without ever seeing the picker, so sending them "back"
  // to it would push them into a screen that defaults to Inbox and reverses their choice. Setup may
  // clear the pending marker before returning here — `suppressBack` keeps that provenance.
  const [pendingAgentsProduct] = useState(() => readPendingProductType() === 'agents');
  const suppressBack =
    pendingAgentsProduct || (location.state as PersonalizeLocationState | null)?.suppressBack === true;
  const canGoBack = !suppressBack;
  // Only wind down a loader we inherited. Arming this for the loader `handleContinue` starts would
  // race the navigation and could clear it while this page is still mounted.
  const [inheritedLoader] = useState(isOnboardingProvisioningActive);

  useOnboardingProvisioningDismiss({ isReady: inheritedLoader, fallbackVariant: 'agents' });

  useEffect(() => {
    telemetry(TelemetryEvent.ONBOARDING_PERSONALIZE_PAGE_VIEWED);
  }, [telemetry]);

  const handleReadinessChange = (value: AgentReadiness) => {
    setReadiness(value);
    telemetry(TelemetryEvent.ONBOARDING_PERSONALIZE_ANSWERED, { question: 'agent_readiness', value });
  };

  const handleAudienceChange = (value: AgentAudience) => {
    setAudience(value);
    telemetry(TelemetryEvent.ONBOARDING_PERSONALIZE_ANSWERED, { question: 'agent_audience', value });
  };

  const handleChannelToggle = (value: AgentChannel) => {
    const isSelected = channels.includes(value);

    setChannels((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
    );
    telemetry(TelemetryEvent.ONBOARDING_PERSONALIZE_ANSWERED, {
      question: 'agent_channels',
      value,
      selected: !isSelected,
    });
  };

  const handleInteractionSelect = (value: AgentInteraction) => {
    const next = interaction === value ? undefined : value;

    setInteraction(next);
    telemetry(TelemetryEvent.ONBOARDING_PERSONALIZE_ANSWERED, {
      question: 'agent_interaction',
      value,
      selected: next !== undefined,
    });
  };

  const handleContinue = () => {
    telemetry(TelemetryEvent.ONBOARDING_PERSONALIZE_SUBMITTED, {
      agentReadiness: readiness,
      agentAudience: audience,
      agentChannels: channels,
      agentInteraction: interaction,
    });
    // The agents setup page waits on the org, so the loader plays across that hand-off.
    beginOnboardingProvisioning('agents');
    const setupState: SetupHandoffState = {
      from: 'personalize',
      suppressPersonalizeBack: suppressBack,
    };
    void navigate(ROUTES.AGENTS_SETUP, { state: setupState });
  };

  // Hold before redirecting: the agents flag defaults to false until LaunchDarkly finishes its
  // first load, and `product_type=agents` landings have no provisioning overlay to cover that gap.
  // Also wait for the org so LD can identify against it before a false flag is treated as final.
  const awaitingAgentsGate = !areAgentsAvailable && pendingAgentsProduct && !currentOrganization?._id;

  if (provisioningActive || !isLaunchDarklyReady || awaitingAgentsGate) {
    return null;
  }

  if (!areAgentsAvailable) {
    return <Navigate to={ROUTES.INBOX_USECASE} replace />;
  }

  const leftContent = (
    <>
      <PageMeta title={PAGE_TITLE} />
      <OnboardingStepHeader
        current={2}
        total={3}
        onBack={canGoBack ? () => navigate(ROUTES.USECASE_SELECT) : undefined}
      />

      <h1 className="text-foreground text-label-lg text-xl font-normal">{PAGE_TITLE}</h1>
      <p className="text-fg-muted text-label-xs mt-2 max-w-[340px] font-normal">
        Tell us about the agent you want to connect and how it should reach users.
      </p>

      <div className="mt-6 flex max-w-[400px] flex-col gap-7">
        <QuestionSelect
          label="Do you already have an agent to connect?"
          options={AGENT_READINESS_OPTIONS}
          value={readiness}
          onChange={handleReadinessChange}
        />

        <RevealedField isRevealed={Boolean(readiness)}>
          <QuestionSelect
            label="Who should your agent communicate with?"
            options={AGENT_AUDIENCE_OPTIONS}
            value={audience}
            onChange={handleAudienceChange}
          />
        </RevealedField>

        <RevealedField isRevealed={Boolean(audience)}>
          <ChannelQuestion selected={channels} onToggle={handleChannelToggle} />
        </RevealedField>

        <RevealedField isRevealed={Boolean(audience)}>
          <InteractionQuestion selected={interaction} onSelect={handleInteractionSelect} />
        </RevealedField>
      </div>

      <RevealedField isRevealed={Boolean(audience)}>
        <OnboardingContinueFooter onContinue={handleContinue} />
      </RevealedField>
    </>
  );

  return <OnboardingShell left={leftContent} right={<AgentOnboardingPreview />} />;
}
