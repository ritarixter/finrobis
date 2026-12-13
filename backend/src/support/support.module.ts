import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { InfrastructureModule } from '../infrastructure.js';
import { OperationsModule } from '../operations/operations.module.js';
import { SupportController, SupportReceiptController, SupportQueueController } from './support.controller.js';
import { SupportService } from './support.service.js';

@Module({
  imports: [AuthModule, InfrastructureModule, OperationsModule],
  controllers: [SupportController, SupportReceiptController, SupportQueueController],
  providers: [SupportService],
})
export class SupportModule {}
