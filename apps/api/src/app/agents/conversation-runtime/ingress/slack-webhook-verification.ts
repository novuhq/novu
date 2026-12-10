import { UnauthorizedException } from '@nestjs/common';
import { Request as ExpressRequest } from 'express';
import { esmImport } from '../../shared/util/esm-import';
import { toWebRequest } from '../../shared/util/express-to-web-request';

/** The part of `@chat-adapter/slack/webhook` used here (ESM-only, so loaded through `esmImport`). */
interface SlackWebhookModule {
  /** Checks the signature and request age, returns the raw body. */
  verifySlackRequest(request: Request, options: { signingSecret?: string }): Promise<string>;
  SlackWebhookVerificationError: new (...args: never[]) => Error;
}

/** Verifies a Slack webhook's signature against the integration's signing secret and returns the parsed body. */
export async function verifySlackWebhookBody<T>(req: ExpressRequest, signingSecret?: string): Promise<T> {
  const { verifySlackRequest, SlackWebhookVerificationError }: SlackWebhookModule =
    await esmImport('@chat-adapter/slack/webhook');

  let body: string;
  try {
    body = await verifySlackRequest(toWebRequest(req), { signingSecret });
  } catch (err) {
    if (err instanceof SlackWebhookVerificationError) {
      throw new UnauthorizedException('Invalid Slack request signature');
    }

    throw err;
  }

  return JSON.parse(body) as T;
}
