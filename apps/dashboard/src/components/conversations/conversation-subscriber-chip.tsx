import { HiddenAvatarStack } from '@/components/data-privacy/hidden-avatar';
import type { ConversationSubscriberChip } from './conversation-subscriber';
import { ParticipantAvatar } from './participant-avatar';

/** Who a conversation is with, as a row shows it (`getSubscriberChip`). */
export function SubscriberChip({ chip }: { chip: ConversationSubscriberChip }) {
  return (
    <div className="flex max-w-[150px] items-center gap-1 rounded border border-stroke-soft bg-[#fbfbfb] px-1 py-0.5">
      {chip.type === 'hiddenGroup' ? (
        <HiddenAvatarStack size={16} />
      ) : (
        <>
          <ParticipantAvatar subscriber={chip.subscriber} size={16} />
          <span className="text-text-strong font-code min-w-0 truncate text-xs font-medium">{chip.label}</span>
        </>
      )}
    </div>
  );
}
