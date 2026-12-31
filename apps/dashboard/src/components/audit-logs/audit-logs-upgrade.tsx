import { ApiServiceLevelEnum } from '@novu/shared';
import { motion } from 'motion/react';
import { RiCheckboxCircleFill, RiShieldKeyholeLine } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { ContactSalesButton } from '@/components/billing/contact-sales-button';
import { Badge } from '@/components/primitives/badge';
import { Button } from '@/components/primitives/button';
import { ROUTES } from '@/utils/routes';
import { AuditLogsPreviewTable } from './audit-logs-preview-table';

const PLAN_NAMES: Record<ApiServiceLevelEnum, string> = {
  [ApiServiceLevelEnum.FREE]: 'Free',
  [ApiServiceLevelEnum.PRO]: 'Pro',
  [ApiServiceLevelEnum.BUSINESS]: 'Team',
  [ApiServiceLevelEnum.ENTERPRISE]: 'Enterprise',
  [ApiServiceLevelEnum.UNLIMITED]: 'Unlimited',
};

/*
 * The design's copy, except where it promises exports, which aren't part of audit logs yet: "Export it" and
 * "12 months, exportable · CSV or JSON, any time".
 */
const CLOUD = {
  description:
    'See who changed what, when, and from where across your organization. Use it for security reviews and compliance audits.',
  benefits: [
    { title: 'Every change, every actor', description: 'Members, secret keys, CLI, MCP and Copilot' },
    { title: 'Field-level diffs', description: 'Before and after on each update, as JSON' },
    { title: 'Filters', description: 'By actor, event, source, environment or resource' },
    { title: '12 months of history', description: 'Through the API or webhooks, any time' },
  ],
};

const COMMUNITY = {
  description:
    'You’re on the Community Edition. Enterprise adds audit logs, SSO and custom roles to your own deployment, with our team behind it.',
  benefits: [
    { title: 'Audit logs, SSO and roles', description: 'Enterprise features on your own infrastructure' },
    { title: 'Your data stays with you', description: 'Everything runs and is stored inside your deployment' },
    { title: 'No migration', description: 'Keep your setup. We help you switch Enterprise on' },
    { title: 'Priority support', description: 'A direct line to Novu engineers, with an SLA' },
  ],
};

/** The fade over the preview: a white overlay from 35% at the top to almost solid at the bottom. */
const PREVIEW_FADE =
  'bg-[linear-gradient(180deg,rgba(255,255,255,0.35)_0%,rgba(255,255,255,0.92)_61%,rgba(255,255,255,0.96)_100%)]';

type AuditLogsUpgradeProps =
  | { edition: 'cloud'; apiServiceLevel?: ApiServiceLevelEnum }
  | { edition: 'community'; apiServiceLevel?: never };

/**
 * Shown when the organization can't have audit logs (below Enterprise on Cloud, or Community self-hosted): the log as
 * it would look, faded, under a card that says what audit logs offer.
 */
export function AuditLogsUpgrade(props: AuditLogsUpgradeProps) {
  return (
    <div className="relative px-2.5 pt-1.5">
      <div className="pointer-events-none relative select-none" aria-hidden inert>
        <AuditLogsPreviewTable />
        <div className={`absolute inset-0 ${PREVIEW_FADE}`} />
      </div>
      <div className="absolute inset-x-0 top-[77px] flex justify-center px-4">
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="w-[480px] max-w-full motion-reduce:transform-none"
        >
          <UpgradeCard {...props} />
        </motion.div>
      </div>
    </div>
  );
}

function UpgradeCard(props: AuditLogsUpgradeProps) {
  const navigate = useNavigate();
  const isCloud = props.edition === 'cloud';
  const copy = isCloud ? CLOUD : COMMUNITY;

  return (
    <div className="border-base bg-base shadow-md flex flex-col overflow-hidden rounded-12 border">
      <div className="flex flex-col items-center gap-3 px-7 pb-5 pt-7 text-center">
        <span className="bg-feature-lighter text-feature-base flex size-10 items-center justify-center rounded-10">
          <RiShieldKeyholeLine className="size-5" />
        </span>
        <div className="flex items-center gap-2">
          <h3 className="text-label-medium-plus text-fg-base">Audit logs</h3>
          <Badge color="purple" size="sm" variant="lighter" className="uppercase tracking-[0.22px]">
            Enterprise
          </Badge>
        </div>
        <p className="text-paragraph-xsmall text-fg-subtle w-[400px] max-w-full">{copy.description}</p>
      </div>
      <div className="px-7 pb-6">
        <ul className="border-base bg-base flex flex-col rounded-10 border text-left">
          {copy.benefits.map((benefit) => (
            <li
              key={benefit.title}
              className="border-neutral-100 flex items-start gap-2.5 px-3.5 py-2.5 [&:not(:last-child)]:border-b"
            >
              <RiCheckboxCircleFill className="text-success-base size-4 shrink-0" />
              <span className="flex flex-1 flex-col gap-px">
                <span className="text-label-xsmall-plus text-fg-base">{benefit.title}</span>
                <span className="text-paragraph-xsmall text-fg-muted">{benefit.description}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="border-base bg-subtle flex items-center gap-2 border-t py-3 pl-5 pr-4">
        <p className="text-paragraph-xsmall text-fg-muted flex flex-1 items-center gap-1">
          {isCloud ? (
            // No plan while it's read again, after the API refused the log for it; the line fades in once it's known.
            props.apiServiceLevel && (
              <span className="animate-in fade-in-0 flex items-center gap-1 duration-150 ease-out motion-reduce:animate-none">
                <span>You’re on the</span>
                <span className="text-label-xsmall-plus text-fg-subtle">
                  {PLAN_NAMES[props.apiServiceLevel] ?? 'Free'}
                </span>
                <span>plan</span>
              </span>
            )
          ) : (
            <>
              <span>You’re on</span>
              <span className="text-label-xsmall-plus text-fg-subtle">Community Edition</span>
              <span>self-hosted</span>
            </>
          )}
        </p>
        {isCloud ? (
          <>
            <ContactSalesButton
              utmCampaign="audit_logs"
              variant="secondary"
              mode="outline"
              size="xs"
              className="px-2.5"
            >
              Talk to a human
            </ContactSalesButton>
            <Button
              variant="primary"
              mode="gradient"
              size="xs"
              className="px-2.5"
              onClick={() => navigate(`${ROUTES.SETTINGS_BILLING}?utm_source=audit-logs`)}
            >
              Upgrade to Enterprise
            </Button>
          </>
        ) : (
          <ContactSalesButton
            utmCampaign="audit_logs_self_hosted"
            variant="primary"
            mode="gradient"
            size="xs"
            className="px-2.5"
          >
            Book a call (with a human)
          </ContactSalesButton>
        )}
      </div>
    </div>
  );
}
