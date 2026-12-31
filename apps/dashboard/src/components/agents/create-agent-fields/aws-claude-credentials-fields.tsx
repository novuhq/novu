import { AWS_CLAUDE_COMMERCIAL_REGIONS } from '@novu/shared';
import { useId, useState } from 'react';
import { RiArrowRightUpLine, RiEyeLine, RiEyeOffLine, RiInformation2Line } from 'react-icons/ri';
import { Input } from '@/components/primitives/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { AWS_CLAUDE_API_KEYS_HREF, AWS_CLAUDE_SETUP_HREF, type CreateAgentFormErrors } from './types';

type AwsClaudeCredentialsFieldsProps = {
  region: string;
  externalWorkspaceId: string;
  apiKey: string;
  errors: CreateAgentFormErrors;
  disabled?: boolean;
  onRegionChange: (next: string) => void;
  onExternalWorkspaceIdChange: (next: string) => void;
  onApiKeyChange: (next: string) => void;
};

export function AwsClaudeCredentialsFields({
  region,
  externalWorkspaceId,
  apiKey,
  errors,
  disabled,
  onRegionChange,
  onExternalWorkspaceIdChange,
  onApiKeyChange,
}: AwsClaudeCredentialsFieldsProps) {
  const formId = useId();
  const regionId = `${formId}-region`;
  const workspaceIdInputId = `${formId}-workspace-id`;
  const apiKeyId = `${formId}-api-key`;
  const [showSecret, setShowSecret] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <label htmlFor={regionId} className="text-fg-subtle text-label-xsmall-plus">
          AWS Region
        </label>
        <Select value={region || undefined} onValueChange={onRegionChange} disabled={disabled}>
          <SelectTrigger id={regionId} size="2xs" aria-invalid={Boolean(errors.region)}>
            <SelectValue placeholder="Select a region…" />
          </SelectTrigger>
          <SelectContent>
            {AWS_CLAUDE_COMMERCIAL_REGIONS.map((value) => (
              <SelectItem key={value} value={value}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errors.region ? (
          <p className="text-error-base text-label-xsmall-plus" role="alert">
            {errors.region}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-px">
          <label htmlFor={workspaceIdInputId} className="text-fg-subtle text-label-xsmall-plus">
            Workspace ID
          </label>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="text-fg-muted ml-0.5 inline-flex cursor-default items-center"
                aria-label="Workspace ID help"
              >
                <RiInformation2Line className="size-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              Required for Claude Platform on AWS. Find your `wrkspc_…` id under Workspaces in the AWS Console.
            </TooltipContent>
          </Tooltip>
          <div className="ml-auto">
            <a
              href={AWS_CLAUDE_SETUP_HREF}
              target="_blank"
              rel="noreferrer noopener"
              className="text-fg-subtle hover:text-fg-base inline-flex items-center gap-0.5 text-label-xsmall-plus"
            >
              Find Workspace ID
              <RiArrowRightUpLine className="size-3.5" aria-hidden />
            </a>
          </div>
        </div>
        <Input
          id={workspaceIdInputId}
          size="xs"
          value={externalWorkspaceId}
          onChange={(e) => onExternalWorkspaceIdChange(e.target.value)}
          placeholder="wrkspc_..."
          className="font-mono"
          disabled={disabled}
          hasError={Boolean(errors.externalWorkspaceId)}
        />
        {errors.externalWorkspaceId ? (
          <p className="text-error-base text-label-xsmall-plus" role="alert">
            {errors.externalWorkspaceId}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-px">
          <label htmlFor={apiKeyId} className="text-fg-subtle text-label-xsmall-plus">
            AWS API Key
          </label>
          <div className="ml-auto">
            <a
              href={AWS_CLAUDE_API_KEYS_HREF}
              target="_blank"
              rel="noreferrer noopener"
              className="text-fg-subtle hover:text-fg-base inline-flex items-center gap-0.5 text-label-xsmall-plus"
            >
              Generate API Key
              <RiArrowRightUpLine className="size-3.5" aria-hidden />
            </a>
          </div>
        </div>
        <Input
          id={apiKeyId}
          size="xs"
          type={showSecret ? 'text' : 'password'}
          value={apiKey}
          onChange={(e) => onApiKeyChange(e.target.value)}
          placeholder="Paste the AWS Claude Platform API key..."
          hasError={Boolean(errors.apiKey)}
          disabled={disabled}
          className="font-mono"
          inlineTrailingNode={
            <button
              type="button"
              onClick={() => setShowSecret((prev) => !prev)}
              aria-label={showSecret ? 'Hide API key' : 'Show API key'}
            >
              {showSecret ? <RiEyeOffLine className="text-fg-subtle" /> : <RiEyeLine className="text-fg-subtle" />}
            </button>
          }
        />
        {errors.apiKey ? (
          <p className="text-error-base text-label-xsmall-plus" role="alert">
            {errors.apiKey}
          </p>
        ) : null}
      </div>
    </div>
  );
}
