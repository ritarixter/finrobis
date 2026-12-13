import { Module } from '@nestjs/common';
import { InfrastructureModule } from '../infrastructure.js';
import { CustomerAccessController, StaffAccessController } from './access.controller.js';
import { AccessService } from './access.service.js';
import { AuditController } from './audit.controller.js';
import { AuthController, SessionGuard } from './auth.http.js';
import { ReceiptController, ReceiptReader } from './receipts.js';
import { RelationshipsController } from './relationships.controller.js';
import { RelationshipsService } from './relationships.service.js';
import { SessionController, SessionService } from './sessions.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [InfrastructureModule],
  controllers: [ReceiptController, RelationshipsController, AuditController, SessionController, AuthController, CustomerAccessController, StaffAccessController],
  providers: [ReceiptReader, RelationshipsService, SessionService, AuthService, SessionGuard, AccessService],
  exports: [AuthService, AccessService, SessionGuard],
})
export class AuthModule {}
