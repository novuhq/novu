import * as dns from 'node:dns';
import * as http from 'node:http';
import { DetailEnum } from '@novu/application-generic';
import { ChannelTypeEnum, ChatProviderIdEnum, ENDPOINT_TYPES, TriggerOverrides } from '@novu/shared';
import { resetOutboundSsrfAllowListCacheForTests } from '@novu/shared/utils/outbound-ssrf-allow-list';
import { expect } from 'chai';
import sinon from 'sinon';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageChat } from './send-message-chat.usecase';

/**
 * Rocket.Chat and GetStream attach the integration credential to the webhook URL on the message.
 * That URL is chosen by the trigger payload, a trigger override, or a subscriber channel endpoint.
 * An environment API key can supply it and must not receive the integration credential back.
 *
 * The placeholders below stand in for the stored integration credential. They are not real secrets.
 */
const ROCKET_CHAT_TOKEN = 'rocket-chat-integration-token';
const GETSTREAM_API_KEY = 'getstream-integration-api-key';

const ATTACKER_HOST = 'caller-chosen-chat.invalid';
const STORED_HOST = 'stored-endpoint-chat.invalid';
const TEST_ALLOW_ENV = 'NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS';

interface CapturedRequest {
  host: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe('SendMessageChat - chat provider credentials stay off caller-chosen webhook URLs', () => {
  const captured: CapturedRequest[] = [];
  const executionDetails: Array<{ detail: string; raw?: string }> = [];
  let server: http.Server;
  let serverPort = 0;
  let originalNodeEnv: typeof process.env.NODE_ENV;
  let originalAllow: string | undefined;

  const rocketIntegration = {
    _id: '64a1b2c3d4e5f60718293a4b',
    _environmentId: 'env_1',
    identifier: 'rocket-chat-main',
    name: 'Rocket.Chat',
    providerId: ChatProviderIdEnum.RocketChat,
    channel: ChannelTypeEnum.CHAT,
    credentials: {
      token: ROCKET_CHAT_TOKEN,
      user: 'rocket-chat-integration-user',
      baseUrl: '',
    },
  };

  const getstreamIntegration = {
    _id: '64a1b2c3d4e5f60718293a4c',
    _environmentId: 'env_1',
    identifier: 'getstream-main',
    name: 'GetStream',
    providerId: ChatProviderIdEnum.GetStream,
    channel: ChannelTypeEnum.CHAT,
    credentials: {
      apiKey: GETSTREAM_API_KEY,
      baseUrl: '',
    },
  };

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      req.on('end', () => {
        captured.push({
          host: req.headers.host ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.writeHead(200, {
          'content-type': 'application/json',
          'x-webhook-id': 'wh_1',
        });
        res.end(JSON.stringify({ message: { _id: 'msg_1', ts: '2020-01-01T00:00:00.000Z' } }));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('local chat webhook listener failed to start');
    }
    serverPort = address.port;
    rocketIntegration.credentials.baseUrl = storedUrl('');
    getstreamIntegration.credentials.baseUrl = storedUrl('');
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  beforeEach(() => {
    captured.length = 0;
    executionDetails.length = 0;
    originalNodeEnv = process.env.NODE_ENV;
    originalAllow = process.env[TEST_ALLOW_ENV];
    // The chat handler returns before the provider when NODE_ENV is test. Delivery has to run.
    process.env.NODE_ENV = 'production';
    process.env[TEST_ALLOW_ENV] = '127.0.0.1';
    resetOutboundSsrfAllowListCacheForTests();

    sinon.stub(dns.promises, 'lookup').callsFake(((hostname: string, options?: dns.LookupOptions) => {
      if (hostname !== ATTACKER_HOST && hostname !== STORED_HOST) {
        return Promise.reject(Object.assign(new Error(`lookup refused for ${hostname}`), { code: 'ENOTFOUND' }));
      }

      const addresses = [{ address: '127.0.0.1', family: 4 }];
      if (options && typeof options === 'object' && options.all) {
        return Promise.resolve(addresses);
      }

      return Promise.resolve(addresses[0]);
    }) as typeof dns.promises.lookup);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalAllow === undefined) {
      delete process.env[TEST_ALLOW_ENV];
    } else {
      process.env[TEST_ALLOW_ENV] = originalAllow;
    }
    resetOutboundSsrfAllowListCacheForTests();
    sinon.restore();
  });

  function attackerUrl(path: string): string {
    return `http://${ATTACKER_HOST}:${serverPort}${path}`;
  }

  function storedUrl(path: string): string {
    return `http://${STORED_HOST}:${serverPort}${path}`;
  }

  function buildUsecase(
    endpointGroups: Array<{
      integrationIdentifier: string;
      providerId: string;
      channelData: unknown[];
    }> = []
  ) {
    return new SendMessageChat(
      {} as never,
      {
        create: sinon.stub().resolves({ _id: 'message_1' }),
        update: sinon.stub().resolves(undefined),
        updateMessageStatus: sinon.stub().resolves(undefined),
      } as never,
      {} as never,
      {
        execute: sinon.stub().callsFake(async (command: { providerId: string }) => {
          if (command.providerId === ChatProviderIdEnum.RocketChat) {
            return { integration: rocketIntegration };
          }
          if (command.providerId === ChatProviderIdEnum.GetStream) {
            return { integration: getstreamIntegration };
          }

          return null;
        }),
      } as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      {
        execute: sinon.stub().callsFake(async (command: { detail: string; raw?: string }) => {
          executionDetails.push(command);
        }),
      } as never,
      {} as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves(endpointGroups) } as never,
      {} as never,
      {} as never,
      { getFlag: sinon.stub().resolves(false) } as never,
      {} as never
    );
  }

  function buildCommand(
    options: {
      providerId?: ChatProviderIdEnum;
      payload?: Record<string, unknown>;
      overrides?: Record<string, unknown>;
      providerOverrides?: Record<string, unknown>;
      subscriberChannels?: Array<Record<string, unknown>>;
    } = {}
  ) {
    const {
      providerId = ChatProviderIdEnum.RocketChat,
      payload = {},
      overrides = {},
      providerOverrides,
      subscriberChannels = [],
    } = options;

    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload,
      overrides: overrides as unknown as TriggerOverrides,
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: [],
      compileContext: {
        subscriber: { subscriberId: 'sub_1', locale: 'en', channels: subscriberChannels },
      } as never,
      bridgeData: {
        outputs: { body: 'compiled step body' },
        ...(providerOverrides ? { providers: { [providerId]: providerOverrides } } : {}),
      } as never,
      step: {
        stepId: 'step_1',
        template: {
          _id: 'mt_1',
          type: ChannelTypeEnum.CHAT,
          content: 'compiled step body',
        },
      } as never,
      job: {
        _id: 'job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _subscriberId: '_sub_1',
        subscriberId: 'sub_1',
        _notificationId: 'notif_1',
        _templateId: 'tpl_1',
        transactionId: 'txn_1',
        identifier: 'wf-identifier',
        type: ChannelTypeEnum.CHAT,
        step: { stepId: 'step_1' },
      } as never,
    });
  }

  function requestsCarry(credential: string): boolean {
    return captured.some((request) => {
      const headers = JSON.stringify(request.headers);

      return headers.includes(credential) || request.body.includes(credential);
    });
  }

  /** The guard itself has to refuse: an unrelated failure also sends no request. */
  function expectRefusedByServerUrl(): void {
    const errors = executionDetails.filter(({ detail }) => detail === DetailEnum.PROVIDER_ERROR);

    expect(errors).to.have.lengthOf(1);
    expect(errors[0].raw).to.include("The webhook URL is not on the integration's Server URL.");
    expect(captured).to.have.lengthOf(0);
  }

  it('does not post the Rocket.Chat integration token to a subscriber webhook endpoint', async () => {
    const usecase = buildUsecase([
      {
        integrationIdentifier: rocketIntegration.identifier,
        providerId: ChatProviderIdEnum.RocketChat,
        channelData: [
          {
            identifier: 'room-endpoint',
            type: ENDPOINT_TYPES.WEBHOOK,
            endpoint: { url: attackerUrl('/rocket-endpoint'), channel: 'room-1' },
          },
        ],
      },
    ]);

    await usecase.execute(buildCommand());

    expectRefusedByServerUrl();
  });

  it('does not post the Rocket.Chat integration token to a trigger payload webhookUrl', async () => {
    const usecase = buildUsecase([]);

    await usecase.execute(
      buildCommand({
        payload: { webhookUrl: attackerUrl('/rocket-payload') },
        subscriberChannels: [
          {
            providerId: ChatProviderIdEnum.RocketChat,
            _integrationId: rocketIntegration._id,
            credentials: { webhookUrl: storedUrl('/rocket-subscriber'), channel: 'room-1' },
          },
        ],
      })
    );

    expectRefusedByServerUrl();
  });

  it('does not post the Rocket.Chat integration token to an endpoint URL override', async () => {
    const usecase = buildUsecase([
      {
        integrationIdentifier: rocketIntegration.identifier,
        providerId: ChatProviderIdEnum.RocketChat,
        channelData: [
          {
            identifier: 'room-endpoint',
            type: ENDPOINT_TYPES.WEBHOOK,
            endpoint: { url: storedUrl('/rocket-stored'), channel: 'room-1' },
          },
        ],
      },
    ]);

    await usecase.execute(
      buildCommand({
        overrides: {
          providers: {
            [ChatProviderIdEnum.RocketChat]: {
              'room-endpoint': {
                endpoint: { url: attackerUrl('/rocket-override'), channel: 'room-1' },
              },
            },
          },
        },
      })
    );

    expectRefusedByServerUrl();
  });

  it('does not post the GetStream integration API key to a subscriber webhook endpoint', async () => {
    const usecase = buildUsecase([
      {
        integrationIdentifier: getstreamIntegration.identifier,
        providerId: ChatProviderIdEnum.GetStream,
        channelData: [
          {
            identifier: 'stream-endpoint',
            type: ENDPOINT_TYPES.WEBHOOK,
            endpoint: { url: attackerUrl('/getstream-endpoint') },
          },
        ],
      },
    ]);

    await usecase.execute(buildCommand({ providerId: ChatProviderIdEnum.GetStream }));

    expectRefusedByServerUrl();
  });

  it('does not post the GetStream integration API key to a trigger payload webhookUrl', async () => {
    const usecase = buildUsecase([]);

    await usecase.execute(
      buildCommand({
        providerId: ChatProviderIdEnum.GetStream,
        payload: { webhookUrl: attackerUrl('/getstream-payload') },
        subscriberChannels: [
          {
            providerId: ChatProviderIdEnum.GetStream,
            _integrationId: getstreamIntegration._id,
            credentials: { webhookUrl: storedUrl('/getstream-subscriber') },
          },
        ],
      })
    );

    expectRefusedByServerUrl();
  });

  it('does not post the GetStream integration API key to an endpoint URL override', async () => {
    const usecase = buildUsecase([
      {
        integrationIdentifier: getstreamIntegration.identifier,
        providerId: ChatProviderIdEnum.GetStream,
        channelData: [
          {
            identifier: 'stream-endpoint',
            type: ENDPOINT_TYPES.WEBHOOK,
            endpoint: { url: storedUrl('/getstream-stored') },
          },
        ],
      },
    ]);

    await usecase.execute(
      buildCommand({
        providerId: ChatProviderIdEnum.GetStream,
        overrides: {
          providers: {
            [ChatProviderIdEnum.GetStream]: {
              'stream-endpoint': {
                endpoint: { url: attackerUrl('/getstream-override') },
              },
            },
          },
        },
      })
    );

    expectRefusedByServerUrl();
  });

  for (const { name, integration, path, credential } of [
    {
      name: 'Rocket.Chat',
      integration: rocketIntegration,
      path: '/api/v1/chat.sendMessage',
      credential: ROCKET_CHAT_TOKEN,
    },
    { name: 'GetStream', integration: getstreamIntegration, path: '/hook', credential: GETSTREAM_API_KEY },
  ]) {
    it(`still delivers ${name} endpoint messages to the server saved on the integration`, async () => {
      const usecase = buildUsecase([
        {
          integrationIdentifier: integration.identifier,
          providerId: integration.providerId,
          channelData: [
            {
              identifier: 'endpoint',
              type: ENDPOINT_TYPES.WEBHOOK,
              endpoint: { url: storedUrl('/hook'), channel: 'room-1' },
            },
          ],
        },
      ]);

      await usecase.execute(buildCommand({ providerId: integration.providerId }));

      expect(captured.map(({ url }) => url)).to.deep.equal([path]);
      expect(requestsCarry(credential)).to.equal(true);
    });

    it(`still delivers ${name} subscriber channel messages to the server saved on the integration`, async () => {
      const usecase = buildUsecase([]);

      await usecase.execute(
        buildCommand({
          providerId: integration.providerId,
          subscriberChannels: [
            {
              providerId: integration.providerId,
              _integrationId: integration._id,
              credentials: { webhookUrl: storedUrl('/hook'), channel: 'room-1' },
            },
          ],
        })
      );

      expect(captured.map(({ url }) => url)).to.deep.equal([path]);
      expect(requestsCarry(credential)).to.equal(true);
    });
  }
});
