import { arrayOf, defineRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import {
  AgentSetupFirstNotificationDto,
  AgentSetupInboxDto,
  AgentSetupProgressResponseDto,
  AgentSetupStepProgressDto,
  AgentSetupWorkflowDto,
} from './agent-setup-progress.dto';

/**
 * The progress carries the text of the first notification. That text follows "Message content", as on the message
 * routes. The rest is what the agent did and identifiers, which those routes also show.
 */
export const AgentSetupProgressResponseDtoRedactor = defineRedactor<AgentSetupProgressResponseDto>(
  {
    steps: arrayOf(
      defineRedactor<AgentSetupStepProgressDto>(
        { id: 'visible', status: 'visible', completedAt: 'visible', note: 'visible' },
        'AgentSetupStepProgressDto'
      )
    ),
    currentStep: 'visible',
    workflows: arrayOf(
      defineRedactor<AgentSetupWorkflowDto>({ workflowId: 'visible', name: 'visible' }, 'AgentSetupWorkflowDto')
    ),
    lastActivityAt: 'visible',
    inbox: defineRedactor<AgentSetupInboxDto>(
      { subscriberId: 'visible', origin: 'visible', context: 'visible', theme: 'visible' },
      'AgentSetupInboxDto'
    ),
    firstNotification: defineRedactor<AgentSetupFirstNotificationDto>(
      {
        workflowId: 'visible',
        subject: DataClassEnum.MESSAGE_CONTENT,
        body: DataClassEnum.MESSAGE_CONTENT,
        deliveredAt: 'visible',
      },
      'AgentSetupFirstNotificationDto'
    ),
  },
  'AgentSetupProgressResponseDto'
);
