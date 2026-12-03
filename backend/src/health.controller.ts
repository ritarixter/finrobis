import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { Infrastructure } from './infrastructure.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(@Inject(Infrastructure) private readonly infrastructure: Infrastructure) {}

  @Get('live')
  @ApiOkResponse({ description: 'The API process responds' })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOkResponse({ description: 'PostgreSQL and Redis respond' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is unavailable' })
  async ready(): Promise<{ status: 'ok' }> {
    const dependencies = await this.infrastructure.readiness();
    if (!dependencies.postgres || !dependencies.redis) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        code: 'DEPENDENCY_UNAVAILABLE',
      });
    }

    return { status: 'ok' };
  }
}
