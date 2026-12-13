import { Injectable } from '@nestjs/common';
import { VerifiedSubscriberSession, verifySubscriberSession } from '@novu/application-generic';
import { NovuTokens } from './novu-tokens.service';

@Injectable()
export class SubscriberSessionVerifier {
  constructor(private readonly novuTokens: NovuTokens) {}

  verify(token: string, options?: { ignoreExpiration?: boolean }): Promise<VerifiedSubscriberSession | undefined> {
    return verifySubscriberSession(
      token,
      { jwtSecret: `${process.env.JWT_SECRET}`, publicKey: (alg, kid) => this.novuTokens.publicKey(alg, kid) },
      options
    );
  }
}
