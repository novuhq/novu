import type { ComponentType } from 'react';
import {
  RiBuilding2Line,
  RiGroup2Line,
  RiKey2Line,
  RiLoginBoxLine,
  RiRouteFill,
  RiSparklingFill,
  RiStackLine,
  RiTerminalFill,
  RiUser3Line,
  RiUserLine,
} from 'react-icons/ri';
import { cn } from '@/utils/ui';
import { McpLogo } from './audit-log-cells';

/*
 * The log the upgrade screens show, faded, behind their card. It is the design's sample log as drawn: the same people,
 * photos, events and resources, plus the IP address column the audit log table has, and a person who left drawn as the
 * log draws them. Display data only; nothing here comes from or goes to the API.
 */

const ASSETS = '/images/audit-logs/preview';
const PROVIDER_LOGOS = '/images/providers/light/square';

type Icon = ComponentType<{ className?: string }>;

type ActorPicture =
  | { kind: 'photo'; src: string }
  | { kind: 'secret-key' }
  /** A person who has left the organization: a gray figure, and their name struck through. */
  | { kind: 'former-member' }
  | { kind: 'logo'; src: string };

type PreviewActor = {
  name: string;
  picture: ActorPicture;
  /** The line under the name, such as "via CLI" or "System". */
  detail?: string;
  badge?: 'cli' | 'mcp' | 'copilot';
};

type PreviewRow = {
  day: string;
  time: string;
  actor: PreviewActor;
  event: string;
  /** `icon` is a component, or the path of a logo. */
  resource: { name: string; type: string; icon: Icon | string };
  environment?: 'Production' | 'Development';
  /** From the documentation ranges (RFC 5737), so never a real address. */
  ip?: string;
};

function photo(file: string): ActorPicture {
  return { kind: 'photo', src: `${ASSETS}/${file}.webp` };
}

const SOPHIA: PreviewActor = { name: 'Sophia Williams', picture: photo('sophia-williams') };
const JAMES: PreviewActor = { name: 'James Brown', picture: photo('james-brown') };
const EMMA: PreviewActor = { name: 'Emma Wright', picture: photo('emma-wright') };
const MATTHEW: PreviewActor = { name: 'Matthew Johnson', picture: photo('matthew-johnson') };
const ARTHUR: PreviewActor = { name: 'Arthur Taylor', picture: photo('arthur-taylor') };

const WORKFLOW = { type: 'Workflow', icon: RiRouteFill };
const MEMBER = { type: 'Member', icon: RiUser3Line };

const NOV_11 = 'Nov 11, 2026';
const NOV_10 = 'Nov 10, 2026';
const NOV_9 = 'Nov 9, 2026';

