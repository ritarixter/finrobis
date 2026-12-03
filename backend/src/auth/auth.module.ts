import { Module } from '@nestjs/common';
import { InfrastructureModule } from '../infrastructure.js';
import { CustomerAccessController, StaffAccessController } from './access.controller.js';
import { AccessService } from './access.service.js';
import { AuthController, SessionGuard } from './auth.http.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [InfrastructureModule],
  controllers: [AuthController, CustomerAccessController, StaffAccessController],
  providers: [AuthService, SessionGuard, AccessService],
  exports: [AuthService, AccessService, SessionGuard],
})
export class AuthModule {}
