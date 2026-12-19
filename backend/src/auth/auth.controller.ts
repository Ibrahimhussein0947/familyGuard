import { Body, Controller, Delete, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, ClientIp, CurrentUser, UserAuthGuard } from '../common/guards';
import { DeleteAccountDto, GoogleLinkDto, GoogleLoginDto, LoginDto, RefreshDto, RegisterDto, UpdateProfileDto } from './auth.dto';
import { AuthService } from './auth.service';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('auth/register') @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(@Body() dto: RegisterDto, @ClientIp() ip: string | null) {
    const { refreshTokenId: _omit, ...t } = await this.auth.register(dto, ip);
    return t;
  }

  @Post('auth/login') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @ClientIp() ip: string | null) {
    const { refreshTokenId: _omit, ...t } = await this.auth.login(dto.email, dto.password, ip);
    return t;
  }

  @Post('auth/google') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async google(@Body() dto: GoogleLoginDto, @ClientIp() ip: string | null) {
    const { refreshTokenId: _omit, ...t } = await this.auth.loginWithGoogle(dto, ip);
    return t;
  }

  @Post('auth/google/link') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  linkGoogle(@CurrentUser() u: AuthUser, @Body() dto: GoogleLinkDto, @ClientIp() ip: string | null) { return this.auth.linkGoogle(u.id, dto.idToken, ip); }

  @Delete('auth/google/link') @UseGuards(UserAuthGuard)
  unlinkGoogle(@CurrentUser() u: AuthUser, @ClientIp() ip: string | null) { return this.auth.unlinkGoogle(u.id, ip); }

  @Post('auth/refresh') @HttpCode(200) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  refresh(@Body() dto: RefreshDto, @ClientIp() ip: string | null) { return this.auth.refresh(dto.refreshToken, ip); }

  @Post('auth/logout') @HttpCode(200)
  logout(@Body() dto: RefreshDto) { return this.auth.logout(dto.refreshToken); }

  @Get('me') @UseGuards(UserAuthGuard)
  me(@CurrentUser() u: AuthUser) { return this.auth.me(u.id); }

  @Patch('me') @UseGuards(UserAuthGuard)
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateProfileDto) { return this.auth.updateProfile(u.id, dto); }

  @Post('me/delete') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  del(@CurrentUser() u: AuthUser, @Body() dto: DeleteAccountDto, @ClientIp() ip: string | null) {
    return this.auth.requestDeletion(u.id, { password: dto.password, idToken: dto.idToken }, ip);
  }

  @Post('me/cancel-deletion') @HttpCode(200) @UseGuards(UserAuthGuard)
  cancel(@CurrentUser() u: AuthUser) { return this.auth.cancelDeletion(u.id); }
}
