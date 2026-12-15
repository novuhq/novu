import { useIsAgentSetupOnboardingEnabled } from '@/hooks/use-is-agent-setup-onboarding-enabled';

type TrustedCompaniesProps = {
  label?: string;
};

export function TrustedCompanies({ label = 'TRUSTED BY' }: TrustedCompaniesProps) {
  const isAgentSetupOnboardingEnabled = useIsAgentSetupOnboardingEnabled();

  if (!isAgentSetupOnboardingEnabled) {
    return <LegacyTrustedCompanies label={label} />;
  }

  return (
    <div className="inline-flex h-[87px] w-[365px] flex-col items-center justify-center gap-[19px]">
      <div className="inline-flex h-[18px] items-center justify-center self-stretch">
        <div className="h-px shrink grow basis-0 bg-black/[0.07]" />
        <div className="inline-flex flex-col items-start justify-start px-4">
          <div className="flex flex-col items-center justify-start">
            <div className="text-text-soft text-center text-[10px] font-normal leading-[18px] tracking-[1.4px]">
              {label}
            </div>
          </div>
        </div>
        <div className="h-px shrink grow basis-0 bg-black/[0.07]" />
      </div>
      {/* Wraps after Hemnet at this width, leaving Siemens and Capgemini on the second row. */}
      <div className="flex w-[340px] flex-wrap items-center justify-center gap-y-2.5">
        <CompanyLogo name="unity" />
        <CompanyLogo name="mongodb" />
        <CompanyLogo name="hemnet" />
        <CompanyLogo name="siemens" />
        <CompanyLogo name="capgemini" />
      </div>
    </div>
  );
}

interface CompanyLogoProps {
  name: string;
}

function CompanyLogo({ name }: CompanyLogoProps) {
  return (
    <div className="inline-flex flex-col items-start justify-start px-5">
      <div className="flex flex-col items-start justify-start">
        <div className="relative h-5">
          <img src={`/images/auth/${name}-customer.svg`} alt={name} className="h-5" />
        </div>
      </div>
    </div>
  );
}

// The strip as it is without the agent setup onboarding flag.
function LegacyTrustedCompanies({ label = 'TRUSTED BY' }: TrustedCompaniesProps) {
  return (
    <div className="inline-flex h-[87px] w-[365px] flex-col items-center justify-center gap-[19px]">
      <div className="inline-flex h-[18px] items-center justify-center self-stretch">
        <div className="h-px shrink grow basis-0 bg-black/5" />
        <div className="inline-flex flex-col items-start justify-start px-4">
          <div className="flex flex-col items-center justify-start">
            <div className="text-center text-[10px] font-normal leading-[18px] tracking-wider text-[#99a0ad]">
              {label}
            </div>
          </div>
        </div>
        <div className="h-px shrink grow basis-0 bg-black/5" />
      </div>
      <div className="flex flex-col items-center justify-center gap-4">
        <div className="inline-flex items-center justify-center gap-5">
          <LegacyCompanyLogo name="capgemini" />
          <LegacyCompanyLogo name="hemnet" />
          <LegacyCompanyLogo name="mongodb" />
        </div>
        <div className="inline-flex items-center justify-center gap-5">
          <LegacyCompanyLogo name="siemens" />
          <LegacyCompanyLogo name="unity" />
        </div>
      </div>
    </div>
  );
}

function LegacyCompanyLogo({ name }: CompanyLogoProps) {
  return (
    <div className="inline-flex flex-col items-start justify-start px-5">
      <div className="flex flex-col items-start justify-start">
        <div className="relative h-[20px]">
          <img src={`/images/auth/${name}-customer.svg`} alt={name} />
        </div>
      </div>
    </div>
  );
}
