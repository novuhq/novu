import { NotFoundException } from '@nestjs/common';
import {
  BaseRepository,
  ClientSession,
  FeedRepository,
  LayoutRepository,
  NotificationGroupRepository,
} from '@novu/dal';

interface StepReferences {
  template?: { feedId?: string; layoutId?: string | null };
  variants?: StepReferences[];
}

interface StoredStepReferences {
  template?: { _feedId?: string; _layoutId?: string | null };
  variants?: StoredStepReferences[];
}

interface ValidateWorkflowReferencesParams {
  environmentId: string;
  notificationGroupId?: string;
  steps?: StepReferences[];
  /** Saved references stay valid, so a workflow whose feed, layout or group was deleted can still be updated. */
  existingWorkflow?: { _notificationGroupId?: string; steps?: StoredStepReferences[] };
  session?: ClientSession | null;
}

/**
 * Rejects notification groups, feeds and layouts that don't belong to the environment. Call it before the first write:
 * message templates are updated outside the workflow's transaction.
 */
export async function validateWorkflowReferences({
  environmentId,
  notificationGroupId,
  steps,
  existingWorkflow,
  session,
}: ValidateWorkflowReferencesParams): Promise<void> {
  const templates = withVariants(steps).map((step) => step.template);
  const existingTemplates = withVariants(existingWorkflow?.steps).map((step) => step.template);

  /*
   * The repositories are created here and not injected: the enterprise modules that provide the workflow use cases list
   * their repositories one by one, and a new constructor dependency would stop them from starting.
   */
  const references = [
    {
      name: 'Notification group',
      repository: new NotificationGroupRepository(),
      ids: [notificationGroupId],
      existingIds: [existingWorkflow?._notificationGroupId],
    },
    {
      name: 'Feed',
      repository: new FeedRepository(),
      ids: templates.map((template) => template?.feedId),
      existingIds: existingTemplates.map((template) => template?._feedId),
    },
    {
      name: 'Layout',
      repository: new LayoutRepository(),
      ids: templates.map((template) => template?.layoutId),
      existingIds: existingTemplates.map((template) => template?._layoutId),
    },
  ];

  for (const { name, repository, ids, existingIds } of references) {
    const knownIds = normalizeIds(existingIds);

    for (const id of normalizeIds(ids)) {
      if (knownIds.has(id)) continue;

      const isFound =
        BaseRepository.isInternalId(id) &&
        (await repository.findOne({ _id: id, _environmentId: environmentId }, '_id', { session }));

      if (!isFound) {
        throw new NotFoundException(`${name} with id ${id} not found, under environment ${environmentId}`);
      }
    }
  }
}

/** Drops empty IDs, and lowercases the rest: ObjectIds are case-insensitive but saved in lowercase. */
function normalizeIds(ids: (string | null | undefined)[]): Set<string> {
  return new Set(ids.filter((id) => !!id).map((id) => String(id).toLowerCase()));
}

function withVariants<T extends { variants?: T[] }>(steps: T[] = []): T[] {
  return steps.flatMap((step) => [step, ...(step.variants ?? [])]);
}
