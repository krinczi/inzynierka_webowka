import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { MessagingModule } from '../messaging/messaging.module';
import { OperationsController } from './operations.controller';
import { OperationsService } from './operations.service';
import { WorkerAdminService } from './worker-admin.service';

@Module({
  imports: [DevicesModule, MessagingModule],
  controllers: [OperationsController],
  providers: [OperationsService, WorkerAdminService]
})
export class OperationsModule {}
