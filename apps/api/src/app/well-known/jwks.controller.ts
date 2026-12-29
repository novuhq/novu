import { Controller, Get, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { JWKS_PATH, NoCustomerData } from '@novu/application-generic';
import type { Response } from 'express';
import { CONTEXT_PATH } from '../../config/env.config';
import { NovuTokens } from '../shared/services/novu-tokens.service';

const JWKS_AT_ROOT_AND_CONTEXT_PATH = [...new Set([JWKS_PATH, `/${CONTEXT_PATH}${JWKS_PATH.slice(1)}`])];

@ApiExcludeController()
@Controller({ path: JWKS_AT_ROOT_AND_CONTEXT_PATH, version: VERSION_NEUTRAL })
export class JwksController {
  constructor(private readonly novuTokens: NovuTokens) {}

  @Get()
  @NoCustomerData('public signing keys')
  getJwks(@Res() res: Response): void {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ keys: this.novuTokens.publicJwks() });
  }
}
