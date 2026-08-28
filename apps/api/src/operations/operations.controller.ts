import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards
} from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SystemRole } from '../common/types';
import { OperationsService } from './operations.service';
import { WorkerAdminService } from './worker-admin.service';

@Controller('operations')
export class OperationsController {
  constructor(
    private readonly operations: OperationsService,
    private readonly workerAdmin: WorkerAdminService
  ) {}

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

  @Get('ingest/dead-letters')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  deadLetters(@Query('offset') offset?: string, @Query('limit') limit?: string) {
    return this.workerAdmin.listDeadLetters(offset, limit);
  }

  @Post('ingest/dead-letters/replay-all')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  replayAllDeadLetters() {
    return this.workerAdmin.replayAllDeadLetters();
  }

  @Delete('ingest/dead-letters')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  clearDeadLetters() {
    return this.workerAdmin.clearDeadLetters();
  }

  @Post('ingest/dead-letters/:id/replay')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  replayDeadLetter(@Param('id') id: string) {
    return this.workerAdmin.replayDeadLetter(id);
  }

  @Delete('ingest/dead-letters/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(SystemRole.SystemAdmin)
  deleteDeadLetter(@Param('id') id: string) {
    return this.workerAdmin.deleteDeadLetter(id);
  }
}
