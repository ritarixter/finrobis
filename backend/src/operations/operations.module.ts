import { Module } from '@nestjs/common';
import { InfrastructureModule } from '../infrastructure.js';
import { OperationsService } from './operations.service.js';

@Module({
  imports: [InfrastructureModule],
  providers: [OperationsService],
  exports: [OperationsService],
})
export class OperationsModule {}
