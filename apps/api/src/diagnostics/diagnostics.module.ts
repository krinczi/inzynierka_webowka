import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { DiagnosticsController } from './diagnostics.controller';
import { DiagnosticsService } from './diagnostics.service';

@Module({
  imports: [DevicesModule],
  controllers: [DiagnosticsController],
  providers: [DiagnosticsService]
})
export class DiagnosticsModule {}
