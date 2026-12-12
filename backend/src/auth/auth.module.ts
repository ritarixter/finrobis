import { Module } from '@nestjs/common';
import { InfrastructureModule } from '../infrastructure.js';
import { CustomerAccessController, StaffAccessController } from './access.controller.js';
import { AccessService } from './access.service.js';
import { AuditController } from './audit.controller.js';
import { AuthController, SessionGuard } from './auth.http.js';
import { SessionController, SessionService } from './sessions.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [InfrastructureModule],
  controllers: [AuditController, SessionController, AuthController, CustomerAccessController, StaffAccessController],
  providers: [SessionService, AuthService, SessionGuard, AccessService],
  exports: [AuthService, AccessService, SessionGuard],
})
export class AuthModule {}
