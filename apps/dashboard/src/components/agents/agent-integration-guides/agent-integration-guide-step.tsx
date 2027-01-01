type AgentIntegrationGuideStepProps = {
  step: number;
  title: string;
  description: string;
};

export function AgentIntegrationGuideStep({ step, title, description }: AgentIntegrationGuideStepProps) {
  return (
    <div className="border-base flex gap-3 rounded-lg border p-4">
      <span className="bg-neutral-200 text-fg-subtle flex size-7 shrink-0 items-center justify-center rounded-md font-mono text-label-xs">
        {step}
      </span>
      <div className="min-w-0">
        <p className="text-fg-base text-label-sm font-medium leading-5">{title}</p>
        <p className="text-fg-muted text-label-sm mt-1 leading-5">{description}</p>
      </div>
    </div>
  );
}