const ROWS: PreviewRow[] = [
  {
    day: NOV_11,
    time: '09:42:18',
    actor: SOPHIA,
    event: 'environment.published',
    resource: { name: 'Production', type: 'Environment', icon: RiStackLine },
    environment: 'Production',
    ip: '192.0.2.88',
  },
  {
    day: NOV_11,
    time: '09:38:02',
    actor: { name: 'Secret key', picture: { kind: 'secret-key' }, detail: 'via CLI', badge: 'cli' },
    event: 'workflows.synced_from_code',
    resource: { name: '6 workflows', ...WORKFLOW },
    environment: 'Production',
    ip: '203.0.113.24',
  },
  {
    day: NOV_11,
    time: '09:21:44',
    actor: JAMES,
    event: 'api_keys.regenerated',
    resource: { name: 'Production secret key', type: 'API key', icon: RiKey2Line },
    environment: 'Production',
    ip: '198.51.100.7',
  },
  {
    day: NOV_11,
    time: '09:14:09',
    actor: { ...SOPHIA, detail: 'via MCP', badge: 'mcp' },
    event: 'workflow.updated',
    resource: { name: 'Trial ending reminder', ...WORKFLOW },
    environment: 'Development',
    ip: '192.0.2.88',
  },
  {
    day: NOV_11,
    time: '08:57:12',
    actor: { ...EMMA, detail: 'via Copilot', badge: 'copilot' },
    event: 'workflow.updated',
    resource: { name: 'Payment failed', ...WORKFLOW },
    environment: 'Production',
  },
  {
    day: NOV_11,
    time: '08:40:51',
    actor: EMMA,
    event: 'integration.updated',
    resource: { name: 'SendGrid', type: 'Integration', icon: `${PROVIDER_LOGOS}/sendgrid.svg` },
    environment: 'Production',
    ip: '192.0.2.41',
  },
  {
    day: NOV_10,
    time: '18:26:30',
    actor: MATTHEW,
    event: 'integration.primary_set',
    resource: { name: 'Resend', type: 'Integration', icon: `${PROVIDER_LOGOS}/resend.svg` },
    environment: 'Production',
    ip: '198.51.100.23',
  },
  {
    day: NOV_10,
    time: '16:41:05',
    actor: ARTHUR,
    event: 'workflow.status_changed',
    resource: { name: 'Weekly digest', ...WORKFLOW },
    environment: 'Production',
    ip: '203.0.113.9',
  },
  {
    day: NOV_10,
    time: '15:19:47',
    actor: { name: 'Arthur Taylor', picture: { kind: 'former-member' } },
    event: 'integration.deleted',
    resource: { name: 'Twilio', type: 'Integration', icon: `${PROVIDER_LOGOS}/twilio.svg` },
    environment: 'Development',
    ip: '203.0.113.9',
  },
  {
    day: NOV_10,
    time: '14:02:33',
    actor: EMMA,
    event: 'member.invited',
    resource: { name: 'olivia@acme.com', ...MEMBER },
    ip: '192.0.2.41',
  },
  {
    day: NOV_10,
    time: '12:10:00',
    actor: { name: 'Stripe', picture: { kind: 'logo', src: `${ASSETS}/stripe.png` }, detail: 'System' },
    event: 'organization.plan_changed',
    resource: { name: 'Acme', type: 'Organization', icon: RiBuilding2Line },
  },
  {
    day: NOV_10,
    time: '11:30:16',
    actor: MATTHEW,
    event: 'subscriber.deleted',
    resource: { name: 'jane@acme.com', type: 'Subscriber', icon: RiGroup2Line },
    environment: 'Production',
    ip: '198.51.100.23',
  },
  {
    day: NOV_9,
    time: '17:48:02',
    actor: SOPHIA,
    event: 'user.signed_in',
    resource: { name: 'Dashboard session', type: 'Session', icon: RiLoginBoxLine },
    ip: '192.0.2.88',
  },
  {
    day: NOV_9,
    time: '15:10:40',
    actor: JAMES,
    event: 'member.role_changed',
    resource: { name: 'Emma Wright', ...MEMBER },
    ip: '198.51.100.7',
  },
];

const BADGE_ICONS: Record<NonNullable<PreviewActor['badge']>, Icon> = {
  cli: RiTerminalFill,
  mcp: McpLogo,
  copilot: RiSparklingFill,
};

const ENVIRONMENT_ICON_STYLES: Record<NonNullable<PreviewRow['environment']>, string> = {
  Production: 'border-feature-lighter bg-feature-lighter text-feature-base rounded-[5px] border-[0.833px]',
  Development: 'border-warning-lighter bg-warning-lighter text-warning-base rounded-[6px] border',
};

function ActorImage({ picture }: { picture: ActorPicture }) {
  if (picture.kind === 'secret-key' || picture.kind === 'former-member') {
    const SymbolIcon = picture.kind === 'secret-key' ? RiKey2Line : RiUserLine;

    return (
      <span className="border-neutral-100 bg-subtle text-fg-subtle flex size-6 items-center justify-center rounded-full border">
        <SymbolIcon className="size-2.5" />
      </span>
    );
  }

  if (picture.kind === 'logo') {
    return <img src={picture.src} alt="" className="size-6 rounded-[5px] object-cover" />;
  }

  return <img src={picture.src} alt="" className="size-6 rounded-full object-cover" />;
}

