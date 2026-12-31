import { type ReactNode } from 'react';

type AgentIntegrationGuideSectionProps = {
  title: string;
  children: ReactNode;
};

export function AgentIntegrationGuideSection({ title, children }: AgentIntegrationGuideSectionProps) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-fg-base text-label-medium-plus leading-5">{title}</h3>
      <div className="text-fg-muted text-label-medium-plus leading-5">{children}</div>
    </section>
  );
}
