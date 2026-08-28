import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { AwsModule } from './aws/aws.module';
import { CommonModule } from './common/common.module';
import { ConfigurationModule } from './configuration/configuration.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { DevicesModule } from './devices/devices.module';
import { DiagnosticsModule } from './diagnostics/diagnostics.module';
import { EventsModule } from './events/events.module';
import { ExportsModule } from './exports/exports.module';
import { FirmwareModule } from './firmware/firmware.module';
import { IotIngestModule } from './iot-ingest/iot-ingest.module';
import { JobsModule } from './jobs/jobs.module';
import { MessagingModule } from './messaging/messaging.module';
import { OperationsModule } from './operations/operations.module';
import { ProvisioningModule } from './provisioning/provisioning.module';
import { TelemetryModule } from './telemetry/telemetry.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    CommonModule,
    AuthModule,
    UsersModule,
    DashboardModule,
    DevicesModule,
    TelemetryModule,
    EventsModule,
    ExportsModule,
    DiagnosticsModule,
    ConfigurationModule,
    ProvisioningModule,
    JobsModule,
    FirmwareModule,
    AwsModule,
    IotIngestModule,
    MessagingModule,
    OperationsModule
  ]
})
export class AppModule {}
