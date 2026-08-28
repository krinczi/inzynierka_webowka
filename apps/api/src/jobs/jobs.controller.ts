import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { CreateJobDto } from './dto/create-job.dto';
import { CreateRollbackJobDto } from './dto/create-rollback-job.dto';
import { JobsFilterDto } from './dto/jobs-filter.dto';
import { JobsService } from './jobs.service';

@ApiTags('jobs')
@ApiBearerAuth()
@Controller('jobs')
@UseGuards(JwtAuthGuard)
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query() filter: JobsFilterDto) {
    return this.jobsService.list(user, filter);
  }

  @Post()
  create(@Body() dto: CreateJobDto, @CurrentUser() user: SessionUser) {
    return this.jobsService.create(dto, user);
  }

  @Post('rollback')
  rollback(@Body() dto: CreateRollbackJobDto, @CurrentUser() user: SessionUser) {
    return this.jobsService.createRollback(dto, user);
  }

  @Get(':id')
  details(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.jobsService.details(id, user);
  }

  @Post(':id/retry')
  retry(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.jobsService.retry(id, user);
  }

  @Post(':id/refresh')
  refresh(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.jobsService.refresh(id, user);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.jobsService.cancel(id, user);
  }
}
