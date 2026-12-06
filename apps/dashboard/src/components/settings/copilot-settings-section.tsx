import { PermissionsEnum } from '@novu/shared';
import { type RefObject, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { COPILOT_RAISED_SURFACE_SHADOW } from '@/components/copilot-web-chat/copilot-web-chat-utils';
import { Switch } from '@/components/primitives/switch';
import { IS_CLOUD } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useCopilotSettings, useUpdateCopilotSettings } from '@/hooks/use-copilot-settings';
import { useHasPermission } from '@/hooks/use-has-permission';
import { cn } from '@/utils/ui';
import { showCopilotSwitchToast } from './copilot-settings-toasts';
import { COPILOT_SETTINGS_ANCHOR, formatCopilotEnabledBy, getCopilotOrganizationName } from './copilot-settings-utils';
import { useEnableCopilot } from './use-enable-copilot';

const COPILOT_SWITCH_ID = 'copilot-setting-enabled';
const EDITS_SWITCH_ID = 'copilot-setting-edits';

/** Scrolls the section into view when the URL names it, once the settings have loaded and the section has its size. */
function useScrollToCopilotSettings(sectionRef: RefObject<HTMLElement | null>, isLoading: boolean) {
  const { hash, key } = useLocation();
  const isNamed = hash === `#${COPILOT_SETTINGS_ANCHOR}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` scrolls again when the same link is opened again.
  useEffect(() => {
    if (!isNamed || isLoading) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    return () => cancelAnimationFrame(frame);
  }, [isNamed, isLoading, key, sectionRef]);
}

function CopilotSettingRow({
  switchId,
  title,
  description,
  footnote,
  checked,
  disabled,
  onCheckedChange,
}: {
  switchId: string;
  title: string;
  description: string;
  footnote?: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-stroke-soft px-4 py-3 first:border-t-0">
      <label htmlFor={switchId} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-label-sm text-text-strong">{title}</span>
        <span className="text-paragraph-xs text-text-soft">{description}</span>
        {footnote && <span className="text-paragraph-xs text-text-sub mt-1">{footnote}</span>}
      </label>
      <Switch id={switchId} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/**
 * The organization's Novu Copilot switches. Every member sees them; changing one needs the org settings permission.
 * Turning Copilot on asks for the admin's consent first; turning it off doesn't.
 */
export function CopilotSettingsSection() {
  const { currentOrganization } = useAuth();
  const has = useHasPermission();
  const { data, settings, isLoading } = useCopilotSettings();
  const updateCopilotSettings = useUpdateCopilotSettings();
  const { requestEnable, consentDialog } = useEnableCopilot();
  const sectionRef = useRef<HTMLDivElement>(null);
  const canEdit = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });
  const organizationName = getCopilotOrganizationName(currentOrganization?.name);
  const enabledBy = formatCopilotEnabledBy(data);

  useScrollToCopilotSettings(sectionRef, isLoading);

  if (!IS_CLOUD) {
    return null;
  }

  const turnOff = async () => {
    try {
      await updateCopilotSettings.mutateAsync({ dashboardEnabled: false, slackEnabled: false });
    } catch {
      // The save's own error toast explains it and the switch goes back to on.
      return;
    }

    showCopilotSwitchToast('turned-off', organizationName);
  };

  const handleCopilotChange = (checked: boolean) => {
    if (checked) {
      requestEnable();
    } else {
      void turnOff();
    }
  };

  return (
    <div id={COPILOT_SETTINGS_ANCHOR} ref={sectionRef} className="scroll-mt-4">
      <h1 className="text-label-sm text-text-strong mb-2">Novu Copilot</h1>
      <div className="flex flex-col rounded-[10px] border border-stroke-white bg-bg-weak p-1">
        <div className="flex items-center gap-1.5 px-2 py-1.5 font-code text-code-xs uppercase">
          <span className="min-w-0 flex-1 truncate text-text-sub">Organization · Novu Copilot</span>
          <span className="shrink-0 text-text-soft">Cloud</span>
        </div>
        <div className={cn('flex flex-col overflow-hidden rounded-md bg-bg-white', COPILOT_RAISED_SURFACE_SHADOW)}>
          <CopilotSettingRow
            switchId={COPILOT_SWITCH_ID}
            title="Novu Copilot"
            description="Ask Copilot to explain runs, fix failures and edit workflows. It reads your workflows, subscribers and activity with each person’s own role. Data is never used for training."
            footnote={enabledBy}
            checked={settings.dashboardEnabled}
            disabled={!canEdit || isLoading}
            onCheckedChange={handleCopilotChange}
          />
          <CopilotSettingRow
            switchId={EDITS_SWITCH_ID}
            title="Edits from Copilot"
            description="Allow Copilot to change workflows, integrations and subscribers in Development."
            checked={settings.editsEnabled}
            disabled={!canEdit || isLoading}
            onCheckedChange={(checked) => updateCopilotSettings.mutate({ editsEnabled: checked })}
          />
        </div>
      </div>
      {!canEdit && (
        <p className="text-paragraph-xs text-text-soft mt-2 pl-1">Only admins and owners can change these.</p>
      )}
      {consentDialog}
    </div>
  );
}
