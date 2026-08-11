import { Controller, Get, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SystemRole } from '../common/types';
import { OperationsService } from './operations.service';

@Controller('operations')
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Get('health')
  health() {
    return this.operations.health();
  }

  @Get('ready')
  async readiness() {
    const result = await this.operations.readiness();
    if (result.status !== 'ready') {
      throw new ServiceUnavailableException(result);
    }
    return result;
  }

  @Get('metrics')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  metrics() {
    return this.operations.metrics();
  }

  @Post('retention/run')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  runRetention() {
    return this.operations.runRetention();
  }
}
