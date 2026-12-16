import { ModuleRef } from '@nestjs/core';
import { GetLayoutUseCase, LayoutResponseDto } from '@novu/application-generic';
import { ResourceOriginEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { UpsertLayout } from '../upsert-layout';
import { LayoutSyncToEnvironmentCommand } from './layout-sync-to-environment.command';
import { LayoutSyncToEnvironmentUseCase } from './layout-sync-to-environment.usecase';

describe('LayoutSyncToEnvironmentUseCase', () => {
  const command = {
    user: { _id: 'user_id', environmentId: 'development_id', organizationId: 'org_id' },
    layoutIdOrInternalId: 'welcome-layout',
    targetEnvironmentId: 'production_id',
  } as unknown as LayoutSyncToEnvironmentCommand;
  const sourceLayout = {
    _id: 'source_layout_id',
    layoutId: 'welcome-layout',
    name: 'Welcome',
    origin: ResourceOriginEnum.NOVU_CLOUD,
    isTranslationEnabled: true,
    controls: { values: {} },
  } as unknown as LayoutResponseDto;

  let upsertLayout: sinon.SinonStubbedInstance<UpsertLayout>;
  let publishTranslations: sinon.SinonStub;
  let useCase: LayoutSyncToEnvironmentUseCase;
  let steps: string[];

  beforeEach(() => {
    steps = [];
    const getLayout = sinon.createStubInstance(GetLayoutUseCase);
    getLayout.execute.onFirstCall().resolves(sourceLayout);
    // Not in the target yet.
    getLayout.execute.onSecondCall().rejects(new Error('Layout not found'));
    upsertLayout = sinon.createStubInstance(UpsertLayout);
    upsertLayout.execute.callsFake(async () => {
      steps.push('saved in the target');

      return { ...sourceLayout, _id: 'target_layout_id' } as LayoutResponseDto;
    });
    useCase = new LayoutSyncToEnvironmentUseCase(
      getLayout as unknown as GetLayoutUseCase,
      upsertLayout as unknown as UpsertLayout,
      sinon.createStubInstance(ModuleRef) as unknown as ModuleRef
    );
    publishTranslations = sinon
      .stub(useCase as unknown as { publishTranslationGroup: () => Promise<void> }, 'publishTranslationGroup')
      .callsFake(async () => {
        steps.push('translations published');
      });
  });

  afterEach(() => sinon.restore());

  it("tells the caller once the layout is saved in the target, before it publishes the layout's translations", async () => {
    await useCase.execute(command, () => steps.push('caller told'));

    expect(steps).to.deep.equal(['saved in the target', 'caller told', 'translations published']);
  });

  it('has told the caller about the saved layout when publishing its translations fails', async () => {
    const translationsFailed = new Error('translations failed');
    publishTranslations.rejects(translationsFailed);
    const saved = sinon.spy();

    const error = await useCase.execute(command, saved).catch((caught: unknown) => caught);

    expect(error).to.equal(translationsFailed);
    expect(saved.calledOnce).to.equal(true);
  });

  it('does not tell the caller when the layout could not be saved', async () => {
    upsertLayout.execute.rejects(new Error('save failed'));
    const saved = sinon.spy();

    await useCase.execute(command, saved).catch(() => undefined);

    expect(saved.called).to.equal(false);
  });
});