function ActorCell({ actor }: { actor: PreviewActor }) {
  const BadgeIcon = actor.badge ? BADGE_ICONS[actor.badge] : undefined;

  return (
    <div className="flex h-6 w-[200px] shrink-0 items-center gap-2">
      <span className="relative flex size-6 shrink-0">
        <ActorImage picture={actor.picture} />
        {BadgeIcon && (
          <span className="border-neutral-100 bg-base text-fg-base absolute left-[13px] top-[13px] flex size-3.5 items-center justify-center rounded-full border-[0.5px]">
            <BadgeIcon className="size-2" />
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center">
        <span
          className={cn(
            'text-label-xsmall-plus text-fg-base max-w-[150px] truncate',
            actor.picture.kind === 'former-member' && 'line-through'
          )}
        >
          {actor.name}
        </span>
        {actor.detail && <span className="text-fg-muted text-label-2xsmall leading-[14px]">{actor.detail}</span>}
      </span>
    </div>
  );
}

function ResourceCell({ resource }: { resource: PreviewRow['resource'] }) {
  const { icon: ResourceIcon } = resource;

  return (
    <div className="flex min-w-[180px] flex-1 items-center gap-1.5 overflow-hidden">
      <span className="border-neutral-100 bg-subtle flex size-5 shrink-0 items-center justify-center rounded-[5px] border">
        {typeof ResourceIcon === 'string' ? (
          <img src={ResourceIcon} alt="" className="size-3" />
        ) : (
          <ResourceIcon className="text-fg-base size-3.5" />
        )}
      </span>
      <span className="text-label-xsmall-plus text-fg-base min-w-0 max-w-[260px] truncate">{resource.name}</span>
      <span className="text-paragraph-xsmall text-fg-muted min-w-0 max-w-[160px] shrink-[2] truncate">
        {resource.type}
      </span>
    </div>
  );
}

function EnvironmentCell({ environment }: { environment: PreviewRow['environment'] }) {
  return (
    <div className="flex h-5 w-[140px] shrink-0 items-center gap-1.5">
      {environment && (
        <span className={cn('flex size-5 shrink-0 items-center justify-center', ENVIRONMENT_ICON_STYLES[environment])}>
          <RiTerminalFill className="size-[13.333px]" />
        </span>
      )}
      <span className="text-paragraph-xsmall text-fg-subtle">{environment ?? '—'}</span>
    </div>
  );
}

function PreviewRowView({ row }: { row: PreviewRow }) {
  return (
    <div className="border-neutral-100 bg-base flex h-11 items-center gap-4 border-b px-3">
      <div className="flex w-[150px] shrink-0 items-center gap-1.5 whitespace-nowrap">
        <span className="text-paragraph-xsmall text-fg-subtle">{row.day}</span>
        <span className="text-label-xsmall-plus text-fg-muted font-code tracking-[-0.24px]">{row.time}</span>
      </div>
      <ActorCell actor={row.actor} />
      <div className="flex w-[230px] shrink-0 items-center gap-2">
        <span className="bg-subtle text-label-xsmall-plus text-fg-subtle font-code max-w-[226px] truncate rounded-4 px-1.5 py-0.5 tracking-[-0.24px]">
          {row.event}
        </span>
      </div>
      <ResourceCell resource={row.resource} />
      <EnvironmentCell environment={row.environment} />
      <div className="flex w-[120px] shrink-0 items-center whitespace-nowrap">
        {row.ip ? (
          <span className="text-label-xsmall-plus text-fg-subtle font-code tracking-[-0.24px]">{row.ip}</span>
        ) : (
          <span className="text-paragraph-xsmall text-fg-muted">—</span>
        )}
      </div>
    </div>
  );
}

/**
 * The design's sample audit log, for the upgrade screens. Its columns keep their widths, and Resource at least 180px,
 * so on a narrow window the table is cut at the right rather than squeezing columns into each other.
 */
export function AuditLogsPreviewTable() {
  return (
    <div className="border-base bg-base overflow-hidden rounded-8 border">
      <div className="flex min-w-[1124px] flex-col">
        <div className="border-base bg-subtle text-label-xsmall-plus text-fg-subtle flex h-9 items-center gap-4 border-b px-3">
          <span className="w-[150px] shrink-0">Date</span>
          <span className="w-[200px] shrink-0">Actor</span>
          <span className="w-[230px] shrink-0">Event</span>
          <span className="min-w-[180px] flex-1">Resource</span>
          <span className="w-[140px] shrink-0">Scope</span>
          <span className="w-[120px] shrink-0">IP address</span>
        </div>
        {ROWS.map((row) => (
          <PreviewRowView key={`${row.day} ${row.time}`} row={row} />
        ))}
      </div>
    </div>
  );
}
