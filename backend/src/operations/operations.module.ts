import { Module } from '@nestjs/common';
import { InfrastructureModule } from '../infrastructure.js';
import { AuthModule } from '../auth/auth.module.js';
import { OperationNoteController } from './notes.controller.js';
import { OperationNotes } from './notes.service.js';
import { OperationsService } from './operations.service.js';

@Module({
  imports: [InfrastructureModule, AuthModule],
  controllers: [OperationNoteController],
  providers: [OperationsService, OperationNotes],
  exports: [OperationsService],
})
export class OperationsModule {}
