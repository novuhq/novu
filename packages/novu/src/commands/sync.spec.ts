import axios from 'axios';
import { afterEach, describe, expect, it, MockedFunction, vi } from 'vitest';

import { sync } from './sync';

vi.mock('axios', () => {
  return {
    default: {
      post: vi.fn(),
      get: vi.fn(),
      put: vi.fn(),
    },
  };
});

describe('sync command', () => {
  describe('sync function', () => {
    afterEach(() => {
      vi.clearAllMocks();
      vi.restoreAllMocks();
    });

    it('happy case of execute sync functions', async () => {
      const bridgeUrl = 'https://bridge.novu.co';
      const secretKey = 'your-api-key';
      const apiUrl = 'https://api.novu.co';
      const syncData = { someData: 'from sync' };

      const syncRestCallSpy = vi.spyOn(axios, 'post');

      (axios.post as MockedFunction<typeof axios.post>).mockResolvedValueOnce({
        data: syncData,
      });

      const response = await sync(bridgeUrl, secretKey, apiUrl);

      const expectBackendUrl = `${apiUrl}/v1/bridge/sync?source=cli`;
      expect(syncRestCallSpy).toHaveBeenCalledWith(
        expectBackendUrl,
        expect.objectContaining({ bridgeUrl }),
        expect.objectContaining({
          headers: {
            Authorization: expect.any(String),
            'Content-Type': 'application/json',
            'Novu-User-Agent': expect.stringMatching(/^novu-cli\/\d+\.\d+\.\d+/),
          },
        })
      );
      expect(response).toEqual(syncData);
    });

    it('sets the production bridge URL of every agent the API reports, without calling the bridge', async () => {
      const bridgeUrl = 'https://bridge.novu.co';
      const secretKey = 'your-api-key';
      const apiUrl = 'https://api.novu.co';

      (axios.post as MockedFunction<typeof axios.post>).mockResolvedValueOnce({
        status: 201,
        data: { data: [], agents: [{ agentId: 'support-bot' }, { agentId: 'billing bot' }] },
      });
      (axios.put as MockedFunction<typeof axios.put>).mockResolvedValue({ data: {} });
      vi.spyOn(console, 'log').mockImplementation(() => {});

      await sync(bridgeUrl, secretKey, apiUrl);

      const auth = expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `ApiKey ${secretKey}` }),
      });
      expect(axios.put).toHaveBeenCalledTimes(2);
      expect(axios.put).toHaveBeenCalledWith(`${apiUrl}/v1/agents/support-bot/bridge`, { bridgeUrl }, auth);
      expect(axios.put).toHaveBeenCalledWith(`${apiUrl}/v1/agents/billing%20bot/bridge`, { bridgeUrl }, auth);
      expect(axios.get).not.toHaveBeenCalled();
    });

    it('skips agent bridge URLs when an older API does not report agents', async () => {
      (axios.post as MockedFunction<typeof axios.post>).mockResolvedValueOnce({ status: 201, data: { data: [] } });
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      await sync('https://bridge.novu.co', 'your-api-key', 'https://api.novu.co');

      expect(axios.put).not.toHaveBeenCalled();
      expect(axios.get).not.toHaveBeenCalled();
    });

    it('prints the API error body and exits on a non-2xx response without leaking the secret key', async () => {
      const secretKey = 'not-a-real-key';
      const errorBody = { statusCode: 400, message: ['bridgeUrl is not reachable'], error: 'Bad Request' };
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        throw new Error(`process.exit(${code})`);
      }) as never);
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      (axios.post as MockedFunction<typeof axios.post>).mockResolvedValueOnce({ status: 400, data: errorBody });

      await expect(sync('https://bridge.novu.co', secretKey, 'https://api.novu.co')).rejects.toThrow('process.exit(1)');

      expect(axios.post).toHaveBeenCalledWith(
        expect.any(String),
        expect.anything(),
        expect.objectContaining({ validateStatus: expect.any(Function) })
      );
      const validateStatus = (axios.post as MockedFunction<typeof axios.post>).mock.calls[0][2]?.validateStatus;
      expect(validateStatus?.(400)).toBe(true);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      const printed = String(consoleErrorSpy.mock.calls[0][0]);
      expect(printed).toBe(`Error: ${JSON.stringify(errorBody)}`);
      expect(printed).not.toContain(secretKey);
      expect(axios.put).not.toHaveBeenCalled();
    });

    it('prints only the error message and exits on a network error without leaking the secret key', async () => {
      const secretKey = 'not-a-real-key';
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        throw new Error(`process.exit(${code})`);
      }) as never);
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const networkError = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:4999'), {
        config: { headers: { Authorization: `ApiKey ${secretKey}` } },
      });

      (axios.post as MockedFunction<typeof axios.post>).mockRejectedValueOnce(networkError);

      await expect(sync('https://bridge.novu.co', secretKey, 'https://api.novu.co')).rejects.toThrow('process.exit(1)');

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      const printed = consoleErrorSpy.mock.calls[0][0];
      expect(printed).toBeInstanceOf(Error);
      expect(printed).not.toBe(networkError);
      expect((printed as Error).message).toBe('Failed to sync with the Novu API: connect ECONNREFUSED 127.0.0.1:4999');
      expect(Object.keys(printed as Error)).toEqual([]);
    });
  });
});
