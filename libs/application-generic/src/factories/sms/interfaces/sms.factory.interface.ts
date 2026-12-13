import { FactoryIntegration, HandlerContext } from '../../shared/aws-auth';
import { ISmsHandler } from './sms.handler.interface';

export interface ISmsFactory {
  getHandler(integration: FactoryIntegration, context?: HandlerContext): ISmsHandler | null;
}
