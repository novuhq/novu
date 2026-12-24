import { Module, Provider } from '@nestjs/common';
import { TracingModule } from '@novu/application-generic';
import { SentryModule } from '@sentry/nestjs/setup';
import packageJson from '../package.json';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { env } from './config/env';
import { HealthModule } from './health/health.module';
import { SharedModule } from './shared/shared.module';
import { SocketModule } from './socket/socket.module';

const modules = [
  SharedModule,
  HealthModule,
  TracingModule.register(packageJson.name, packageJson.version),
  SocketModule,
];

const providers: Provider[] = [AppService];

if (env.SENTRY_DSN) {
  modules.unshift(SentryModule.forRoot());
}

@Module({
  imports: modules,
  exports: [SocketModule],
  controllers: [AppController],
  providers,
})
export class AppModule {}
