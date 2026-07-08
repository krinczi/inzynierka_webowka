import { Module } from '@nestjs/common';
import { AwsModule } from '../aws/aws.module';
import { DevicesModule } from '../devices/devices.module';
import { ConfigurationController } from './configuration.controller';
import { ConfigurationService } from './configuration.service';

@Module({
  imports: [DevicesModule, AwsModule],
  controllers: [ConfigurationController],
  providers: [ConfigurationService]
})
export class ConfigurationModule {}
