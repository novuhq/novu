import { NotificationTemplateEntity, NotificationTemplateRepository } from '@novu/dal';

/**
 * The trigger identifiers of the filtered workflows, for the charts that read `workflow_run_count`, which is keyed
 * by trigger identifier rather than workflow id. Undefined when there is no workflow filter; an empty list when no
 * workflow of the environment matches it, so those charts show nothing rather than every workflow.
 */
export async function getWorkflowTriggerIdentifiers(
  notificationTemplateRepository: NotificationTemplateRepository,
  environmentId: string,
  workflowIds?: string[]
): Promise<string[] | undefined> {
  if (!workflowIds?.length) {
    return undefined;
  }

  const workflows: Pick<NotificationTemplateEntity, 'triggers'>[] = await notificationTemplateRepository.find(
    { _environmentId: environmentId, _id: { $in: workflowIds } },
    'triggers'
  );

  return workflows.flatMap((workflow) => workflow.triggers?.map((trigger) => trigger.identifier) ?? []);
}
