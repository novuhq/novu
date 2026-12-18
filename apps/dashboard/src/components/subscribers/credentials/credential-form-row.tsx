import { useId, useState } from 'react';
import { CopyButton } from '@/components/primitives/copy-button';
import { CredentialFieldActions } from './credential-field-actions';
import {
  CREDENTIAL_CARD_CLASS,
  CREDENTIAL_FIELD_BOX_CLASS,
  CREDENTIAL_FIELD_LABEL_CLASS,
  CREDENTIAL_HOVER_ACTIONS_CLASS,
  type CredentialField,
} from './credential-fields';
import { getCredentialDisplayValue, getSavedSecret } from './credential-masking';
import { CredentialValueInput } from './credential-value-input';
import { useCredentialFormDraft } from './use-credential-form-draft';

const iconButtonClassName = 'p-0.5 hover:bg-transparent';

/** Leaves room for the actions laid over the right of the value. */
function getFieldPaddingClass(showItemActions: boolean, isEditing: boolean, hasCopy: boolean): string {
  if (showItemActions) {
    return isEditing ? 'pr-14' : 'pr-16';
  }

  return hasCopy ? 'pr-7' : '';
}

type CredentialFormRowProps = {
  fields: CredentialField[];
  /** Human-readable entity name for a11y labels, e.g. "Slack credential". */
  ariaEntity: string;
  readOnly: boolean;
  /** When false (default), credential values are partially masked in display mode. */
  valuesVisible?: boolean;
  onSave: (values: Record<string, string>) => Promise<boolean>;
  onDelete: () => void;
};

/**
 * A single credential rendered as labeled read-only values that flip to inline inputs.
 * Actions stay in one row and swap from copy · edit · delete to check · close on edit.
 */
export function CredentialFormRow({
  fields,
  ariaEntity,
  readOnly,
  valuesVisible = false,
  onSave,
  onDelete,
}: CredentialFormRowProps) {
  const baseId = useId();
  const [isEditing, setIsEditing] = useState(false);

  const { draft, setField, showErrors, isSaving, hasUnsavedCredential, save, cancel, resetDraft } =
    useCredentialFormDraft({
      fields,
      onSave,
      onCancel: () => setIsEditing(false),
    });

  const handleEdit = () => {
    resetDraft(fields);
    setIsEditing(true);
  };

  const handleCancel = () => cancel();

  /** The first field carries the item's actions; the others only a copy action. */
  const renderFieldActions = (field: CredentialField, showItemActions: boolean, hasCopy: boolean) => {
    if (!showItemActions) {
      return hasCopy ? (
        <div
          className={`absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1 ${CREDENTIAL_HOVER_ACTIONS_CLASS}`}
        >
          <CopyButton
            valueToCopy={field.value}
            size="2xs"
            className={iconButtonClassName}
            ariaLabel={`Copy ${field.label}`}
          />
        </div>
      ) : null;
    }

    return (
      <CredentialFieldActions
        mode={isEditing ? 'edit' : 'view'}
        copyValue={hasCopy ? field.value : undefined}
        copyLabel={field.label}
        ariaEntity={ariaEntity}
        isSaving={isSaving}
        onEdit={isEditing ? undefined : handleEdit}
        onDelete={isEditing ? undefined : onDelete}
        onConfirm={isEditing ? save : undefined}
        onCancel={isEditing ? handleCancel : undefined}
      />
    );
  };

  return (
    <div className={CREDENTIAL_CARD_CLASS}>
      {hasUnsavedCredential && <span hidden data-dirty="true" />}
      {fields.map((field, index) => {
        const isFirst = index === 0;
        const showItemActions = !readOnly && isFirst;
        const value = isEditing ? (draft[field.key] ?? '') : field.value;
        const savedSecret = getSavedSecret(field.value);
        // A mask the API returned is not the secret, so there is nothing to copy.
        const hasCopy = !isEditing && field.value.length > 0 && !savedSecret;
        const showError = isEditing && showErrors && !field.optional && value.trim().length === 0;
        const fieldId = `${baseId}-${field.key}`;
        const paddingClass = getFieldPaddingClass(showItemActions, isEditing, hasCopy);

        return (
          <div key={field.key} className="flex min-w-0 flex-col gap-1">
            {isEditing ? (
              <label htmlFor={fieldId} className={CREDENTIAL_FIELD_LABEL_CLASS}>
                {field.label}
              </label>
            ) : (
              <span className={CREDENTIAL_FIELD_LABEL_CLASS}>{field.label}</span>
            )}
            <div className={isEditing ? 'relative' : `relative ${CREDENTIAL_FIELD_BOX_CLASS}`}>
              {isEditing ? (
                <CredentialValueInput
                  id={fieldId}
                  label={field.label}
                  value={value}
                  savedValue={savedSecret}
                  className={paddingClass}
                  savedClassName={paddingClass}
                  hasError={showError}
                  autoFocus={isFirst}
                  placeholder={field.optional ? 'Optional' : ''}
                  optional={field.optional}
                  onChange={(next) => setField(field.key, next)}
                />
              ) : (
                <span className={`min-w-0 flex-1 truncate ${paddingClass}`}>
                  {getCredentialDisplayValue(field.value, valuesVisible) || '-'}
                </span>
              )}
              {renderFieldActions(field, showItemActions, hasCopy)}
            </div>
            {showError && <span className="text-error-base text-2xs">{field.label} is required</span>}
          </div>
        );
      })}
    </div>
  );
}
