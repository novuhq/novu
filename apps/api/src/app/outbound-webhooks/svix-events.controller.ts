import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { NoCustomerData } from '@novu/application-generic';
import type { Request } from 'express';
import {
  RecordSvixEndpointEvent,
  type SvixEventHeaders,
} from './usecases/record-svix-endpoint-event/record-svix-endpoint-event.usecase';

/** Svix's operational webhooks about the environments' webhook endpoints. Public: Svix signs every request. */
@Controller('/webhooks')
@ApiExcludeController()
export class SvixEventsController {
  constructor(private readonly recordSvixEndpointEvent: RecordSvixEndpointEvent) {}

  @Post('/svix')
  @NoCustomerData('no body')
  @HttpCode(HttpStatus.NO_CONTENT)
  async handleEvent(@Req() req: RawBodyRequest<Request>, @Headers() headers: Record<string, string>): Promise<void> {
    const svixHeaders = {
      'svix-id': headers['svix-id'],
      'svix-timestamp': headers['svix-timestamp'],
      'svix-signature': headers['svix-signature'],
    };

    if (!req.rawBody || !svixHeaders['svix-id'] || !svixHeaders['svix-timestamp'] || !svixHeaders['svix-signature']) {
      throw new UnauthorizedException('Missing Svix headers');
    }

    await this.recordSvixEndpointEvent.execute(req.rawBody.toString(), svixHeaders as SvixEventHeaders);
  }
}
