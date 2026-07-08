import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { jwtAccessSecret } from '../../auth/jwt-secrets';
import { SessionUser } from '../types';

export interface AuthenticatedRequest extends Request {
  user?: SessionUser;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization ?? '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : null;

    if (!token) {
      throw new UnauthorizedException('Brak tokenu dostępu.');
    }

    try {
      request.user = await this.jwtService.verifyAsync<SessionUser>(token, {
        secret: jwtAccessSecret()
      });
      return true;
    } catch {
      throw new UnauthorizedException('Token dostępu jest niepoprawny albo wygasł.');
    }
  }
}
