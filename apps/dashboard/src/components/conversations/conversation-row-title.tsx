import { isHiddenValue } from '@novu/shared';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { toPlainTextPreview } from './conversation-text-preview';

/** A conversation's title as a row shows it, or the Hidden value chip while Hide hides it. */
export function ConversationRowTitle({ title }: { title: string }) {
  if (isHiddenValue(title)) {
    return <HiddenValue />;
  }

  const preview = toPlainTextPreview(title) || 'Untitled conversation';

  return (
    <span dir="auto" title={preview} className="text-fg-subtle text-label-xs min-w-0 truncate text-left font-medium">
      {preview}
    </span>
  );
}
