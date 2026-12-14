import { Logger } from '@nestjs/common';
import { PlainClient } from '@team-plain/typescript-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupportService } from './support.service';

/*
 * @team-plain/typescript-sdk pins zod 3.22.4, and pnpm-workspace.yaml overrides that to zod 4
 * (GHSA-mrhx-c7xc-m3w5). The SDK uses zod to recognise mutation errors and failed GraphQL
 * responses. If those schemas stop matching, a mutation error is no longer reported as one,
 * so these cases guard the SDK and zod pairing that the lockfile resolves.
 */

const CUSTOMER = { emailAddress: 'jane@example.com', fullName: 'Jane Doe', novuUserId: 'user_1' };

const MUTATION_ERROR = {
  __typename: 'MutationError',
  message: 'There was a validation error.',
  type: 'VALIDATION',
  code: 'input_validation',
  fields: [{ field: 'identifier.emailAddress', message: 'Invalid email address.', type: 'VALIDATION' }],
};

const GRAPHQL_FAILURE = {
  errors: [
    {
      message: 'Field "onCreate" of required type was not provided.',
      locations: [{ line: 1, column: 1 }],
      extensions: { code: 'BAD_USER_INPUT' },
    },
  ],
};

function plainResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'apigw-requestid': 'req_1' },
  });
}

describe('SupportService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const originalPlainKey = process.env.PLAIN_SUPPORT_KEY;

  function respondWith(status: number, body: unknown) {
    fetchMock.mockImplementation(async () => plainResponse(status, body));
  }

  beforeEach(() => {
    process.env.PLAIN_SUPPORT_KEY = 'plain-test-key';
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(Logger, 'log').mockImplementation(() => {});
    vi.spyOn(Logger, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalPlainKey === undefined) {
      delete process.env.PLAIN_SUPPORT_KEY;
    } else {
      process.env.PLAIN_SUPPORT_KEY = originalPlainKey;
    }
  });

  describe('upsertCustomer', () => {
    it('returns the upserted customer', async () => {
      respondWith(200, { data: { upsertCustomer: { result: 'CREATED', customer: { id: 'c_1' }, error: null } } });

      const res = await new SupportService().upsertCustomer(CUSTOMER);

      expect(res.data).toEqual({ result: 'CREATED', customer: { id: 'c_1' } });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [, init] = fetchMock.mock.calls[0];
      expect(JSON.parse(init.body).variables.input.identifier).toEqual({ emailAddress: CUSTOMER.emailAddress });
    });

    it('throws the message of a mutation error', async () => {
      respondWith(200, { data: { upsertCustomer: { result: null, customer: null, error: MUTATION_ERROR } } });

      await expect(new SupportService().upsertCustomer(CUSTOMER)).rejects.toThrow(MUTATION_ERROR.message);
    });

    it('throws when Plain rejects the request', async () => {
      respondWith(400, GRAPHQL_FAILURE);

      await expect(new SupportService().upsertCustomer(CUSTOMER)).rejects.toThrow(
        'Malformed query, missing or invalid arguments provided.'
      );
    });
  });

  describe('Plain SDK response parsing', () => {
    const input = {
      identifier: { emailAddress: CUSTOMER.emailAddress },
      onCreate: { fullName: CUSTOMER.fullName, email: { email: CUSTOMER.emailAddress, isVerified: true } },
      onUpdate: {},
    };

    it('reports a mutation error with its field errors', async () => {
      respondWith(200, { data: { upsertCustomer: { result: null, customer: null, error: MUTATION_ERROR } } });

      const res = await new PlainClient({ apiKey: 'plain-test-key' }).upsertCustomer(input);

      expect(res.error).toMatchObject({ type: 'mutation_error', message: MUTATION_ERROR.message });
      expect(res.error).toHaveProperty('errorDetails.fields', MUTATION_ERROR.fields);
    });

    it('does not report a mutation error for a payload with an unknown error type', async () => {
      const error = { ...MUTATION_ERROR, type: 'NOT_A_PLAIN_ERROR_TYPE' };
      respondWith(200, { data: { upsertCustomer: { result: 'CREATED', customer: { id: 'c_1' }, error } } });

      const res = await new PlainClient({ apiKey: 'plain-test-key' }).upsertCustomer(input);

      expect(res.error).toBeUndefined();
      expect(res.data).toEqual({ result: 'CREATED', customer: { id: 'c_1' } });
    });

    it('returns the GraphQL errors of a bad request', async () => {
      respondWith(400, GRAPHQL_FAILURE);

      const res = await new PlainClient({ apiKey: 'plain-test-key' }).upsertCustomer(input);

      expect(res.error).toMatchObject({ type: 'bad_request', graphqlErrors: GRAPHQL_FAILURE.errors });
    });

    it('uses the first GraphQL error as the message of a forbidden response', async () => {
      respondWith(401, GRAPHQL_FAILURE);

      const res = await new PlainClient({ apiKey: 'plain-test-key' }).upsertCustomer(input);

      expect(res.error).toMatchObject({ type: 'forbidden', message: GRAPHQL_FAILURE.errors[0].message });
    });

    it('falls back to the default forbidden message when the body is not a GraphQL failure', async () => {
      respondWith(403, { errors: [{ message: 'missing locations and extensions' }] });

      const res = await new PlainClient({ apiKey: 'plain-test-key' }).upsertCustomer(input);

      expect(res.error).toMatchObject({
        type: 'forbidden',
        message: 'Authentication failed. Please check the provided API key.',
      });
    });
  });
});
