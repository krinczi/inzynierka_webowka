import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SessionUser, SystemRole } from '../common/types';
import { CreateUserInvitationDto } from './dto/create-user-invitation.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles(SystemRole.SystemAdmin)
  list() {
    return this.usersService.list();
  }

  @Post('invitations')
  @Roles(SystemRole.SystemAdmin)
  createInvitation(@Body() dto: CreateUserInvitationDto, @CurrentUser() user: SessionUser) {
    return this.usersService.createInvitation(dto, user);
  }
}
