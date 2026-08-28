import { Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { EventsFilterDto } from './dto/events-filter.dto';
import { EventsService } from './events.service';

@ApiTags('events')
@ApiBearerAuth()
@Controller('events')
@UseGuards(JwtAuthGuard)
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query() filter: EventsFilterDto) {
    return this.eventsService.list(user, filter);
  }

  @Get(':id/history')
  history(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.eventsService.history(id, user);
  }

  @Patch(':id/acknowledge')
  acknowledge(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.eventsService.acknowledge(id, user);
  }

  @Patch(':id/resolve')
  resolve(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.eventsService.resolve(id, user);
  }

  @Patch(':id/reopen')
  reopen(@Param('id') id: string, @CurrentUser() user: SessionUser) {
    return this.eventsService.reopen(id, user);
  }
}
