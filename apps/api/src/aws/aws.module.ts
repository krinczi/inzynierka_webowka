import { Module } from '@nestjs/common';
import { AwsController } from './aws.controller';
import { AwsIotService } from './aws-iot.service';

@Module({
  controllers: [AwsController],
  providers: [AwsIotService],
  exports: [AwsIotService]
})
export class AwsModule {}
