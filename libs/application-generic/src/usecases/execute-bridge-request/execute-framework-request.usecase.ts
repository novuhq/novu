import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { BaseRepository, EnvironmentRepository } from '@novu/dal';
import {
  DiscoverOutput,
  GetActionEnum,
  HttpHeaderKeysEnum,
  HttpQueryKeysEnum,
  isFrameworkError,
  PostActionEnum,
} from '@novu/framework/internal';
import { EnvironmentTypeEnum, ResourceOriginEnum } from '@novu/shared';
import { decryptApiKey } from '../../encryption';
import { HttpRequestHeaderKeysEnum } from '../../http';
import { Instrument, InstrumentUsecase } from '../../instrumentation';
import { PinoLogger } from '../../logging';
import { parseSlugId } from '../../pipes/parse-slug-id';
import {
  DEFAULT_RETRIES_LIMIT,
  DEFAULT_TIMEOUT,
  HttpClientError,
  HttpClientErrorType,
  HttpClientService,
  RETRYABLE_ERROR_CODES,
} from '../../services/http-client';
import { getNovuServiceCa, isNovuTlsEnabled } from '../../services/tls';
import {
  BRIDGE_EXECUTION_ERROR,
  bridgeSigningScope,
  buildNovuSignatureHeader,
  isBridgeSignatureMismatch,
  nextSigningKeyOrder,
  orderSigningKeys,
  rememberAcceptedSigningKey,
} from '../../utils';
import { GetDecryptedSecretKey, GetDecryptedSecretKeyCommand } from '../get-decrypted-secret-key';
import { BridgeError, ExecuteBridgeRequestCommand, ExecuteBridgeRequestDto } from './execute-bridge-request.command';

const TUNNEL_ERROR_CODE = 'TUNNEL_ERROR';

class BridgeRequestError extends HttpException {
  constructor(bridgeError: BridgeError) {
    super(
      {
        message: bridgeError.message,
        code: bridgeError.code,
        data: bridgeError.data,
      },
      bridgeError.statusCode,
      {
        cause: bridgeError.cause,
      }
    );
  }
}

