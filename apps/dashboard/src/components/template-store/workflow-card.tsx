import { StepTypeEnum } from '@novu/shared';
import React from 'react';
import { RiAddFill } from 'react-icons/ri';
import { Card, CardContent } from '../primitives/card';
import { StepType } from '../step-preview-hover-card';
import { WorkflowStep } from '../workflow-step';

type WorkflowCardProps = {
  name: string;
  description: string;
  steps?: StepType[];
  onClick?: () => void;
  children?: React.ReactNode;
};

export function WorkflowCard({
  name,
  description,
  steps = [StepTypeEnum.IN_APP, StepTypeEnum.EMAIL, StepTypeEnum.SMS, StepTypeEnum.PUSH],
  onClick,
  children,
}: WorkflowCardProps) {
  return (
    <Card
      className="border-base min-h-[120px] w-full min-w-[250px] border shadow-none hover:cursor-pointer"
      onClick={onClick}
    >
      <CardContent className="p-3">
        <div className="overflow-hidden rounded-lg border border-neutral-100">
          <div className="bg-subtle relative h-[100px] bg-[url(/images/dots.svg)] bg-cover">
            <div className="flex h-full w-full items-center justify-center">
              {children ? (
                children
              ) : !steps?.length ? (
                <RiAddFill className="text-fg-disabled" />
              ) : (
                steps.map((step, index) => (
                  <React.Fragment key={index}>
                    <WorkflowStep step={step} />
                    {index < steps.length - 1 && <div className="h-px w-6 bg-neutral-200" />}
                  </React.Fragment>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="mt-4">
          <h3 className="text-label-medium-plus text-fg-base mb-1 truncate">{name}</h3>
          <p className="text-paragraph-xsmall text-fg-subtle truncate">{description}</p>
        </div>
      </CardContent>
    </Card>
  );
}
