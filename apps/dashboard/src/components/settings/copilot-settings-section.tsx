import { type RefObject, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useCopilotWebChatFlag } from '@/components/copilot-web-chat/copilot-mode-context';
import { COPILOT_RAISED_SURFACE_SHADOW } from '@/components/copilot-web-chat/copilot-web-chat-utils';
import { Switch } from '@/components/primitives/switch';
import { IS_CLOUD } from '@/config';
import { useCopilotSettings, useUpdateCopilotSettings } from '@/hooks/use-copilot-settings';
import { cn } from '@/utils/ui';
import { COPILOT_SETTINGS_ANCHOR, formatCopilotEnabledBy } from './copilot-settings-utils';
import { useCopilotOptIn } from './use-copilot-opt-in';

const COPILOT_SWITCH_ID = 'copilot-setting-enabled';
const SLACK_SWITCH_ID = 'copilot-setting-slack';
const EDITS_SWITCH_ID = 'copilot-setting-edits';

/**
 * Scrolls the section into view when the URL names it, once it shows: on a fresh visit the flags that show it may load
 * after the page.
 */
function useScrollToCopilotSettings(sectionRef: RefObject<HTMLElement | null>, isShown: boolean) {
  const { hash, key } = useLocation();
  const isNamed = hash === `#${COPILOT_SETTINGS_ANCHOR}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` scrolls again when the same link is opened again.
  useEffect(() => {
    if (!isNamed || !isShown) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    return () => cancelAnimationFrame(frame);
  }, [isNamed, isShown, key, sectionRef]);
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
 * The organization's Novu Copilot switches, shown once the flags give it the web-chat Copilot. Every member sees them;
 * changing one needs the org settings permission. The dashboard and Slack turn on and off on their own. Turning the
 * first one on asks for the admin's consent; turning one off doesn't.
 */
export function CopilotSettingsSection() {
  const webChatFlag = useCopilotWebChatFlag();
  const { data, settings, isLoading } = useCopilotSettings();
  const updateCopilotSettings = useUpdateCopilotSettings();
  const { canChange, requestEnable, turnOff, consentDialog } = useCopilotOptIn();
  const sectionRef = useRef<HTMLDivElement>(null);
  // Who consented covers both switches: it shows under the dashboard's while that one is on, else under Slack's.
  const enabledBy = formatCopilotEnabledBy(data);
  const isShown = IS_CLOUD && webChatFlag.isOn;

  useScrollToCopilotSettings(sectionRef, isShown);

  if (!isShown) {
    return null;
  }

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
            footnote={settings.dashboardEnabled ? enabledBy : undefined}
            checked={settings.dashboardEnabled}
            disabled={!canChange || isLoading}
            onCheckedChange={(checked) => (checked ? requestEnable() : turnOff())}
          />
          <CopilotSettingRow
            switchId={SLACK_SWITCH_ID}
            title="Copilot in Slack"
            description="Members can @Novu in channels where the app is installed. Replies link back to the dashboard."
            footnote={settings.dashboardEnabled ? undefined : enabledBy}
            checked={settings.slackEnabled}
            disabled={!canChange || isLoading}
            onCheckedChange={(checked) => (checked ? requestEnable({ copilotSwitch: 'slack' }) : turnOff('slack'))}
          />
          <CopilotSettingRow
            switchId={EDITS_SWITCH_ID}
            title="Edits from Copilot"
            description="Allow Copilot to change workflows, integrations and subscribers in Development."
            checked={settings.editsEnabled}
            disabled={!canChange || isLoading}
            onCheckedChange={(checked) => updateCopilotSettings.mutate({ editsEnabled: checked })}
          />
        </div>
      </div>
      {!canChange && (
        <p className="text-paragraph-xs text-text-soft mt-2 pl-1">Only admins and owners can change these.</p>
      )}
      {consentDialog}
    </div>
  );
}
