import { Injectable, Logger } from '@nestjs/common';
import { DalException, ExecutionDetailsEntity, ExecutionDetailsRepository } from '@novu/dal';
import { InstrumentUsecase } from '../../instrumentation';
import { PlatformException } from '../../utils/exceptions';
import { mapExecutionDetailsCommandToEntity } from '../create-execution-details';
import { BulkCreateExecutionDetailsCommand } from './bulk-create-execution-details.command';

const LOG_CONTEXT = 'BulkCreateExecutionDetails';

@Injectable()
export class BulkCreateExecutionDetails {
  constructor(private executionDetailsRepository: ExecutionDetailsRepository) {}

  @InstrumentUsecase()
  async execute(command: BulkCreateExecutionDetailsCommand) {
    const entities = [];
    command.details.forEach((detail) => {
      let entity = mapExecutionDetailsCommandToEntity(detail);

      entity = this.cleanFromNulls(entity);

      entities.push(entity);
    });

    const loggedDetails = { count: entities.length, jobIds: entities.map((entity) => entity._jobId) };

    try {
      await this.executionDetailsRepository.insertMany(entities);
      Logger.verbose(loggedDetails, 'Bulk execution details created', LOG_CONTEXT);
    } catch (error) {
      Logger.error({ ...loggedDetails, error }, 'Bulk execution details creation failed', LOG_CONTEXT);

      if (error instanceof DalException) {
        throw new PlatformException(error.message);
      }
      throw error;
    }
  }

  private cleanFromNulls(
    entity: Omit<ExecutionDetailsEntity, 'createdAt' | '_id'>
  ): Omit<ExecutionDetailsEntity, 'createdAt' | '_id'> {
    const cleanEntity = { ...entity };

    if (cleanEntity.raw === null) {
      delete cleanEntity.raw;
    }

    return cleanEntity;
  }
}
