import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CookieOptions, Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SessionUser } from '../common/types';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { AuthRateLimitService } from './auth-rate-limit.service';

const REFRESH_COOKIE = 'iot_refresh_token';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly rateLimiter: AuthRateLimitService
  ) {}

  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    this.rateLimiter.consume('register', this.clientIdentity(request));
    const session = await this.authService.register(dto);
    this.setRefreshCookie(response, session.refreshToken);
    return this.publicSession(session);
  }

  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const clientIdentity = this.clientIdentity(request);
    this.rateLimiter.consume('loginIp', clientIdentity);
    this.rateLimiter.consume('loginAccount', dto.email.trim().toLowerCase());
    const session = await this.authService.login(dto);
    this.setRefreshCookie(response, session.refreshToken);
    return this.publicSession(session);
  }

  @Post('refresh')
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.rateLimiter.consume('refresh', this.clientIdentity(request));
    const session = await this.authService.refresh(request.cookies?.[REFRESH_COOKIE]);
    this.setRefreshCookie(response, session.refreshToken);
    return this.publicSession(session);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(@CurrentUser() user: SessionUser, @Res({ passthrough: true }) response: Response) {
    await this.authService.logout(user.sub, user.sid);
    response.clearCookie(REFRESH_COOKIE, this.cookieOptions());
    return { ok: true };
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(@CurrentUser() user: SessionUser) {
    return this.authService.getMe(user.sub);
  }

  private publicSession(session: Awaited<ReturnType<AuthService['login']>>) {
    return {
      accessToken: session.accessToken,
      user: session.user
    };
  }

  private setRefreshCookie(response: Response, refreshToken: string) {
    response.cookie(REFRESH_COOKIE, refreshToken, this.cookieOptions());
  }

  private cookieOptions(): CookieOptions {
    const secure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
    return {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: 7 * 24 * 60 * 60 * 1000
    };
  }

  private clientIdentity(request: Request) {
    return request.ip || request.socket.remoteAddress || 'unknown';
  }
}
