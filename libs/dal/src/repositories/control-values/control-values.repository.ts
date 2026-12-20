import { ControlValuesLevelEnum } from '@novu/shared';
import { ClientSession } from 'mongoose';
import { SoftDeleteModel } from 'mongoose-delete';
import { EnforceEnvOrOrgIds } from '../../types';
import { BaseRepository } from '../base-repository';
import { ControlValuesEntity } from './control-values.entity';
import { ControlValues, ControlValuesModel } from './control-values.schema';

export interface DeleteManyValuesQuery {
  _environmentId: string;
  _organizationId: string;
  _workflowId?: string;
  _stepId?: string;
  _layoutId?: string;
  level?: ControlValuesLevelEnum | { $in: ControlValuesLevelEnum[] };
  providerId?: string | { $in: string[] };
  integrationIdentifier?: string;
  _id?: { $in: string[] };
}

const BSON_MAX_NESTING_DEPTH = 100;

const OBJECT_CHILD_NODES_EXPRESSION = {
  $let: {
    vars: { entries: { $objectToArray: '$$this' } },
    in: {
      $concatArrays: [
        { $map: { input: '$$entries', as: 'entry', in: '$$entry.k' } },
        { $map: { input: '$$entries', as: 'entry', in: '$$entry.v' } },
      ],
    },
  },
};

const CHILD_NODES_EXPRESSION = {
  $cond: [
    { $isArray: '$$this' },
    '$$this',
    { $cond: [{ $eq: [{ $type: '$$this' }, 'object'] }, OBJECT_CHILD_NODES_EXPRESSION, []] },
  ],
};

export class ControlValuesRepository extends BaseRepository<
  ControlValuesModel,
  ControlValuesEntity,
  EnforceEnvOrOrgIds
> {
  private controlValues: SoftDeleteModel;

  constructor() {
    super(ControlValues, ControlValuesEntity);
    this.controlValues = ControlValues;
  }

  /**
   * Returns the distinct workflow ids whose step controls contain a string (value or key) matching `pattern`.
   * Matching runs inside MongoDB so control bodies never reach the application process; nested objects and
   * arrays are walked one level per stage, up to the BSON nesting limit, so every storable value is covered.
   */
  async findWorkflowIdsWithStepControlsMatching(
    query: { organizationId: string; environmentId?: string },
    pattern: string
  ): Promise<string[]> {
    const traversalStages = Array.from({ length: BSON_MAX_NESTING_DEPTH }).flatMap(() => [
      {
        $set: {
          found: {
            $or: [
              '$found',
              {
                $anyElementTrue: [
                  {
                    $map: {
                      input: '$pending',
                      as: 'node',
                      in: {
                        $cond: [
                          { $eq: [{ $type: '$$node' }, 'string'] },
                          { $regexMatch: { input: '$$node', regex: pattern } },
                          false,
                        ],
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
      {
        $set: {
          pending: {
            $cond: [
              '$found',
              [],
              {
                $reduce: {
                  input: '$pending',
                  initialValue: [],
                  in: { $concatArrays: ['$$value', CHILD_NODES_EXPRESSION] },
                },
              },
            ],
          },
        },
      },
    ]);

    const rows: Array<{ _id: unknown }> = await this.aggregate([
      {
        $match: {
          _organizationId: this.convertStringToObjectId(query.organizationId),
          ...(query.environmentId ? { _environmentId: this.convertStringToObjectId(query.environmentId) } : {}),
          level: ControlValuesLevelEnum.STEP_CONTROLS,
          _workflowId: { $ne: null },
          deleted: { $ne: true },
        },
      },
      { $project: { _workflowId: 1, found: { $literal: false }, pending: ['$controls'] } },
      ...traversalStages,
      { $match: { found: true } },
      { $group: { _id: '$_workflowId' } },
    ]);

    return rows.map((row) => String(row._id));
  }

  async deleteMany(
    query: DeleteManyValuesQuery,
    options: {
      session?: ClientSession | null;
    } = {}
  ) {
    return await super.delete(query, options);
  }
}
