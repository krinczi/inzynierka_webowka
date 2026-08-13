import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { OperationsController } from './operations.controller';
import { OperationsService } from './operations.service';

@Module({
  imports: [DevicesModule],
  controllers: [OperationsController],
  providers: [OperationsService]
})
export class OperationsModule {}
