import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthUser } from '../common/guards';
import { PrismaService } from '../common/prisma.service';

/**
 * Staff realm: JWT with typ=admin, which only the two-step admin login issues. A parent-app token never works here,
 * even for an account with the ADMIN role. Role and status are read from the database on every request.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const header: string = req.headers.authorization ?? '';
    let payload: { sub: string; typ: string; sid?: string };
    try { payload = await this.jwt.verifyAsync(header.replace(/^Bearer /, '')); } catch { throw new UnauthorizedException(); }
    if (payload.typ !== 'admin') throw new UnauthorizedException();
    const u = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true, adminSessionId: true } });
    if (!u || u.status !== 'ACTIVE' || u.role === 'PARENT' || !payload.sid || u.adminSessionId !== payload.sid) throw new UnauthorizedException();
    req.user = { id: u.id, role: u.role } satisfies AuthUser;
    return true;
  }
}
