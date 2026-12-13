import 'reflect-metadata';
import { Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { observeRequest } from './http/telemetry.js';
import { ipLimit } from './http/limits.js';
import { AccessAudit } from './http/audit.js';
import { ApiErrorFilter, documentContract, QueryGuard, requestBounds } from './http/contract.js';
import helmet from 'helmet';
import { AgreementsModule } from './agreements/agreements.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ClientIdentityModule } from './client-identity/client-identity.module.js';
import { APP_CONFIG } from './config.js';
import type { AppConfig } from './config.js';
import { OnboardingModule } from './onboarding/drafts.controller.js';
import { DocumentsModule } from './documents/documents.module.js';
import { RetentionModule } from './retention/holds.js';
import { InboxModule } from './notifications/inbox.js';
import { SupportModule } from './support/support.module.js';
import { HealthController } from './health.controller.js';
import { InfrastructureModule } from './infrastructure.js';

@Module({
  imports: [InfrastructureModule, ClientIdentityModule, AuthModule, SupportModule, AgreementsModule, InboxModule, RetentionModule, DocumentsModule, OnboardingModule],
  controllers: [HealthController],
  providers: [AccessAudit],
})
class AppModule {}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false, bodyParser: false });
  const config = app.get<AppConfig>(APP_CONFIG);
  if (config.environment === 'test') app.useLogger(false);
  app.use(helmet());
  app.use(observeRequest);
  app.use(ipLimit(config.apiLimits.ip));
  app.use(requestBounds);
  app.useBodyParser('json', { limit: '32kb', inflate: false });
  app.useGlobalGuards(new QueryGuard(app.get(Reflector)));
  const audit = app.get(AccessAudit);
  app.useGlobalInterceptors(audit);
  app.useGlobalFilters(new ApiErrorFilter(audit));
  if (config.trustedProxyIps.length) app.set('trust proxy', config.trustedProxyIps);
  const apiPrefix = 'api/v1';
  app.setGlobalPrefix(apiPrefix);

  if (config.environment !== 'production') {
    app.use(`/${apiPrefix}/docs`, helmet.contentSecurityPolicy({
      directives: {
        connectSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        upgradeInsecureRequests: null,
      },
    }));

    const metadata = new DocumentBuilder()
      .setTitle('Finrobis API')
      .setVersion('1')
      .setDescription([
        'API клиентского кабинета и бэкофиса Finrobis. JSON до 32 КиБ. Для документов размер указан в списке запросов, URL до 2048 байт.',
        'При ответе 429 дождитесь указанного в Retry-After числа секунд. Для защищённых запросов учитываются адрес, пользователь и тип действия.',
        'Передайте поддержке X-Request-Id при ошибке. При OUTCOME_UNKNOWN проверьте квитанцию в разделе Command receipts. Пока квитанции нет, итог может быть неизвестен. Если использовали Idempotency-Key, повторите те же данные с тем же ключом.',
        'Выполните `POST /api/v1/auth/{audience}/login`, скопируйте `token` из ответа и вставьте его в **Authorize** без префикса `Bearer`.',
        'После входа клиента вызовите GET /api/v1/customer/clients. Для clientId используйте id из ответа.',
        'Для записи обращений, заметок к операциям, согласий и загрузки документов укажите `Idempotency-Key`. При повторе той же команды используйте тот же ключ.',
      ].join('\n\n'))
      .addBearerAuth()
      .build();

    SwaggerModule.setup('docs', app, () => documentContract(SwaggerModule.createDocument(app, metadata)), {
      raw: ['json'],
      useGlobalPrefix: true,
      jsonDocumentUrl: 'openapi.json',
      customSiteTitle: 'Finrobis API — Swagger UI',
      swaggerOptions: {
        displayRequestDuration: true,
        filter: true,
        persistAuthorization: false,
        validatorUrl: null,
      },
    });
  }

  return app;
}
