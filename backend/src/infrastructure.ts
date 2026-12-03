import { Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { APP_CONFIG, loadConfig } from './config.js';
import type { AppConfig } from './config.js';

export const POSTGRES_POOL = Symbol('POSTGRES_POOL');
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

@Injectable()
export class Infrastructure implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(Infrastructure.name);
  readonly postgres: Pool;
  readonly redis: Redis;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.postgres = new Pool({
      connectionString: config.databaseUrl,
      connectionTimeoutMillis: 1500,
      statement_timeout: 1500,
      query_timeout: 2000,
    });
    this.postgres.on('error', () => this.logger.warn('Idle PostgreSQL connection failed'));

    this.redis = new Redis(config.redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 1500,
      commandTimeout: 1500,
      maxRetriesPerRequest: 0,
    });
    this.redis.on('reconnecting', () => this.logger.debug('Reconnecting to Redis'));
  }

  onModuleInit(): void {
    // The API can answer liveness probes while dependencies start or recover.
    void this.redis.connect().catch(() => this.logger.warn('Initial Redis connection failed'));
  }

  async readiness(): Promise<{ postgres: boolean; redis: boolean }> {
    const [postgres, redis] = await Promise.allSettled([
      this.postgres.query('SELECT 1'),
      this.redis.ping(),
    ]);

    return {
      postgres: postgres.status === 'fulfilled',
      redis: redis.status === 'fulfilled' && redis.value === 'PONG',
    };
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.postgres.end();
  }
}

@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig(process.env) },
    Infrastructure,
    {
      provide: POSTGRES_POOL,
      inject: [Infrastructure],
      useFactory: (infrastructure: Infrastructure) => infrastructure.postgres,
    },
    {
      provide: REDIS_CLIENT,
      inject: [Infrastructure],
      useFactory: (infrastructure: Infrastructure) => infrastructure.redis,
    },
  ],
  exports: [APP_CONFIG, Infrastructure, POSTGRES_POOL, REDIS_CLIENT],
})
export class InfrastructureModule {}
