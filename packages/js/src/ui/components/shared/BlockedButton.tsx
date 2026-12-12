import type { JSX } from 'solid-js';
import { useStyle } from '../../helpers/useStyle';
import type { AllAppearanceKey } from '../../types';
import { Tooltip } from '../primitives/Tooltip';
import type { TooltipTriggerChildProps } from '../primitives/Tooltip/TooltipTrigger';

export const BlockedButton = (props: {
  hint: JSX.Element;
  appearanceKey: AllAppearanceKey;
  button: (triggerProps: TooltipTriggerChildProps) => JSX.Element;
}) => {
  const style = useStyle();

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild={props.button} />
      <Tooltip.Content
        class={style({
          key: props.appearanceKey,
          className:
            'nt-bg-foreground nt-p-2 nt-shadow-tooltip nt-rounded-lg nt-text-background nt-text-xs nt-max-w-[220px]',
        })}
      >
        {props.hint}
      </Tooltip.Content>
    </Tooltip.Root>
  );
};
