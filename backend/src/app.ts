import 'reflect-metadata';
import { Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AuthModule } from './auth/auth.module.js';
import { ClientIdentityModule } from './client-identity/client-identity.module.js';
import { APP_CONFIG } from './config.js';
import type { AppConfig } from './config.js';
import { SupportModule } from './support/support.module.js';
import { HealthController } from './health.controller.js';
import { InfrastructureModule } from './infrastructure.js';

@Module({
  imports: [InfrastructureModule, ClientIdentityModule, AuthModule, SupportModule],
  controllers: [HealthController],
})
class AppModule {}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false });
  const config = app.get<AppConfig>(APP_CONFIG);
  app.use(helmet());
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
        'API клиентского кабинета и бэкофиса Finrobis.',
        'Выполните `POST /api/v1/auth/{audience}/login`, скопируйте `token` из ответа и вставьте его в **Authorize** без префикса `Bearer`.',
        'Для записи обращений в поддержку укажите `Idempotency-Key`. При повторе той же команды используйте тот же ключ.',
      ].join('\n\n'))
      .addBearerAuth()
      .build();

    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, metadata), {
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
