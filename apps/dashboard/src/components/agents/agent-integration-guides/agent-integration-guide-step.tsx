type AgentIntegrationGuideStepProps = {
  step: number;
  title: string;
  description: string;
};

export function AgentIntegrationGuideStep({ step, title, description }: AgentIntegrationGuideStepProps) {
  return (
    <div className="border-base flex gap-3 rounded-lg border p-4">
      <span className="bg-neutral-200 text-fg-subtle flex size-7 shrink-0 items-center justify-center rounded-md font-mono text-label-xsmall-plus">
        {step}
      </span>
      <div className="min-w-0">
        <p className="text-fg-base text-label-medium-plus leading-5">{title}</p>
        <p className="text-fg-muted text-label-medium-plus mt-1 leading-5">{description}</p>
      </div>
    </div>
  );
}
