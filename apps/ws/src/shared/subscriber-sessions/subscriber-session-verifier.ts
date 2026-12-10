import { Injectable, Logger } from '@nestjs/common';
import {
  createJwksPublicKeys,
  PublicKeyLookup,
  VerifiedSubscriberSession,
  verifySubscriberSession,
} from '@novu/application-generic';

const LOG_CONTEXT = 'SubscriberSessionVerifier';

@Injectable()
export class SubscriberSessionVerifier {
  private readonly publicKey: PublicKeyLookup;

  constructor() {
    const apiRootUrl = process.env.API_ROOT_URL;
    if (apiRootUrl) {
      this.publicKey = createJwksPublicKeys(apiRootUrl);
    } else {
      Logger.error('API_ROOT_URL is not set: sessions started with a subscriber token will be refused', LOG_CONTEXT);
      this.publicKey = () => undefined;
    }
  }

  verify(token: string): Promise<VerifiedSubscriberSession | undefined> {
    return verifySubscriberSession(token, { jwtSecret: `${process.env.JWT_SECRET}`, publicKey: this.publicKey });
  }
}