@Injectable()
export class ExecuteFrameworkRequest {
  constructor(
    private environmentRepository: EnvironmentRepository,
    private getDecryptedSecretKey: GetDecryptedSecretKey,
    private logger: PinoLogger,
    private httpClient: HttpClientService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute<T extends PostActionEnum | GetActionEnum>(
    command: ExecuteBridgeRequestCommand
  ): Promise<ExecuteBridgeRequestDto<T>> {
    let environment = command.environment;

    if (!environment) {
      const environmentId = parseSlugId(command.environmentId);

      if (!BaseRepository.isInternalId(environmentId)) {
        throw new NotFoundException(`Environment ${command.environmentId} not found`);
      }

      environment = await this.environmentRepository.findOne({
        _id: environmentId,
      });
    }

    if (!environment) {
      throw new NotFoundException(`Environment ${command.environmentId} not found`);
    }

    const bridgeUrl = this.getBridgeUrl(
      environment.bridge?.url || environment.echo?.url,
      command.environmentId,
      command.workflowOrigin,
      command.statelessBridgeUrl,
      command.action
    );

    this.logger.debug(
      `Resolved bridge URL: ${bridgeUrl} for environment ${command.environmentId} and origin ${command.workflowOrigin}`
    );

    const retriesLimit = command.retriesLimit || DEFAULT_RETRIES_LIMIT;
    let bridgeActionUrl: URL;
    try {
      bridgeActionUrl = new URL(bridgeUrl);
    } catch {
      throw new BadRequestException({
        code: BRIDGE_EXECUTION_ERROR.INVALID_BRIDGE_URL.code,
        message: BRIDGE_EXECUTION_ERROR.INVALID_BRIDGE_URL.message(bridgeUrl),
      });
    }
    bridgeActionUrl.searchParams.set(HttpQueryKeysEnum.ACTION, command.action);

    if (environment.type) {
      bridgeActionUrl.searchParams.set('environmentType', environment.type);
    }

    for (const [key, value] of Object.entries(command.searchParams || {})) {
      bridgeActionUrl.searchParams.set(key, value);
    }

    const url = bridgeActionUrl.toString();
    const timeout = bridgeUrl?.includes(process.env.API_INTERNAL_ORIGIN) ? 60_000 : DEFAULT_TIMEOUT;
    const method = [PostActionEnum.EXECUTE, PostActionEnum.PREVIEW].includes(command.action as PostActionEnum)
      ? 'POST'
      : 'GET';

    const signingKeys = await this.resolveSigningKeys(command);

    this.logger.debug(`Making bridge request to \`${url}\``);

    // Always DNS-pin user- or environment-controlled bridge targets (stateless
    // bridgeUrl, EXTERNAL origin, or explicit opt-in). Previously this was gated
    // behind isOutboundSsrfProtectionEnabled() (Cloud EE only), which left
    // self-hosted deployments with only the incomplete sync hostname denylist.
    // Legitimate private/internal bridges must be allow-listed via
    // NOVU_SAFE_OUTBOUND_ALLOW.
    const enforceSsrfProtection =
      command.enforceSsrfProtection === true ||
      !!command.statelessBridgeUrl ||
      command.workflowOrigin === ResourceOriginEnum.EXTERNAL;
    const isNovuHostedBridge = !command.statelessBridgeUrl && command.workflowOrigin === ResourceOriginEnum.NOVU_CLOUD;

    let body: ExecuteBridgeRequestDto<T>;
    try {
      body = await this.sendWithSigningKeyFallback(
        bridgeSigningScope(command.environmentId, bridgeUrl),
        signingKeys,
        (orderedKeys) =>
          this.sendBridgeRequest<T>({
            url,
            method,
            headers: this.buildRequestHeaders(orderedKeys, command.event),
            body: command.event,
            timeout,
            retriesLimit,
            environmentType: environment.type,
            isNovuHostedBridge,
            enforceSsrfProtection,
          }),
        bridgeUrl
      );
    } catch (error) {
      return this.handleResponseError(error, bridgeUrl, command.processError);
    }

    if (command.action === GetActionEnum.DISCOVER && !Array.isArray((body as DiscoverOutput | undefined)?.workflows)) {
      throw new BridgeRequestError({
        url: bridgeUrl,
        code: BRIDGE_EXECUTION_ERROR.INVALID_DISCOVER_RESPONSE.code,
        message: BRIDGE_EXECUTION_ERROR.INVALID_DISCOVER_RESPONSE.message(bridgeUrl),
        statusCode: HttpStatus.BAD_GATEWAY,
      });
    }

    return body;
  }

  /**
   * Sends with the remembered key order. When the bridge says the first `v1`
   * did not match its key, sends once more per remaining key with that key
   * first. A bridge decides this before running any workflow code, so sending
   * again is safe. An environment has at most two keys, so at most one resend.
   */
  private async sendWithSigningKeyFallback<R>(
    signingScope: string,
    secretKeys: readonly string[],
    send: (orderedKeys: readonly string[]) => Promise<R>,
    bridgeUrl: string
  ): Promise<R> {
    let orderedKeys = orderSigningKeys(signingScope, secretKeys);

    for (let attempt = 0; ; attempt++) {
      try {
        const result = await send(orderedKeys);

        if (attempt > 0) {
          rememberAcceptedSigningKey(signingScope, orderedKeys[0]);
        }

        return result;
      } catch (error) {
        if (attempt >= orderedKeys.length - 1 || !this.isSignatureMismatch(error)) {
          throw error;
        }

        this.logger.info(
          `Bridge \`${bridgeUrl}\` rejected the first signature. Sending again with another active secret key first.`
        );
        orderedKeys = nextSigningKeyOrder(orderedKeys);
      }
    }
  }

  private isSignatureMismatch(error: unknown): boolean {
    return (
      error instanceof HttpClientError &&
      error.type === HttpClientErrorType.HTTP_ERROR &&
      isBridgeSignatureMismatch(error.statusCode, error.responseBody)
    );
  }

  private async sendBridgeRequest<T extends PostActionEnum | GetActionEnum>(params: {
    url: string;
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body: ExecuteBridgeRequestCommand['event'];
    timeout: number;
    retriesLimit: number;
    environmentType: EnvironmentTypeEnum | undefined;
    isNovuHostedBridge: boolean;
    enforceSsrfProtection: boolean;
  }): Promise<ExecuteBridgeRequestDto<T>> {
    const { url, method, headers, body, timeout, retriesLimit, environmentType, isNovuHostedBridge } = params;

    const response = await this.httpClient.request<ExecuteBridgeRequestDto<T>>({
      url,
      method,
      headers,
      body,
      timeout,
      retry: {
        limit: retriesLimit,
      },
      /*
       * Certificates are verified for every environment except those of type
       * `dev`, which may point at a local or tunneled bridge with a self-signed
       * certificate. The check uses the environment type, not its display name,
       * so added environments (type `prod`) and environments missing a type
       * verify too. A Novu-hosted bridge is this API calling itself, so once TLS
       * is on its certificate must verify against the private CA in every
       * environment. Externally hosted bridges never see the private CA.
       */
      rejectUnauthorized: environmentType !== EnvironmentTypeEnum.DEV || (isNovuTlsEnabled() && isNovuHostedBridge),
      ca: isNovuHostedBridge ? getNovuServiceCa() : undefined,
      // DNS-pinned SSRF guard for user- or environment-controlled bridge
      // targets (stateless bridgeUrl, EXTERNAL origin, or explicit opt-in).
      // The safe outbound layer pins the connection to a validated public IP
      // and re-runs the policy on every redirect target.
      enforceSsrfProtection: params.enforceSsrfProtection,
      onRetry: ({ statusCode, errorCode, delay }) => {
        if (statusCode) {
          this.logger.info(`Retryable status code ${statusCode} detected. Retrying in ${delay}ms`);
        } else if (errorCode) {
          this.logger.info(`Retryable error code ${errorCode} detected. Retrying in ${delay}ms`);
        }
      },
    });

    return response.body;
  }

  /**
   * Built per attempt so every send carries a fresh timestamp and the key
   * order for that attempt.
   */
  private buildRequestHeaders(signingKeys: readonly string[], event: ExecuteBridgeRequestCommand['event']) {
    return {
      [HttpRequestHeaderKeysEnum.BYPASS_TUNNEL_REMINDER]: 'true',
      [HttpRequestHeaderKeysEnum.CONTENT_TYPE]: 'application/json',
      [HttpHeaderKeysEnum.NOVU_SIGNATURE]: buildNovuSignatureHeader(signingKeys, event || {}),
    };
  }

  /**
   * Sign with every active key already loaded on the environment. That is the
   * same document the bridge call already has, so rotation does not add a read
   * on the trigger path. Keys are appended, and the header keeps that order.
   */
  private async resolveSigningKeys(command: ExecuteBridgeRequestCommand): Promise<string[]> {
    const storedKeys = command.environment?.apiKeys?.map((apiKey) => apiKey.key) ?? [];

    if (storedKeys.length > 0) {
      return storedKeys.map((key) => decryptApiKey(key));
    }

    return this.getDecryptedSecretKey.executeAll(
      GetDecryptedSecretKeyCommand.create({
        environmentId: command.environmentId,
      })
    );
  }

  @Instrument()
  private getBridgeUrl(
    environmentBridgeUrl: string,
    environmentId: string,
    workflowOrigin: ResourceOriginEnum,
    statelessBridgeUrl?: string,
    action?: PostActionEnum | GetActionEnum
  ): string {
    if (statelessBridgeUrl) {
      return statelessBridgeUrl;
    }

    switch (workflowOrigin) {
      case ResourceOriginEnum.NOVU_CLOUD: {
        const apiUrl = this.getApiUrl(action);

        return `${apiUrl}/v1/environments/${environmentId}/bridge`;
      }
      case ResourceOriginEnum.EXTERNAL: {
        if (!environmentBridgeUrl) {
          throw new BadRequestException({
            code: BRIDGE_EXECUTION_ERROR.INVALID_BRIDGE_URL.code,
            message: BRIDGE_EXECUTION_ERROR.INVALID_BRIDGE_URL.message(environmentBridgeUrl),
          });
        }

        return environmentBridgeUrl;
      }
      default:
        throw new Error(`Unsupported workflow origin: ${workflowOrigin}`);
    }
  }

  /**
   * Preview calls the API back on its own port, which serves under API_CONTEXT_PATH,
   * while the configured origins already route to it. With TLS the listener is
   * HTTPS-only, so preview prefers API_INTERNAL_ORIGIN when it is set and otherwise
   * keeps the loopback on HTTPS. The API refuses to boot when the certificate would
   * not verify for that loopback.
   */
  private getApiUrl(action: PostActionEnum | GetActionEnum): string {
    const tlsEnabled = isNovuTlsEnabled();
    const useLoopback = action === PostActionEnum.PREVIEW && !(tlsEnabled && process.env.API_INTERNAL_ORIGIN);
    const loopbackOrigin = `${tlsEnabled ? 'https' : 'http'}://localhost:${process.env.PORT}`;
    const baseUrl = useLoopback ? loopbackOrigin : process.env.API_INTERNAL_ORIGIN || process.env.API_ROOT_URL;

    if (!baseUrl) {
      throw new Error('API URL is not properly configured');
    }

    const cleanBaseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;

    const contextPath = [process.env.GLOBAL_CONTEXT_PATH, useLoopback ? process.env.API_CONTEXT_PATH : undefined]
      .filter(Boolean)
      .join('/');

    return contextPath ? `${cleanBaseUrl}/${contextPath}` : cleanBaseUrl;
  }

  private shouldLogError(statusCode?: number): boolean {
    return !statusCode || statusCode >= 500;
  }

  private handleHttpStatusError(statusCode: number, url: string): Pick<BridgeError, 'code' | 'statusCode' | 'message'> {
    switch (statusCode) {
      case 401:
        return {
          message: BRIDGE_EXECUTION_ERROR.BRIDGE_AUTHENTICATION_FAILED.message(url),
          code: BRIDGE_EXECUTION_ERROR.BRIDGE_AUTHENTICATION_FAILED.code,
          statusCode: HttpStatus.UNAUTHORIZED,
        };
      case 404:
        return {
          message: BRIDGE_EXECUTION_ERROR.BRIDGE_ENDPOINT_UNAVAILABLE.message(url),
          code: BRIDGE_EXECUTION_ERROR.BRIDGE_ENDPOINT_UNAVAILABLE.code,
          statusCode: HttpStatus.NOT_FOUND,
        };
      case 405:
        return {
          message: BRIDGE_EXECUTION_ERROR.BRIDGE_METHOD_NOT_CONFIGURED.message(url),
          code: BRIDGE_EXECUTION_ERROR.BRIDGE_METHOD_NOT_CONFIGURED.code,
          statusCode: HttpStatus.BAD_REQUEST,
        };
      case 413:
        return {
          message: BRIDGE_EXECUTION_ERROR.PAYLOAD_TOO_LARGE.message(url),
          code: BRIDGE_EXECUTION_ERROR.PAYLOAD_TOO_LARGE.code,
          statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        };
      case 502:
        return {
          message: BRIDGE_EXECUTION_ERROR.BRIDGE_ENDPOINT_NOT_FOUND.message(url),
          code: BRIDGE_EXECUTION_ERROR.BRIDGE_ENDPOINT_NOT_FOUND.code,
          statusCode: HttpStatus.NOT_FOUND,
        };
      default:
        return {
          message: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.message(url),
          code: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.code,
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        };
    }
  }

  @Instrument()
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: pre-existing; the switch over HttpClientErrorType scores 37 and is unchanged here.
  private async handleResponseError(
    error: unknown,
    url: string,
    processError: ExecuteBridgeRequestCommand['processError']
  ): Promise<never> {
    let bridgeErrorData: Pick<BridgeError, 'data' | 'code' | 'statusCode' | 'message' | 'cause'>;

    if (!(error instanceof HttpClientError)) {
      this.logger.error({ err: error }, `Unknown bridge non-request error calling \`${url}\``);
      bridgeErrorData = {
        message: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_NON_REQUEST_ERROR.message(url),
        code: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_NON_REQUEST_ERROR.code,
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      };
    } else {
      const body = error.responseBody as Record<string, unknown> | undefined;

      if (error.type === HttpClientErrorType.HTTP_ERROR && isFrameworkError(body)) {
        bridgeErrorData = {
          data: body.data,
          code: body.code,
          message: body.message,
          statusCode: error.statusCode,
        };
      } else {
        switch (error.type) {
          case HttpClientErrorType.TIMEOUT:
            this.logger.error(`Bridge request timeout for \`${url}\``);
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.BRIDGE_REQUEST_TIMEOUT.code,
              message: BRIDGE_EXECUTION_ERROR.BRIDGE_REQUEST_TIMEOUT.message(url),
              statusCode: HttpStatus.REQUEST_TIMEOUT,
            };
            break;

          case HttpClientErrorType.UNSUPPORTED_PROTOCOL:
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.UNSUPPORTED_PROTOCOL.code,
              message: BRIDGE_EXECUTION_ERROR.UNSUPPORTED_PROTOCOL.message(url),
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.READ_ERROR:
            this.logger.error(`Response body could not be read for \`${url}\``);
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.RESPONSE_READ_ERROR.code,
              message: BRIDGE_EXECUTION_ERROR.RESPONSE_READ_ERROR.message(url),
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.UPLOAD_ERROR:
            this.logger.error(`Error uploading request body for \`${url}\``);
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.REQUEST_UPLOAD_ERROR.code,
              message: BRIDGE_EXECUTION_ERROR.REQUEST_UPLOAD_ERROR.message(url),
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.CACHE_ERROR:
            this.logger.error(`Error caching request for \`${url}\``);
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.REQUEST_CACHE_ERROR.code,
              message: BRIDGE_EXECUTION_ERROR.REQUEST_CACHE_ERROR.message(url),
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.MAX_REDIRECTS:
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.MAXIMUM_REDIRECTS_EXCEEDED.code,
              message: BRIDGE_EXECUTION_ERROR.MAXIMUM_REDIRECTS_EXCEEDED.message(url),
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.PARSE_ERROR:
            this.logger.error(`Bridge URL response code is 2xx, but parsing body fails. \`${url}\``);
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.RESPONSE_PARSE_ERROR.code,
              message: BRIDGE_EXECUTION_ERROR.RESPONSE_PARSE_ERROR.message(url),
              statusCode: HttpStatus.BAD_GATEWAY,
            };
            break;

          case HttpClientErrorType.SSRF_BLOCKED:
            // Log the full reason (including resolved IPs / redirect targets)
            // server-side. Return a stable, client-safe message so the
            // endpoint can't be used as an authenticated network-recon probe
            // — see CodeRabbit review on PR #11047.
            this.logger.warn({ err: error }, `Blocked outbound bridge request to \`${url}\``);
            bridgeErrorData = {
              code: error.networkCode || 'SSRF_BLOCKED',
              message: 'The provided bridge URL is blocked by the outbound SSRF policy.',
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.CERTIFICATE_ERROR:
            bridgeErrorData = {
              code: BRIDGE_EXECUTION_ERROR.SELF_SIGNED_CERTIFICATE.code,
              message: BRIDGE_EXECUTION_ERROR.SELF_SIGNED_CERTIFICATE.message(url),
              statusCode: HttpStatus.BAD_REQUEST,
            };
            break;

          case HttpClientErrorType.NETWORK_ERROR:
            if (error.networkCode && RETRYABLE_ERROR_CODES.includes(error.networkCode)) {
              bridgeErrorData = {
                message: BRIDGE_EXECUTION_ERROR.BRIDGE_ENDPOINT_UNAVAILABLE.message(url),
                code: error.networkCode,
                statusCode: HttpStatus.BAD_REQUEST,
              };
            } else if (body?.code === TUNNEL_ERROR_CODE) {
              bridgeErrorData = {
                message: BRIDGE_EXECUTION_ERROR.TUNNEL_NOT_FOUND.message(url),
                code: BRIDGE_EXECUTION_ERROR.TUNNEL_NOT_FOUND.code,
                statusCode: HttpStatus.NOT_FOUND,
              };
            } else {
              this.logger.error(
                { err: error },
                `Unknown bridge request error calling \`${url}\`: \`${JSON.stringify(body)}\``
              );
              bridgeErrorData = {
                message: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.message(url),
                code: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.code,
                statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
              };
            }
            break;

          case HttpClientErrorType.HTTP_ERROR: {
            if (body?.code === TUNNEL_ERROR_CODE) {
              bridgeErrorData = {
                message: BRIDGE_EXECUTION_ERROR.TUNNEL_NOT_FOUND.message(url),
                code: BRIDGE_EXECUTION_ERROR.TUNNEL_NOT_FOUND.code,
                statusCode: HttpStatus.NOT_FOUND,
              };
            } else if (error.statusCode) {
              bridgeErrorData = this.handleHttpStatusError(error.statusCode, url);
              if (this.shouldLogError(error.statusCode)) {
                const logMessage =
                  error.statusCode === 502
                    ? `Local Bridge endpoint not found for \`${url}\``
                    : `Unknown bridge request error calling \`${url}\`: \`${JSON.stringify(body)}\``;
                this.logger.error({ err: error }, logMessage);
              }
            } else {
              this.logger.error(
                { err: error },
                `Unknown bridge request error calling \`${url}\`: \`${JSON.stringify(body)}\``
              );
              bridgeErrorData = {
                message: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.message(url),
                code: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.code,
                statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
              };
            }
            break;
          }

          default:
            this.logger.error(
              { err: error },
              `Unknown bridge request error calling \`${url}\`: \`${JSON.stringify(body)}\``
            );
            bridgeErrorData = {
              message: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.message(url),
              code: BRIDGE_EXECUTION_ERROR.UNKNOWN_BRIDGE_REQUEST_ERROR.code,
              statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
            };
        }
      }
    }

    const fullBridgeError: BridgeError = {
      ...bridgeErrorData,
      cause: error,
      url,
    };

    if (processError) {
      await processError(fullBridgeError);
    }

    throw new BridgeRequestError(fullBridgeError);
  }
}
