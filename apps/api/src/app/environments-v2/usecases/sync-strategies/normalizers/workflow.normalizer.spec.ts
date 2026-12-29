import { StepResponseDto } from '@novu/application-generic';
import { ResourceOriginEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import { WorkflowNormalizer } from './workflow.normalizer';

describe('WorkflowNormalizer.normalizeStep', () => {
  const normalizer = new WorkflowNormalizer();

  function normalizedControls(controlValues: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
    const step = {
      stepId: 'step',
      name: 'Step',
      type: StepTypeEnum.CHAT,
      origin: ResourceOriginEnum.NOVU_CLOUD,
      controlValues,
      ...overrides,
    } as StepResponseDto;

    return normalizer.normalizeStep(step).controlValues;
  }

  it('gives a chat step without an editorType the one publishing would save', () => {
    const block = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] });

    expect(normalizedControls({ body: 'Hello' })).to.deep.equal({ body: 'Hello', editorType: 'text' });
    expect(normalizedControls({ body: block })).to.deep.equal({ body: block, editorType: 'block' });
    expect(normalizedControls({ body: '', editorType: '' })).to.deep.equal({ body: '' });
  });

  it('keeps an explicit editorType, so switching the editor is still a change', () => {
    expect(normalizedControls({ body: 'Hello', editorType: 'block' })).to.deep.equal({
      body: 'Hello',
      editorType: 'block',
    });
  });

  it('leaves the controls publishing copies as they are', () => {
    expect(normalizedControls({ body: 'Hello' }, { type: StepTypeEnum.SMS })).to.deep.equal({ body: 'Hello' });
    expect(normalizedControls({ body: 'Hello' }, { stepResolverHash: 'hash' })).to.deep.equal({ body: 'Hello' });
    expect(normalizedControls({ body: 'Hello' }, { origin: ResourceOriginEnum.EXTERNAL })).to.deep.equal({
      body: 'Hello',
    });
  });
});
