import type { ReactNode } from 'react';
import { RiArrowRightUpLine, RiLock2Line } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/primitives/badge';
import { Button } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { ROUTES } from '@/utils/routes';
import { Code } from './data-privacy-sensitive-fields';
import { DATA_PRIVACY_DOCS_URL } from './data-privacy-settings-utils';

/** A payload as an Author or Viewer would see it: one value hidden, one filtered, one left alone. */
function PayloadPreview() {
  return (
    <div
      aria-hidden
      className="bg-bg-weak font-code text-code-xs text-text-sub flex w-52 shrink-0 flex-col gap-2 rounded-md px-3 py-3"
    >
      <span className="flex items-center gap-2">
        "email":
        <span className="bg-bg-white text-text-soft inline-flex items-center gap-1 rounded px-1">
          <RiLock2Line className="size-3" />
          ••••••
        </span>
      </span>
      <span className="flex items-center gap-2">
        "otp":
        <span className="bg-bg-white rounded px-1">[filtered]</span>
      </span>
      <span>"orderId": "8841"</span>
    </div>
  );
}

function Benefit({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-label-xs text-text-strong">{title}</span>
      <p className="text-paragraph-xs text-text-soft">{children}</p>
    </div>
  );
}

/** What Data privacy offers, for Cloud organizations on a plan below Enterprise. */
export function DataPrivacyUpsell() {
  const navigate = useNavigate();

  return (
    <div className="bg-bg-white shadow-box-xs flex gap-5 rounded-md p-4">
      <PayloadPreview />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-label-sm text-text-strong">Control what your team sees and what Novu keeps</h3>
          <Badge color="gray" variant="lighter" size="md">
            Enterprise
          </Badge>
        </div>
        <Benefit title="Hide customer data">Authors and Viewers see ••••••. Owners and Admins see everything.</Benefit>
        <Benefit title="Filter sensitive fields">
          In Production, sensitive values show as <Code>[filtered]</Code> in the dashboard and API. Inbox messages don’t
          change.
        </Benefit>
        <div className="flex items-center gap-3">
          <Button
            variant="primary"
            mode="gradient"
            size="xs"
            className="px-2.5"
            onClick={() => navigate(`${ROUTES.SETTINGS_BILLING}?utm_source=data-privacy`)}
          >
            Upgrade to Enterprise
          </Button>
          <LinkButtonRoot asChild variant="black" size="sm" className="text-label-xs">
            <a href={DATA_PRIVACY_DOCS_URL} target="_blank" rel="noopener noreferrer">
              Learn more
              <RiArrowRightUpLine className="text-icon-sub size-3.5 shrink-0" />
            </a>
          </LinkButtonRoot>
        </div>
      </div>
    </div>
  );
}
