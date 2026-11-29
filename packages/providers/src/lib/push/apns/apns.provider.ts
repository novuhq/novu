import { PushProviderIdEnum } from '@novu/shared';
import { IPushOptions, IPushProvider, ISendMessageSuccessResponse } from '@novu/stateless';
import apn from '@parse/node-apn';
import { CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import { PushBaseProvider } from '../push.base-provider';

export class APNSPushProvider extends PushBaseProvider implements IPushProvider {
  id = PushProviderIdEnum.APNS;
  protected casing: CasingEnum = CasingEnum.CAMEL_CASE;

  protected override keyCaseObject: Record<string, string> = {
    contentAvailable: 'content-available',
    launchImage: 'launch-image',
    mutableContent: 'mutable-content',
    urlArgs: 'url-args',
    titleLocKey: 'title-loc-key',
    titleLocArgs: 'title-loc-args',
    actionLocKey: 'action-loc-key',
    locKey: 'loc-key',
    locArgs: 'loc-args',
  };

  /**
   * APNs `reason` values that mean the token itself is dead; a match removes the token from the
   * subscriber. `BadDeviceToken` stays out: Apple also returns it when the token belongs to the other
   * APNs environment (sandbox vs production), which is an integration misconfiguration.
   */
  private readonly INVALID_TOKEN_REASONS = ['Unregistered'];

  private provider: apn.Provider;
  constructor(
    private config: {
      key: string;
      keyId: string;
      teamId: string;
      bundleId: string;
      production: boolean;
    }
  ) {
    super();
    this.config = config;
    this.provider = new apn.Provider({
      token: {
        /*
         * node-apn treats a string key without a `-----BEGIN` header as a FILE PATH and calls
         * `fs.readFileSync` on it. The key is a tenant-supplied integration credential, so always
         * hand it over as a Buffer: it is used as key material only and never read from disk.
         */
        key: Buffer.from(config.key ?? '', 'utf8'),
        keyId: config.keyId,
        teamId: config.teamId,
      },
      production: config.production,
    });
  }

  isTokenInvalid(errorMessage: string): boolean {
    return this.INVALID_TOKEN_REASONS.some((reason) => errorMessage?.includes(`failed for reason: ${reason}`));
  }

  async sendMessage(
    options: IPushOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    delete (options.overrides as { notificationIdentifiers?: unknown } | undefined)?.notificationIdentifiers;
    const transformedBody = this.transform(bridgeProviderData, {
      body: options.content,
      title: options.title,
      payload: options.payload,
      topic: this.config.bundleId,
      ...options.overrides,
    }).body as Record<string, unknown>;

    const collapseId =
      transformedBody.collapseId != null && transformedBody.collapseId !== ''
        ? transformedBody.collapseId
        : options.messageId;

    const notification = new apn.Notification({
      ...transformedBody,
      ...(collapseId != null && collapseId !== '' ? { collapseId } : {}),
    });
    const res = await this.provider.send(notification, options.target);

    if (res.failed.length > 0) {
      throw new Error(
        res.failed
          .map(
            (failed) =>
              `${failed.device} failed for reason: ${failed.response?.reason ?? failed.error?.message ?? 'unknown'}`
          )
          .join(',')
      );
    }

    this.provider.shutdown();

    return {
      ids: res.sent?.map((response) => response.device),
      date: new Date().toISOString(),
    };
  }
}
