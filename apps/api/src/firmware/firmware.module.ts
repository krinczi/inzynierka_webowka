import { Module } from '@nestjs/common';
import { AwsModule } from '../aws/aws.module';
import { JobsModule } from '../jobs/jobs.module';
import { FirmwareController } from './firmware.controller';
import { FirmwarePackageService } from './firmware-package.service';
import { FirmwareService } from './firmware.service';

@Module({
  imports: [AwsModule, JobsModule],
  controllers: [FirmwareController],
  providers: [FirmwareService, FirmwarePackageService],
  exports: [FirmwareService]
})
export class FirmwareModule {}
