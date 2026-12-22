import { HttpException } from '@nestjs/common';
import { ErrorCodeEnum, isFrameworkError } from '@novu/framework/internal';
import { HttpClientError, HttpClientErrorType } from '../../services/http-client';
import { BridgeError } from './execute-bridge-request.command';

/** Rejections of customer content or trigger data, wherever the bridge is hosted. */
const CUSTOMER_VALIDATION_CODES = new Set<string>([
  ErrorCodeEnum.EXECUTION_EVENT_PAYLOAD_INVALID_ERROR,
  ErrorCodeEnum.EXECUTION_EVENT_CONTROL_INVALID_ERROR,
  ErrorCodeEnum.EXECUTION_STATE_CONTROL_INVALID_ERROR,
  ErrorCodeEnum.EXECUTION_STATE_OUTPUT_INVALID_ERROR,
  ErrorCodeEnum.EXECUTION_PROVIDER_OUTPUT_INVALID_ERROR,
  ErrorCodeEnum.STEP_CONTROL_COMPILATION_FAILED_ERROR,
]);

/** Failures that the customer's own endpoint causes when it hosts the bridge. */
const CUSTOMER_ENDPOINT_ERROR_TYPES = new Set<HttpClientErrorType>([
  HttpClientErrorType.HTTP_ERROR,
  HttpClientErrorType.TIMEOUT,
  HttpClientErrorType.PARSE_ERROR,
  HttpClientErrorType.MAX_REDIRECTS,
  HttpClientErrorType.UNSUPPORTED_PROTOCOL,
  HttpClientErrorType.CERTIFICATE_ERROR,
  HttpClientErrorType.SSRF_BLOCKED,
]);

/** Leaves out EADDRINUSE, EAI_AGAIN and ENETUNREACH, which point at our own network. */
const CUSTOMER_ENDPOINT_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
  // The SSRF-safe client, used for every customer bridge, passes certificate errors on as network errors.
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

export class BridgeRequestError extends HttpException {
  constructor(
    bridgeError: BridgeError,
    /** Not a Novu fault, so it should not be reported as one. Kept out of the response body. */
    readonly isCustomerCaused = false
  ) {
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

/** Anything not recognised here counts as a Novu failure, so new failure modes stay visible. */
export function isCustomerBridgeFailure(error: unknown, isNovuHostedBridge: boolean): boolean {
  if (!(error instanceof HttpClientError)) {
    return false;
  }

  if (error.type === HttpClientErrorType.HTTP_ERROR && isFrameworkError(error.responseBody)) {
    if (CUSTOMER_VALIDATION_CODES.has(error.responseBody.code)) {
      return true;
    }

    // Novu builds the step results it sends to the bridge, so a rejected result can be our bug.
    if (error.responseBody.code === ErrorCodeEnum.EXECUTION_STATE_RESULT_INVALID_ERROR) {
      return false;
    }
  }

  if (isNovuHostedBridge) {
    return false;
  }

  if (error.type === HttpClientErrorType.NETWORK_ERROR) {
    return !!error.networkCode && CUSTOMER_ENDPOINT_NETWORK_CODES.has(error.networkCode);
  }

  return CUSTOMER_ENDPOINT_ERROR_TYPES.has(error.type);
}

export function isCustomerCausedBridgeError(error: unknown): boolean {
  return error instanceof BridgeRequestError && error.isCustomerCaused;
}
