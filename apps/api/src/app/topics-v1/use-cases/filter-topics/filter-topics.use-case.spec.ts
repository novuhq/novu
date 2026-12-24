import { BadRequestException } from '@nestjs/common';
import { TopicRepository } from '@novu/dal';
import { expect } from 'chai';
import sinon from 'sinon';
import { FilterTopicsCommand } from './filter-topics.command';
import { FilterTopicsUseCase } from './filter-topics.use-case';

describe('FilterTopicsUseCase', () => {
  let useCase: FilterTopicsUseCase;
  let topicRepoMock: sinon.SinonStubbedInstance<TopicRepository>;

  const baseCommand = {
    environmentId: 'env_id',
    organizationId: 'org_id',
  };

  beforeEach(() => {
    topicRepoMock = sinon.createStubInstance(TopicRepository);
    topicRepoMock.count.resolves(0);
    topicRepoMock.filterTopics.resolves([] as any);

    useCase = new FilterTopicsUseCase(topicRepoMock as unknown as TopicRepository);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('should reject a page size of 0 before querying the database', () => {
    expect(() => FilterTopicsCommand.create({ ...baseCommand, pageSize: 0 })).to.throw(BadRequestException);
  });

  it('should reject a page size larger than 10', () => {
    expect(() => FilterTopicsCommand.create({ ...baseCommand, pageSize: 11 })).to.throw(BadRequestException);
  });

  it('should pass the page size and offset to the repository', async () => {
    const command = FilterTopicsCommand.create({ ...baseCommand, page: 2, pageSize: 5 });

    const result = await useCase.execute(command);

    expect(topicRepoMock.filterTopics.calledOnce).to.equal(true);
    expect(topicRepoMock.filterTopics.firstCall.args[1]).to.deep.equal({ limit: 5, skip: 10 });
    expect(result).to.deep.equal({ page: 2, totalCount: 0, pageSize: 5, data: [] });
  });
});
