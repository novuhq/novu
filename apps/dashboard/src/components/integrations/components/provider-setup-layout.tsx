import type { IEnvironment } from '@novu/shared';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import type { ReactNode } from 'react';
import { RiArrowDownSLine, RiArrowRightSLine, RiShareBoxLine } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/primitives/collapsible';
import { EnvironmentBranchIcon } from '@/components/primitives/environment-branch-icon';
import { cn } from '@/utils/ui';
import { CARD_SHADOW } from './utils/store-styles';

/**
 * Building blocks of the provider setup layout in the "Connect {provider}" sheet: the environment, the
 * setup card with Quick setup / Manual, Advanced settings and the footer. Providers listed in
 * `usesProviderSetupLayout` use them.
 */

export type ProviderSetupMode = 'quick' | 'manual';

/** The environment the integration is created in: the one the dashboard is on, or the one a setup link names. */
export function SetupEnvironment({ environment }: { environment?: IEnvironment }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-label-xsmall-plus text-fg-base min-w-0 flex-1">Environment</span>
      {environment && (
        <span
          className={cn(
            'bg-base text-label-xsmall-plus text-fg-base flex h-7 shrink-0 items-center gap-1.5 overflow-hidden rounded-lg pl-1.5 pr-2.5',
            CARD_SHADOW
          )}
        >
          <EnvironmentBranchIcon environment={environment} size="xs" className="rounded-[3px] [&>svg]:size-2.5" />
          {environment.name}
        </span>
      )}
    </div>
  );
}

/** "SET UP {PROVIDER}" card: an eyebrow with the time it takes, then the setup steps on a white sheet. */
export function SetupCard({
  title,
  duration,
  mode,
  onModeChange,
  children,
  footer,
}: {
  title: string;
  duration?: string;
  /** Leave out for providers that only have one way to set up. */
  mode?: ProviderSetupMode;
  onModeChange?: (mode: ProviderSetupMode) => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="bg-subtle border-neutral-100 flex flex-col gap-0.5 rounded-[10px] border p-1">
      <div className="text-code-label-xsmall-plus font-code flex items-start px-2 py-1.5 uppercase tracking-[-0.24px]">
        <span className="text-fg-subtle flex-1">{title}</span>
        {duration && <span className="text-fg-muted shrink-0">{duration}</span>}
      </div>
      <div className={cn('bg-base flex flex-col overflow-hidden rounded-md', CARD_SHADOW)}>
        {mode && onModeChange && (
          <div className="px-5 pt-4">
            <SetupModeSwitch mode={mode} onChange={onModeChange} />
          </div>
        )}
        <div className="px-5 pb-1 pt-5">{children}</div>
        {footer}
      </div>
    </section>
  );
}

function SetupModeSwitch({ mode, onChange }: { mode: ProviderSetupMode; onChange: (mode: ProviderSetupMode) => void }) {
  return (
    <SetupSegmentedControl
      value={mode}
      onValueChange={onChange}
      aria-label="Setup mode"
      options={[
        { value: 'quick', label: 'Quick setup' },
        { value: 'manual', label: 'Manual' },
      ]}
    />
  );
}

