import type { Request } from 'express';
import { Strategy, StrategyCreated } from 'passport';

type Verify = (token: string, done: (error: unknown, user?: unknown) => void) => void;

export class BearerTokenStrategy extends Strategy {
  constructor(private readonly verify: Verify) {
    super();
  }

  authenticate(this: StrategyCreated<BearerTokenStrategy>, request: Request): void {
    const [scheme, token] = (request.headers.authorization ?? '').trim().split(/\s+/);
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      this.fail(401);

      return;
    }

    this.verify(token, (error, user) => {
      if (error) {
        this.error(error);
      } else if (user) {
        this.success(user);
      } else {
        this.fail(401);
      }
    });
  }
}
