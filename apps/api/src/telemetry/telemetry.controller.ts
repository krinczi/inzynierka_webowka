import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { TelemetryFilterDto } from './dto/telemetry-filter.dto';
import { UpdateFrequencyDto } from './dto/update-frequency.dto';
import { TelemetryService } from './telemetry.service';

@ApiTags('telemetry')
@ApiBearerAuth()
@Controller('telemetry')
@UseGuards(JwtAuthGuard)
export class TelemetryController {
  constructor(private readonly telemetryService: TelemetryService) {}

  @Get('latest')
  latest(@CurrentUser() user: SessionUser, @Query('deviceId') deviceId?: string) {
    return this.telemetryService.latest(user, deviceId);
  }

  @Get()
  history(@CurrentUser() user: SessionUser, @Query() filter: TelemetryFilterDto) {
    return this.telemetryService.history(user, filter);
  }

  @Patch('devices/:deviceId/frequency')
  updateFrequency(
    @Param('deviceId') deviceId: string,
    @Body() dto: UpdateFrequencyDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.telemetryService.updateFrequency(deviceId, dto, user);
  }
}
