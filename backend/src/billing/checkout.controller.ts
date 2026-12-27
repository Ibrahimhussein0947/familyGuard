import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { IsInt, IsString, Length, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, UserAuthGuard } from '../common/guards';
import { ClaimDto } from './billing.dto';
import { CheckoutService } from './checkout.service';
import { MAX_RECEIPT_BYTES, ManualPaymentService } from './manual-payment.service';

export class InviteDto {
  @IsString() @Length(4, 12) code: string;
}

export class OrderDto {
  @IsString() @Length(1, 30) planCode: string;
  @IsInt() @Min(1) @Max(12) months: number;
}

@Controller('billing')
export class CheckoutController {
  constructor(private readonly svc: CheckoutService, private readonly manual: ManualPaymentService) {}

  @Get('manual') @UseGuards(UserAuthGuard)
  manualOffer(@CurrentUser() u: AuthUser) { return this.manual.offer(u.id); }

  @Post('claims') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('receipt', { limits: { fileSize: MAX_RECEIPT_BYTES, files: 1 } }))
  claim(@CurrentUser() u: AuthUser, @Body() dto: ClaimDto, @UploadedFile() file?: { buffer: Buffer }) { return this.manual.claim(u.id, dto, file?.buffer); }

  @Get() @UseGuards(UserAuthGuard)
  offer(@CurrentUser() u: AuthUser) { return this.svc.offer(u.id); }

  @Get('learn') @UseGuards(UserAuthGuard)
  learn(@CurrentUser() u: AuthUser) { return this.svc.learn(u.id); }

  // tight, so codes cannot be guessed
  @Post('learn/invite') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  invite(@CurrentUser() u: AuthUser, @Body() dto: InviteDto) { return this.svc.useInvite(u.id, dto.code); }

  @Post('orders') @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  start(@CurrentUser() u: AuthUser, @Body() dto: OrderDto) { return this.svc.start(u.id, dto.planCode, dto.months); }

  @Post('orders/:id/check') @HttpCode(200) @UseGuards(UserAuthGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  check(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.check(u.id, id); }

  /** Called by Telebirr. Nothing in the body is believed: it only says which order to look up. */
  @Post('telebirr/notify') @HttpCode(200) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async notify(@Body() body: Record<string, any>) {
    const id = body?.merch_order_id ?? body?.data?.merch_order_id;
    if (typeof id === 'string' && /^FG[a-f0-9]{28}$/.test(id)) await this.svc.settle(id);
    return { success: true };
  }
}
