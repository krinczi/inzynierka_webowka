import { Body, Controller, Get, HttpCode, HttpStatus, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { ConfigurationService } from './configuration.service';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';

@ApiTags('configuration')
@ApiBearerAuth()
@Controller('configuration')
@UseGuards(JwtAuthGuard)
export class ConfigurationController {
  constructor(private readonly configurationService: ConfigurationService) {}

  @Get('devices/:deviceId')
  get(@Param('deviceId') deviceId: string, @CurrentUser() user: SessionUser) {
    return this.configurationService.get(deviceId, user);
  }

  @Get('devices/:deviceId/history')
  history(@Param('deviceId') deviceId: string, @CurrentUser() user: SessionUser) {
    return this.configurationService.history(deviceId, user);
  }

  @Put('devices/:deviceId')
  @HttpCode(HttpStatus.ACCEPTED)
  update(
    @Param('deviceId') deviceId: string,
    @Body() dto: UpdateConfigurationDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.configurationService.update(deviceId, dto, user);
  }
}
