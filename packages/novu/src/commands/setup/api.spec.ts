import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();

vi.mock('../shared/novu-http', () => ({
  createNovuAxios: () => ({ request }),
  extractNovuApiMessage: (body: { message?: string } | undefined) => body?.message,
}));

import { createSetupApi, SetupApiError } from './api';

const api = createSetupApi({ secretKey: 'sk_test_secret', apiUrl: 'https://api.novu.co' });

function page(count: number, totalCount: number, from: number) {
  const workflows = Array.from({ length: count }, (_, index) => ({
    workflowId: `workflow-${from + index}`,
    name: `Workflow ${from + index}`,
    stepTypeOverviews: ['in_app'],
  }));

  return { status: 200, data: { data: { workflows, totalCount } } };
}

describe('the setup API client', () => {
  beforeEach(() => request.mockReset());

  it('lists every workflow when there are more than one page of them', async () => {
    request.mockResolvedValueOnce(page(100, 130, 0)).mockResolvedValueOnce(page(30, 130, 100));

    const workflows = await api.listWorkflows();

    expect(workflows).toHaveLength(130);
    expect(workflows[129].workflowId).toBe('workflow-129');
    expect(request.mock.calls.map(([call]) => call.url)).toEqual([
      '/v2/workflows?limit=100&offset=0',
      '/v2/workflows?limit=100&offset=100',
    ]);
  });

  it('stops at a page that adds nothing, even if the total says there is more', async () => {
    request.mockResolvedValueOnce(page(2, 5, 0)).mockResolvedValueOnce(page(0, 5, 2));

    expect(await api.listWorkflows()).toHaveLength(2);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('gives nothing for a workflow that does not exist', async () => {
    request.mockResolvedValueOnce({ status: 404, data: { message: 'Workflow not found' } });

    expect(await api.findWorkflow('missing')).toBeUndefined();
  });

  it('keeps the status of an error the API gave', async () => {
    request.mockResolvedValueOnce({ status: 401, data: { message: 'Unauthorized' } });

    await expect(api.getEnvironment()).rejects.toMatchObject({ status: 401, message: 'Unauthorized' });
    expect(new SetupApiError('x', 401)).toBeInstanceOf(Error);
  });
});
