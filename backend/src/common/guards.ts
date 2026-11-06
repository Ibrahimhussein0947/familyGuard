import {
  CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { PrismaService } from './prisma.service';

export interface AuthUser { id: string; role: UserRole }
export interface AuthDevice { id: string; childId: string; familyId: string }

function bearer(req: { headers: Record<string, string | undefined> }): string {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) throw new UnauthorizedException();
  return h.slice(7);
}

/** Parent / admin realm: JWT with typ=user, user must still exist and not be suspended. */
@Injectable()
export class UserAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    let payload: { sub: string; typ: string };
    try { payload = await this.jwt.verifyAsync(bearer(req)); } catch { throw new UnauthorizedException(); }
    if (payload.typ !== 'user') throw new UnauthorizedException();
    const u = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true } });
    if (!u || u.status === 'SUSPENDED') throw new UnauthorizedException();
    req.user = { id: u.id, role: u.role } satisfies AuthUser;
    return true;
  }
}

/** Device realm: JWT with typ=device AND the device must still be ACTIVE in the database (instant revocation). */
@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    let payload: { sub: string; typ: string };
    try { payload = await this.jwt.verifyAsync(bearer(req)); } catch { throw new UnauthorizedException(); }
    if (payload.typ !== 'device') throw new UnauthorizedException();
    const d = await this.prisma.device.findUnique({ where: { id: payload.sub }, include: { child: { select: { familyId: true } } } });
    if (!d || d.status !== 'ACTIVE') throw new UnauthorizedException();
    req.device = { id: d.id, childId: d.childId, familyId: d.child.familyId } satisfies AuthDevice;
    return true;
  }
}

export const Roles = (...roles: UserRole[]) => SetMetadata('roles', roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<UserRole[]>('roles', [ctx.getHandler(), ctx.getClass()]);
    if (!roles?.length) return true;
    const user = ctx.switchToHttp().getRequest().user as AuthUser | undefined;
    if (!user || !roles.includes(user.role)) throw new ForbiddenException();
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser =>
  ctx.switchToHttp().getRequest().user);
export const CurrentDevice = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthDevice =>
  ctx.switchToHttp().getRequest().device);
export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null =>
  ctx.switchToHttp().getRequest().ip ?? null);
