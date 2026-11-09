import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { DevicesService } from './devices.service';
import { AssignDeviceDto } from './dto/assign-device.dto';
import { CreateDeviceDto } from './dto/create-device.dto';
import { DecommissionDeviceDto } from './dto/decommission-device.dto';
import { RetirePreviousCertificateDto } from './dto/retire-previous-certificate.dto';
import { RecommissionDeviceDto } from './dto/recommission-device.dto';
import { CreateRecommissionChallengeDto } from './dto/create-recommission-challenge.dto';
import { SendDeviceCommandDto } from './dto/send-device-command.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';

@ApiTags('devices')
@ApiBearerAuth()
@Controller('devices')
@UseGuards(JwtAuthGuard)
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  @Get()
  list(@CurrentUser() user: SessionUser) {
    return this.devicesService.list(user);
  }

  @Post()
  create(@Body() dto: CreateDeviceDto, @CurrentUser() user: SessionUser) {
    return this.devicesService.create(dto, user);
  }

  @Get(':id')
  details(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.devicesService.details(id, user);
  }

  @Get(':id/telemetry')
  telemetry(
    @Param('id') id: string,
    @CurrentUser() user: SessionUser,
    @Query('limit') limit?: string
  ) {
    return this.devicesService.telemetry(id, user, limit ? Number(limit) : undefined);
  }

  @Get(':id/events')
  events(
    @Param('id') id: string,
    @CurrentUser() user: SessionUser,
    @Query('limit') limit?: string
  ) {
    return this.devicesService.events(id, user, limit ? Number(limit) : undefined);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDeviceDto, @CurrentUser() user: SessionUser) {
    return this.devicesService.update(id, dto, user);
  }

  @Post(':id/assignments')
  assign(@Param('id') id: string, @Body() dto: AssignDeviceDto, @CurrentUser() user: SessionUser) {
    return this.devicesService.assign(id, dto, user);
  }

  @Delete(':id/assignments/:userId')
  revokeAssignment(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @CurrentUser() user: SessionUser
  ) {
    return this.devicesService.revokeAssignment(id, userId, user);
  }

  @Post(':id/commands')
  sendCommand(
    @Param('id') id: string,
    @Body() dto: SendDeviceCommandDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.devicesService.sendCommand(id, dto, user);
  }

  @Post(':id/credentials/retire-previous')
  retirePreviousCertificate(
    @Param('id') id: string,
    @Body() dto: RetirePreviousCertificateDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.devicesService.retirePreviousCertificate(id, dto, user);
  }

  @Post(':id/decommission')
  decommission(
    @Param('id') id: string,
    @Body() dto: DecommissionDeviceDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.devicesService.decommission(id, dto, user);
  }

  @Post(':id/recommission')
  recommission(
    @Param('id') id: string,
    @Body() dto: RecommissionDeviceDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.devicesService.recommission(id, dto, user);
  }

  @Post(':id/recommission/challenge')
  createRecommissionChallenge(
    @Param('id') id: string,
    @Body() dto: CreateRecommissionChallengeDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.devicesService.createRecommissionChallenge(id, dto, user);
  }
}
