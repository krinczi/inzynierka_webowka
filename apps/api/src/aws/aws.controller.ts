import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AwsIotService } from './aws-iot.service';

@ApiTags('aws')
@ApiBearerAuth()
@Controller('aws')
@UseGuards(JwtAuthGuard)
export class AwsController {
  constructor(private readonly awsIotService: AwsIotService) {}

  @Get('status')
  status() {
    return this.awsIotService.isConfigured();
  }

  @Post('reconnect')
  reconnect() {
    return this.awsIotService.reconnectMqtt();
  }
}
