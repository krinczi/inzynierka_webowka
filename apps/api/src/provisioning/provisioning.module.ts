import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { ProvisioningController } from './provisioning.controller';
import { ProvisioningService } from './provisioning.service';

@Module({
  imports: [DevicesModule],
  controllers: [ProvisioningController],
  providers: [ProvisioningService]
})
export class ProvisioningModule {}
