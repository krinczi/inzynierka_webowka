import { Module } from '@nestjs/common';
import { AwsModule } from '../aws/aws.module';
import { DevicesModule } from '../devices/devices.module';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({
  imports: [DevicesModule, AwsModule],
  controllers: [JobsController],
  providers: [JobsService],
  exports: [JobsService]
})
export class JobsModule {}
