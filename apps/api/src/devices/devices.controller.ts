import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { DevicesService } from './devices.service';
import { AssignDeviceDto } from './dto/assign-device.dto';
import { CreateDeviceDto } from './dto/create-device.dto';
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

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDeviceDto, @CurrentUser() user: SessionUser) {
    return this.devicesService.update(id, dto, user);
  }

  @Post(':id/assignments')
  assign(@Param('id') id: string, @Body() dto: AssignDeviceDto, @CurrentUser() user: SessionUser) {
    return this.devicesService.assign(id, dto, user);
  }
}
