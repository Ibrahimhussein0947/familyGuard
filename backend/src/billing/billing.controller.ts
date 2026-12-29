import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { PageQueryDto, ReasonDto } from '../admin/admin.dto';
import { AdminAuthGuard } from '../admin/admin.guard';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { PaymentDto, PaymentMethodDto, PlanEditDto, RewardPaidDto } from './billing.dto';
import { ManualPaymentService } from './manual-payment.service';
import { BillingService } from './billing.service';

/** Money is ADMIN only: SUPPORT cannot see or change it. */
@Controller('admin')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN')
export class BillingController {
  constructor(private readonly svc: BillingService, private readonly manual: ManualPaymentService) {}

  @Get('payment-methods') methods() { return this.manual.methods(); }

  @Post('payment-methods') @HttpCode(200)
  saveMethod(@CurrentUser() u: AuthUser, @Body() dto: PaymentMethodDto, @ClientIp() ip: string | null) { return this.manual.saveMethod(u, dto, ip); }

  @Get('payment-claims') claims() { return this.manual.claims(); }

  @Get('payment-claims/:id/receipt')
  async receipt(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    const r = await this.manual.receipt(u, id, ip);
    return new StreamableFile(r.file, { type: r.mime });
  }

  @Post('payment-claims/:id/approve') @HttpCode(200)
  approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) { return this.manual.approve(u, id, ip); }

  @Post('payment-claims/:id/reject') @HttpCode(200)
  reject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @ClientIp() ip: string | null) { return this.manual.reject(u, id, dto.reason, ip); }

  @Get('invites') invites() { return this.svc.invites(); }

  @Get('invite-rewards') rewards() { return this.svc.inviteRewards(); }

  @Post('invite-rewards/:id/paid') @HttpCode(200)
  rewardPaid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RewardPaidDto, @ClientIp() ip: string | null) {
    return this.svc.markRewardPaid(u, id, dto.reference, ip);
  }

  @Get('plans') plans() { return this.svc.plans(); }

  @Post('plans') @HttpCode(200)
  savePlan(@CurrentUser() u: AuthUser, @Body() dto: PlanEditDto, @ClientIp() ip: string | null) { return this.svc.savePlan(u, dto, ip); }

  @Get('payments') payments(@Query() q: PageQueryDto) { return this.svc.payments(q.page); }

  @Post('families/:id/payments') @HttpCode(200)
  record(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PaymentDto, @ClientIp() ip: string | null) {
    return this.svc.recordPayment(u, id, dto, ip);
  }

  @Post('payments/:id/void') @HttpCode(200)
  void(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @ClientIp() ip: string | null) {
    return this.svc.voidPayment(u, id, dto.reason, ip);
  }
}
