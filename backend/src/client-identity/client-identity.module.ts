import { Module } from '@nestjs/common';
import { InfrastructureModule } from '../infrastructure.js';
import { ClientIdentityService } from './client-identity.service.js';

@Module({
  imports: [InfrastructureModule],
  providers: [ClientIdentityService],
  exports: [ClientIdentityService],
})
export class ClientIdentityModule {}