/** Two or three options side by side, e.g. Quick setup / Manual or a provider's region. */
export function SetupSegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  disabled,
  id,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: { value: T; label: string }[];
  disabled?: boolean;
  id?: string;
  /** For a width other than the default: at least 188px, wider when a label needs it, every option the same width. */
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  // A radio group, so arrow keys move between the options and only the selected one is in the Tab order.
  return (
    <RadioGroupPrimitive.Root
      id={id}
      value={value}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next);
        if (option) onValueChange(option.value);
      }}
      disabled={disabled}
      orientation="horizontal"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cn(
        'inline-grid w-fit min-w-[188px] auto-cols-fr grid-flow-col gap-px rounded-[7px] bg-[#f4f4f5] p-px',
        className
      )}
    >
      {options.map((option) => (
        <RadioGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className={cn(
            'text-fg-subtle hover:text-fg-base flex h-7 items-center justify-center whitespace-nowrap rounded-md px-2 text-label-small-plus font-medium transition-colors disabled:cursor-not-allowed',
            'data-[state=checked]:bg-base data-[state=checked]:text-fg-base',
            'data-[state=checked]:shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_2px_-1px_rgba(0,0,0,0.08),0_2px_4px_0_rgba(0,0,0,0.04)]',
            'focus-visible:ring-neutral-950 outline-none focus-visible:ring-2'
          )}
        >
          {option.label}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

/** The grey tip with a bar on its left, under the setup steps. */
export function SetupTip({ children }: { children: ReactNode }) {
  return (
    <div className="px-5 pb-2">
      <div className="bg-subtle border-neutral-100 flex items-stretch gap-3 rounded-lg border px-3 py-2.5">
        <span className="w-1 shrink-0 rounded-full bg-neutral-500" aria-hidden="true" />
        <p className="text-label-xsmall-plus text-fg-subtle">
          <span className="text-fg-base">Tip:</span> {children}
        </p>
      </div>
    </div>
  );
}

export function SetupDocsLink({ href }: { href: string }) {
  return (
    <div className="px-[22px] py-3.5">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-label-xsmall-plus text-fg-subtle hover:text-fg-base inline-flex items-center gap-1.5 underline"
      >
        Learn more in docs
        <RiShareBoxLine className="size-3" />
      </a>
    </div>
  );
}

/** Collapsed by default: the name, identifier and the rest of the general settings. */
export function AdvancedSettings({ children }: { children: ReactNode }) {
  return (
    <Collapsible className="bg-subtle border-neutral-100 group/advanced rounded-[10px] border p-1">
      <div className={cn('bg-base overflow-hidden rounded-md', CARD_SHADOW)}>
        <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2.5 text-left">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-label-medium-plus text-fg-base">Advanced settings</span>
            <span className="text-paragraph-xsmall text-fg-muted">Name, identifier and advanced settings.</span>
          </span>
          <RiArrowDownSLine className="text-fg-subtle size-4 shrink-0 transition-transform group-data-[state=open]/advanced:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent className="border-base border-t p-3">{children}</CollapsibleContent>
      </div>
    </Collapsible>
  );
}

/** A titled, collapsible block of settings, e.g. "SLACK APP CREDENTIALS" in the manage drawer. */
export function SettingsSection({
  title,
  defaultOpen = false,
  action,
  summary,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  /** Shown next to the title while the section is collapsed, e.g. "Active · 2 conditions · slack-acme-hq". */
  summary?: ReactNode;
  /** Sits in the header next to the chevron, e.g. "Replace credentials"; clicking it doesn't collapse the section. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible
      defaultOpen={defaultOpen}
      className="bg-subtle border-neutral-100 group/section rounded-[10px] border p-1"
    >
      <div className="flex items-center gap-3">
        <CollapsibleTrigger className="text-code-label-xsmall-plus font-code text-fg-subtle flex flex-1 items-center gap-2 px-2 py-1.5 text-left uppercase tracking-[-0.24px]">
          <span className="flex-1">{title}</span>
          {summary && (
            <span className="text-paragraph-xsmall text-fg-muted min-w-0 truncate font-sans normal-case tracking-normal group-data-[state=open]/section:hidden">
              {summary}
            </span>
          )}
          {!action && (
            <RiArrowRightSLine className="text-fg-muted size-4 shrink-0 transition-transform group-data-[state=open]/section:rotate-90" />
          )}
        </CollapsibleTrigger>
        {action && (
          <div className="flex items-center gap-3 pr-2">
            {action}
            <CollapsibleTrigger aria-label={`Toggle ${title.toLowerCase()}`} className="flex items-center">
              <RiArrowRightSLine className="text-fg-muted size-4 shrink-0 transition-transform group-data-[state=open]/section:rotate-90" />
            </CollapsibleTrigger>
          </div>
        )}
      </div>
      {/* Kept mounted while collapsed: react-hook-form skips the rules of unmounted fields, so a collapsed section
          could otherwise be saved with a required field left empty. Radix hides it while closed. */}
      <CollapsibleContent forceMount className="data-[state=closed]:hidden">
        <div className={cn('bg-base mt-0.5 rounded-md p-3.5', CARD_SHADOW)}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** "Pick a different provider" on the left; Cancel and the connect action on the right. */
export function ProviderSetupFooter({
  onPickDifferentProvider,
  onCancel,
  formId,
  isSubmitting,
  canSubmit,
}: {
  onPickDifferentProvider: () => void;
  onCancel: () => void;
  /** The form the connect button submits. */
  formId: string;
  isSubmitting?: boolean;
  canSubmit: boolean;
}) {
  return (
    <div className="bg-subtle border-base flex items-center gap-2 border-t px-5 py-3">
      <button
        type="button"
        onClick={onPickDifferentProvider}
        className="text-label-xsmall-plus text-fg-subtle hover:text-fg-base flex-1 text-left underline"
      >
        Pick a different provider
      </button>
      <Button
        type="button"
        variant="secondary"
        mode="ghost"
        size="2xs"
        className="text-fg-base h-7 rounded-md px-2 text-[13px] leading-[1.1]"
        onClick={onCancel}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        form={formId}
        variant="primary"
        mode="gradient"
        size="2xs"
        className="h-7 rounded-md px-2 text-[13px] leading-[1.1]"
        disabled={!canSubmit}
        isLoading={isSubmitting}
      >
        Connect provider
      </Button>
    </div>
  );
}
