import { Module } from '@nestjs/common';
import { MessagingModule } from '../messaging/messaging.module';
import { IotIngestController } from './iot-ingest.controller';
import { IotIngestService } from './iot-ingest.service';

@Module({
  imports: [MessagingModule],
  controllers: [IotIngestController],
  providers: [IotIngestService],
  exports: [IotIngestService]
})
export class IotIngestModule {}
