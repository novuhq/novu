import type { AgentApprovalPart } from '@novu/js';
import { Button } from '@/components/primitives/button';
import { useEnvironment } from '@/context/environment/hooks';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { describeCopilotChange, getApprovalIntegrationId } from './copilot-approval';
import { isCredentialRequest } from './copilot-credential';
import { CopilotCredentialCard } from './copilot-credential-card';
import { useCopilotWebChat } from './copilot-web-chat-context';

/**
 * A change the Copilot wants to make outside the workflow editor. It runs only after Approve; Reject tells the
 * Copilot nothing was changed. Once decided, the card shrinks to a one-line record. A request for a subscriber's
 * credential is a masked form instead, which saves before it approves.
 */
export function CopilotApprovalBlock({ part }: { part: AgentApprovalPart }) {
  return isCredentialRequest(part.toolName) ? (
    <CopilotCredentialCard part={part} />
  ) : (
    <CopilotChangeApproval part={part} />
  );
}

function CopilotChangeApproval({ part }: { part: AgentApprovalPart }) {
  const { respondToApproval, pendingApprovalId } = useCopilotWebChat();
  const { environments, currentEnvironment } = useEnvironment();
  const { integrations } = useFetchIntegrations();

  const integrationId = getApprovalIntegrationId(part);
  const integration = integrationId ? integrations?.find((candidate) => candidate._id === integrationId) : undefined;
  // The list holds the integrations of every environment, so the name comes from the integration's own environment.
  const environment = integration
    ? environments?.find((candidate) => candidate._id === integration._environmentId)
    : undefined;
  // A subscriber change acts in the environment open in the dashboard, which the thread belongs to.
  const change = describeCopilotChange(
    part,
    { name: integration?.name, environmentName: environment?.name },
    currentEnvironment?.name
  );

  if (part.state !== 'pending') {
    // "Not approved", not "Rejected": a request the user left unanswered by sending a new message expires as denied.
    return (
      <p className="text-xs leading-4 text-text-soft">
        {part.state === 'approved' ? 'Approved' : 'Not approved'}: {change}.
      </p>
    );
  }

  const isResponding = pendingApprovalId === part.approvalId;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-stroke-soft bg-bg-weak p-3">
      <p className="text-xs font-medium leading-4 text-text-strong">Approve this change?</p>
      <p className="text-xs leading-4 text-text-soft">{change}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="2xs"
          variant="secondary"
          mode="outline"
          disabled={isResponding}
          onClick={() => void respondToApproval(part.approvalId, 'denied')}
        >
          Reject
        </Button>
        <Button
          type="button"
          size="2xs"
          variant="primary"
          mode="filled"
          disabled={isResponding}
          onClick={() => void respondToApproval(part.approvalId, 'approved')}
        >
          Approve
        </Button>
      </div>
    </div>
  );
}
