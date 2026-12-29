import { JSONSchema7 } from 'json-schema';
import type { FilteredValues } from '@/components/data-privacy/filtered-value';

export type EditableJsonViewerProps = {
  // biome-ignore lint/suspicious/noExplicitAny: Existing editor data typing is outside this change.
  value: any;
  // biome-ignore lint/suspicious/noExplicitAny: Existing editor data typing is outside this change.
  onChange: (updatedData: any) => void;
  className?: string;
  schema?: JSONSchema7;
  isReadOnly?: boolean;
  /** Draws the values Filter replaced, as the item's note lists them, as the Filtered value chip. */
  filtered?: FilteredValues;
};

export type SingleClickEditableValueProps = {
  // biome-ignore lint/suspicious/noExplicitAny: Existing editor data typing is outside this change.
  value: any;
  // biome-ignore lint/suspicious/noExplicitAny: Existing editor data typing is outside this change.
  setValue?: (value: any) => void;
  setIsEditing?: (editing: boolean) => void;
  customNodeProps?: { type?: string };
};

export type CustomTextEditorProps = {
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
};
