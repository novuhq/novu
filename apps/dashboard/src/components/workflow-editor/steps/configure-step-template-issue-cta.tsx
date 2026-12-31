import { RuntimeIssue, StepResponseDto } from '@novu/shared';
import { PropsWithChildren } from 'react';
import { RiArrowRightUpLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { Button } from '@/components/primitives/button';
import { SidebarContent } from '@/components/side-navigation/sidebar';
import TruncatedText from '@/components/truncated-text';
import { titleize } from '@/utils/titleize';
import { cn } from '@/utils/ui';
import { ExternalLink } from '../../shared/external-link';

export const ConfigureStepTemplateIssuesContainer = (props: PropsWithChildren) => {
  const { children } = props;

  return (
    <SidebarContent className="gap-2">
      <div className="flex items-center justify-between">
        <span className="text-label-xsmall-plus">Action required</span>
        <ExternalLink
          variant="text"
          underline={false}
          href="https://docs.novu.co/framework/typescript/steps/inApp"
          className="text-xs"
        >
          <span>Help?</span>
        </ExternalLink>
      </div>
      {children}
    </SidebarContent>
  );
};

type ConfigureStepTemplateIssueCtaProps = {
  step: StepResponseDto;
  issue: RuntimeIssue;
  type: 'error' | 'info';
};

export const ConfigureStepTemplateIssueCta = (props: ConfigureStepTemplateIssueCtaProps) => {
  const { step, issue, type } = props;
  const isError = type === 'error';

  const linkTo = isError ? './editor' : '/integrations';

  // Not every blocking content issue maps to a variable (e.g. chat card platform-limit findings have
  // no `variableName`) — fall back to a generic title so we never render "Invalid variable: undefined".
  const errorTitle = issue.variableName ? `Invalid variable: ${issue.variableName}` : 'Invalid content';
  const truncatedTextContent = isError
    ? errorTitle
    : `${titleize(step.type?.replace('_', ' ') || '')} provider not connected`;

  return (
    <Link to={linkTo} relative="path" state={{ stepType: step.type }}>
      <Button
        size="sm"
        variant="secondary"
        mode="outline"
        className="flex h-full w-full justify-start gap-3 py-2 text-xs"
        type="button"
      >
        <span className={cn(`h-full min-w-1 rounded-full`, { 'bg-error-base': isError, 'bg-neutral-300': !isError })} />
        <div className="flex flex-col items-start gap-0.5 overflow-hidden">
          <TruncatedText className="w-full text-left font-medium">{truncatedTextContent}</TruncatedText>
          <p className="text-fg-muted text-left text-wrap">{issue.message}</p>
        </div>
        <RiArrowRightUpLine
          className={cn(`mb-auto ml-auto size-4 shrink-0`, {
            'text-fg-error': isError,
            'text-fg-subtle': !isError,
          })}
        />
      </Button>
    </Link>
  );
};
