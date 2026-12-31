import { RiLockLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { Button } from '@/components/primitives/button';
import { ROUTES } from '@/utils/routes';

const BILLING_ROLES_DOCS_URL = 'https://docs.novu.co/platform/account/roles-and-permissions#permissions-matrix';

export function BillingRestrictedState() {
  return (
    <div className="flex w-full flex-col items-center justify-center gap-6 px-4 py-16 text-center">
      <div className="bg-subtle text-fg-muted flex size-12 items-center justify-center rounded-full">
        <RiLockLine className="size-6" />
      </div>

      <div className="flex max-w-[420px] flex-col gap-2">
        <h2 className="text-neutral-900 text-label-large-plus">Billing is limited to organization owners</h2>
        <p className="text-fg-muted text-paragraph-medium">
          Only users with the <span className="text-fg-base font-medium">Owner</span> role can view plans, change
          subscriptions, and manage payment methods. Admins, Authors, and Viewers can use the rest of the dashboard but
          cannot access billing settings.
        </p>
      </div>

      <div className="flex flex-col items-center gap-2 sm:flex-row">
        <Button variant="secondary" mode="outline" size="sm" asChild>
          <Link to={ROUTES.SETTINGS_TEAM}>Go to team settings</Link>
        </Button>
        <Button variant="secondary" mode="ghost" size="sm" asChild>
          <a href={BILLING_ROLES_DOCS_URL} target="_blank" rel="noopener noreferrer">
            View role permissions
          </a>
        </Button>
      </div>

      <p className="text-fg-muted text-paragraph-xsmall max-w-[420px]">
        Need billing access? Ask an organization owner to update your role from{' '}
        <span className="text-fg-base">Settings → Team</span>.
      </p>
    </div>
  );
}
