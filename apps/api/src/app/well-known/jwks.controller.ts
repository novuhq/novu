import { Controller, Get, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { NovuTokens } from '../shared/services/novu-tokens.service';

@ApiExcludeController()
@Controller({ path: '.well-known/jwks.json', version: VERSION_NEUTRAL })
export class JwksController {
  constructor(private readonly novuTokens: NovuTokens) {}

  @Get()
  getJwks(@Res() res: Response): void {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ keys: this.novuTokens.publicJwks() });
  }
}
