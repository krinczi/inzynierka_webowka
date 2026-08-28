import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { ExportsController } from './exports.controller';
import { ExportsService } from './exports.service';

@Module({
  imports: [DevicesModule],
  controllers: [ExportsController],
  providers: [ExportsService]
})
export class ExportsModule {}
