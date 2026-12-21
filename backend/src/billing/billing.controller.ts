import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { PageQueryDto, ReasonDto } from '../admin/admin.dto';
import { AdminAuthGuard } from '../admin/admin.guard';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard } from '../common/guards';
import { PaymentDto, PlanEditDto } from './billing.dto';
import { BillingService } from './billing.service';

/** Money is ADMIN only: SUPPORT cannot see or change it. */
@Controller('admin')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles('ADMIN')
export class BillingController {
  constructor(private readonly svc: BillingService) {}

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
