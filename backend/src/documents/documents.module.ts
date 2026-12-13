import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { InfrastructureModule } from '../infrastructure.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { DocumentIntake } from './intake.js';

@Module({
  imports: [InfrastructureModule,AuthModule],
  controllers: [DocumentsController],
  providers: [DocumentsService,DocumentIntake],
})
export class DocumentsModule {}
