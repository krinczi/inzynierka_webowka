import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CreateFirmwareDto } from './dto/create-firmware.dto';
import { FirmwareService } from './firmware.service';

@ApiTags('firmware')
@ApiBearerAuth()
@Controller('firmware')
@UseGuards(JwtAuthGuard)
export class FirmwareController {
  constructor(private readonly firmwareService: FirmwareService) {}

  @Get()
  list() {
    return this.firmwareService.list();
  }

  @Post()
  create(@Body() dto: CreateFirmwareDto) {
    return this.firmwareService.create(dto);
  }
}
