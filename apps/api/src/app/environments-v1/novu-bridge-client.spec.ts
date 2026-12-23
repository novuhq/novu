import { InternalServerErrorException } from '@nestjs/common';
import {
  buildNovuSignatureHeader,
  GetDecryptedSecretKey,
  InMemoryLRUCacheService,
  PinoLogger,
} from '@novu/application-generic';
import { workflow } from '@novu/framework/express';
import { PostActionEnum, type Workflow } from '@novu/framework/internal';
import { NovuHandler } from '@novu/framework/nest';
import { expect } from 'chai';
import type { Request, Response } from 'express';
import sinon from 'sinon';
import { isBridgeRequestSigned, NovuBridgeClient, shouldConstructBridgeWorkflow } from './novu-bridge-client';
import { ConstructFrameworkWorkflow } from './usecases/construct-framework-workflow';

describe('shouldConstructBridgeWorkflow', () => {
  it('requires POST even when the query names a POST action', () => {
    const req = { method: 'GET', query: { action: PostActionEnum.EXECUTE } };

    expect(shouldConstructBridgeWorkflow(req)).to.equal(false);
  });

  it('allows POST requests that name a supported action', () => {
    const req = { method: 'POST', query: { action: PostActionEnum.PREVIEW } };

    expect(shouldConstructBridgeWorkflow(req)).to.equal(true);
  });

  it('ignores POST requests without a POST action query param', () => {
    const req = { method: 'POST', query: {} };

    expect(shouldConstructBridgeWorkflow(req)).to.equal(false);
  });
});

describe('isBridgeRequestSigned', () => {
  const secretKey = 'secret-key';
  const body = { controls: { subject: 'Hello' } };

  function request(signature: string | string[] | undefined, requestBody: unknown = body) {
    return { headers: { 'novu-signature': signature }, body: requestBody };
  }

  it('accepts a header that Novu built for the same body and key', async () => {
    const header = buildNovuSignatureHeader(secretKey, body);

    expect(await isBridgeRequestSigned(request(header), [secretKey])).to.equal(true);
  });

  it('reads the first value when the header is repeated', async () => {
    const header = buildNovuSignatureHeader(secretKey, body);

    expect(await isBridgeRequestSigned(request([header, 'v1=bad']), [secretKey])).to.equal(true);
  });

  it('rejects a request without a signature', async () => {
    expect(await isBridgeRequestSigned(request(undefined), [secretKey])).to.equal(false);
  });

  it('rejects a signature made with another key', async () => {
    const header = buildNovuSignatureHeader('other-key', body);

    expect(await isBridgeRequestSigned(request(header), [secretKey])).to.equal(false);
  });

  it('rejects a signature for a different body', async () => {
    const header = buildNovuSignatureHeader(secretKey, body);

    expect(await isBridgeRequestSigned(request(header, { controls: { subject: 'Changed' } }), [secretKey])).to.equal(
      false
    );
  });
});

describe('NovuBridgeClient.handleRequest signature order', () => {
  const environmentId = '6400000000000000000000aa';
  const secretKey = 'secret-key';
  const body = { controls: {}, payload: {}, subscriber: {}, state: [] };

  type FakeResponse = { statusCode?: number; body?: unknown; setHeader: () => void };

  function buildClient(executeImpl: () => Promise<Workflow>) {
    const constructFrameworkWorkflow = { execute: sinon.stub().callsFake(executeImpl) };
    const inMemoryLRUCacheService = { get: sinon.stub().resolves([secretKey]) };
    const logger = { error: sinon.stub(), warn: sinon.stub() };

    const client = new NovuBridgeClient(
      new NovuHandler(),
      constructFrameworkWorkflow as unknown as ConstructFrameworkWorkflow,
      {} as GetDecryptedSecretKey,
      inMemoryLRUCacheService as unknown as InMemoryLRUCacheService,
      logger as unknown as PinoLogger
    );

    return { client, constructFrameworkWorkflow };
  }

  async function send(client: NovuBridgeClient, signature?: string) {
    const query = { action: PostActionEnum.EXECUTE, workflowId: 'welcome', stepId: 'in-app' };
    const req = {
      method: 'POST',
      params: { environmentId },
      query,
      body,
      headers: { host: 'api.novu.test', ...(signature ? { 'novu-signature': signature } : {}) },
      protocol: 'https',
      originalUrl: `/v1/environments/${environmentId}/bridge?action=execute&workflowId=welcome&stepId=in-app`,
    };
    const res: FakeResponse & { status: (code: number) => { send: (payload: unknown) => void } } = {
      setHeader: () => undefined,
      status(code: number) {
        res.statusCode = code;

        return {
          send: (payload: unknown) => {
            res.body = payload;
          },
        };
      },
    };

    await client.handleRequest(req as unknown as Request, res as unknown as Response);

    return res;
  }

  const existingWorkflow = async () =>
    workflow('welcome', async ({ step }) => {
      await step.inApp('in-app', async () => ({ body: 'Hello' }));
    });
  const missingWorkflow = async (): Promise<Workflow> => {
    throw new InternalServerErrorException('Workflow welcome not found');
  };

  for (const [name, executeImpl] of [
    ['exists', existingWorkflow],
    ['does not exist', missingWorkflow],
  ] as const) {
    it(`returns 401 without loading the workflow when the signature is missing and the workflow ${name}`, async () => {
      const { client, constructFrameworkWorkflow } = buildClient(executeImpl);

      const res = await send(client);

      expect(res.statusCode).to.equal(401);
      expect(constructFrameworkWorkflow.execute.called).to.equal(false);
    });

    it(`returns 401 without loading the workflow when the signature uses another key and the workflow ${name}`, async () => {
      const { client, constructFrameworkWorkflow } = buildClient(executeImpl);

      const res = await send(client, buildNovuSignatureHeader('other-key', body));

      expect(res.statusCode).to.equal(401);
      expect(constructFrameworkWorkflow.execute.called).to.equal(false);
    });
  }

  it('loads the workflow for a signed request', async () => {
    const { client, constructFrameworkWorkflow } = buildClient(existingWorkflow);

    const res = await send(client, buildNovuSignatureHeader(secretKey, body));

    expect(constructFrameworkWorkflow.execute.calledOnce).to.equal(true);
    expect(constructFrameworkWorkflow.execute.firstCall.args[0]).to.include({
      environmentId,
      workflowId: 'welcome',
      action: PostActionEnum.EXECUTE,
    });
    expect(res.statusCode).to.not.equal(401);
  });
});
