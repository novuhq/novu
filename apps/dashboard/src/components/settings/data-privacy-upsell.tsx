import type { ReactNode } from 'react';
import { RiArrowRightUpLine, RiLockLine } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { ROUTES } from '@/utils/routes';
import { Code } from './data-privacy-info';
import { DATA_PRIVACY_DOCS_URL } from './data-privacy-settings-utils';

const PREVIEW_VALUE_CLASS_NAME =
  'bg-neutral-100 text-neutral-500 inline-flex items-center gap-0.5 rounded-4 px-1 font-medium tracking-[-0.02em]';

/** A payload as an Author or Viewer would see it: one value hidden, one filtered, one left alone. */
function PayloadPreview() {
  return (
    <div
      aria-hidden
      className="bg-subtle border-neutral-100 font-code text-code-label-xsmall text-fg-subtle flex w-52 shrink-0 flex-col gap-1.5 self-stretch rounded-6 border px-3 py-2.5 tracking-normal"
    >
      <span className="flex items-center gap-1.5">
        "email":
        <span className={PREVIEW_VALUE_CLASS_NAME}>
          <RiLockLine className="size-3" />
          ••••••
        </span>
      </span>
      <span className="flex items-center gap-1.5">
        "otp":
        <span className={PREVIEW_VALUE_CLASS_NAME}>[filtered]</span>
      </span>
      <span>"orderId": "8841"</span>
    </div>
  );
}

function Benefit({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <span className="text-label-xsmall-plus text-fg-base">{title}</span>
      <p className="text-paragraph-xsmall text-fg-subtle leading-[1.5]">{children}</p>
    </div>
  );
}

/** What Data privacy offers, for Cloud organizations on a plan below Enterprise. */
export function DataPrivacyUpsell() {
  const navigate = useNavigate();

  return (
    <div className="bg-base shadow-box-xs flex gap-5 rounded-md p-4">
      <PayloadPreview />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex items-center gap-1.5">
          <h3 className="text-fg-base text-label-small-plus leading-5">Control who can see customer data</h3>
          <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[#f4f4f5] px-[6.5px] text-label-xsmall-plus leading-[1.1] text-[#52525b] ring-[0.5px] ring-inset ring-[#d4d4d8]">
            Enterprise
          </span>
        </div>
        <Benefit title="Hide customer data">Authors and Viewers see ••••••. Owners and Admins see everything.</Benefit>
        <Benefit title="Filter sensitive fields">
          Once a workflow run finishes, values in sensitive fields become <Code>[filtered]</Code> for everyone. Can’t be
          undone.
        </Benefit>
        <div className="flex items-center gap-3 pt-0.5">
          <Button
            variant="primary"
            mode="gradient"
            size="2xs"
            className="rounded-6 after:rounded-6 gap-1.5 text-label-small-plus font-medium"
            onClick={() => navigate(`${ROUTES.SETTINGS_BILLING}?utm_source=data-privacy`)}
          >
            Upgrade to Enterprise
          </Button>
          <LinkButtonRoot asChild variant="black" size="sm" className="text-label-xsmall-plus gap-0.5">
            <a href={DATA_PRIVACY_DOCS_URL} target="_blank" rel="noopener noreferrer">
              Learn more
              <RiArrowRightUpLine className="text-fg-subtle size-3 shrink-0" />
            </a>
          </LinkButtonRoot>
        </div>
      </div>
    </div>
  );
}
