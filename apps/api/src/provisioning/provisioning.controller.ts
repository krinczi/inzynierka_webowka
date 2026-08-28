import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { ActivateDeviceDto } from './dto/activate-device.dto';
import { CreateProvisioningTokenDto } from './dto/create-provisioning-token.dto';
import { ProvisioningService } from './provisioning.service';

@ApiTags('provisioning')
@Controller('provisioning')
export class ProvisioningController {
  constructor(private readonly provisioningService: ProvisioningService) {}

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() user: SessionUser) {
    return this.provisioningService.list(user);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('tokens')
  createToken(@Body() dto: CreateProvisioningTokenDto, @CurrentUser() user: SessionUser) {
    return this.provisioningService.createToken(dto, user);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('activate')
  activate(@Body() dto: ActivateDeviceDto, @CurrentUser() user: SessionUser) {
    return this.provisioningService.activate(dto, user);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('tokens/:id/revoke')
  revokeToken(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.provisioningService.revokeToken(id, user);
  }
}
