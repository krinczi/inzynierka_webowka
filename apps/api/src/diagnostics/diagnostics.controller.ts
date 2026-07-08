import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { DiagnosticsService } from './diagnostics.service';
import { DebugModeDto } from './dto/debug-mode.dto';
import { DiagnosticLogFilterDto } from './dto/diagnostic-log-filter.dto';

@ApiTags('diagnostics')
@ApiBearerAuth()
@Controller('diagnostics')
@UseGuards(JwtAuthGuard)
export class DiagnosticsController {
  constructor(private readonly diagnosticsService: DiagnosticsService) {}

  @Get('logs')
  logs(@CurrentUser() user: SessionUser, @Query() filter: DiagnosticLogFilterDto) {
    return this.diagnosticsService.logs(user, filter);
  }

  @Get('devices/:deviceId/debug')
  debugStatus(@Param('deviceId') deviceId: string, @CurrentUser() user: SessionUser) {
    return this.diagnosticsService.debugStatus(deviceId, user);
  }

  @Patch('devices/:deviceId/debug')
  setDebugMode(
    @Param('deviceId') deviceId: string,
    @Body() dto: DebugModeDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.diagnosticsService.setDebugMode(deviceId, dto, user);
  }
}
