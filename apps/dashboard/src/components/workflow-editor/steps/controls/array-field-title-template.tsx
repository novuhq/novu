import { ArrayFieldTitleProps } from '@rjsf/utils';

export const ArrayFieldTitleTemplate = (props: ArrayFieldTitleProps) => {
  return <legend className="text-fg-muted px-1 text-xs">{props.title}</legend>;
};
