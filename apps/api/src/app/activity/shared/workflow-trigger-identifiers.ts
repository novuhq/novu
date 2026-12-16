import { BaseRepository, NotificationTemplateRepository } from '@novu/dal';

/**
 * The trigger identifiers of the filtered workflows, for the charts that read `workflow_run_count`, which is keyed
 * by trigger identifier rather than workflow id. Deleted workflows count, so their recorded runs stay in the charts.
 * Undefined when there is no workflow filter; an empty list when no workflow of the environment matches it, so those
 * charts show nothing rather than every workflow.
 */
export async function getWorkflowTriggerIdentifiers(
  notificationTemplateRepository: NotificationTemplateRepository,
  environmentId: string,
  workflowIds?: string[]
): Promise<string[] | undefined> {
  if (!workflowIds?.length) {
    return undefined;
  }

  // An id that isn't an ObjectId matches no workflow; leaving it out keeps MongoDB from rejecting the query.
  const validWorkflowIds = workflowIds.filter((workflowId) => BaseRepository.isInternalId(workflowId));
  if (validWorkflowIds.length === 0) {
    return [];
  }

  const workflows = await notificationTemplateRepository.findTriggersByIdsWithDeleted(environmentId, validWorkflowIds);

  return workflows.flatMap((workflow) => workflow.triggers?.map((trigger) => trigger.identifier) ?? []);
}
