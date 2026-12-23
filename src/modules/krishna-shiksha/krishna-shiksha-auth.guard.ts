import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { KrishnaShikshaService } from './krishna-shiksha.service';

export const KS_SESSION_COOKIE = '__ks_admin_session';

@Injectable()
export class KrishnaShikshaAuthGuard implements CanActivate {
  constructor(private readonly ksService: KrishnaShikshaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { ksAdmin?: any }>();

    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
    const cookieToken = req.cookies?.[KS_SESSION_COOKIE];

    const token = bearerToken || cookieToken;
    if (!token) {
      throw new UnauthorizedException('Please sign in to Krishna Shiksha Admin.');
    }

    const admin = await this.ksService.verifyAccessToken(token);
    if (!admin) {
      throw new UnauthorizedException('Session expired or email access revoked.');
    }

    req.ksAdmin = admin;
    return true;
  }
}
