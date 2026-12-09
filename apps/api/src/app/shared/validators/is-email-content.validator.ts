import { EmailBlockTypeEnum, IEmailBlock, TextAlignEnum } from '@novu/shared';
import { ValidateBy, ValidationOptions } from 'class-validator';

const EMAIL_BLOCK_TYPES: readonly string[] = Object.values(EmailBlockTypeEnum);
const TEXT_ALIGN_VALUES: readonly string[] = Object.values(TextAlignEnum);

export function isEmailContent(value: unknown): value is string | IEmailBlock[] {
  if (typeof value === 'string') {
    return true;
  }

  return Array.isArray(value) && value.every(isEmailBlock);
}

export function IsEmailContent(validationOptions?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isEmailContent',
      validator: {
        validate: (value: unknown): boolean => isEmailContent(value),
        defaultMessage: (): string => '$property must be a string or an array of email blocks',
      },
    },
    validationOptions
  );
}

function isEmailBlock(value: unknown): value is IEmailBlock {
  if (!isPlainObject(value)) {
    return false;
  }

  const { type, content, url, styles } = value;

  if (typeof type !== 'string' || !EMAIL_BLOCK_TYPES.includes(type)) {
    return false;
  }

  if (typeof content !== 'string') {
    return false;
  }

  if (url !== undefined && url !== null && typeof url !== 'string') {
    return false;
  }

  return styles === undefined || styles === null || isEmailBlockStyles(styles);
}

function isEmailBlockStyles(value: unknown): boolean {
  if (!isPlainObject(value)) {
    return false;
  }

  const { textAlign } = value;

  return textAlign === undefined || (typeof textAlign === 'string' && TEXT_ALIGN_VALUES.includes(textAlign));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
