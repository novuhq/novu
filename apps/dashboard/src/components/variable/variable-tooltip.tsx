import React, { PropsWithChildren } from 'react';
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '../primitives/tooltip';
import { validateEnhancedDigestFilters } from './utils';

type Props = PropsWithChildren<{
  issues?: ReturnType<typeof validateEnhancedDigestFilters>;
  isNotInSchema?: boolean;
  errorMessage?: string;
}>;

export function VariableTooltip({ issues, isNotInSchema, errorMessage, children }: Props) {
  const [isHovered, setIsHovered] = React.useState(false);
  const hasTooltip = !!issues || isNotInSchema;

  return (
    <Tooltip open={isHovered && hasTooltip}>
      <TooltipTrigger asChild>
        <div
          className="inline-flex h-full max-h-full min-h-0 items-center"
          onMouseLeave={() => setIsHovered(false)}
          onMouseEnter={() => setIsHovered(true)}
        >
          {children}
        </div>
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent side="top" className="border-neutral-200 bg-subtle border p-0.5 shadow-sm">
          <div className="border-base/70 text-[10px] leading-3.5 font-medium text-fg-muted rounded-sm border bg-white p-1">
            {issues && (
              <span className="text-error-base">
                {issues.name}: {issues.message}
              </span>
            )}
            {!issues && isNotInSchema && errorMessage && <span className="text-error-base">Error: {errorMessage}</span>}
          </div>
        </TooltipContent>
      </TooltipPortal>
    </Tooltip>
  );
}
