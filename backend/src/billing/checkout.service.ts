import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { extendPlan } from './billing.service';
import { TelebirrClient } from './telebirr.client';

/** A parent buying a plan. Money goes from the parent to the merchant account inside Telebirr; this only learns the result. */
@Injectable()
export class CheckoutService {
  private readonly log = new Logger('Checkout');

  constructor(
    private readonly prisma: PrismaService, private readonly telebirr: TelebirrClient,
    private readonly audit: AuditService, private readonly notifications: NotificationsService,
  ) {}

  private async ownedFamily(userId: string) {
    const family = await this.prisma.familyAccount.findFirst({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } });
    if (!family) throw new ForbiddenException('Only the family owner can pay');
    return family;
  }

  async offer(userId: string) {
    const family = await this.ownedFamily(userId);
    const [plans, current] = await Promise.all([
      this.prisma.subscriptionPlan.findMany({
        where: { active: true, priceCents: { gt: 0 }, currency: 'ETB' }, orderBy: { priceCents: 'asc' },
        select: { code: true, name: true, priceCents: true, maxChildren: true },
      }),
      this.prisma.subscription.findFirst({
        where: { familyId: family.id, status: 'ACTIVE', OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: new Date() } }] },
        orderBy: { startedAt: 'desc' }, include: { plan: { select: { name: true } } },
      }),
    ]);
    return { available: this.telebirr.configured(), plans, current: current && { name: current.plan.name, until: current.currentPeriodEnd } };
  }

  async start(userId: string, planCode: string, months: number) {
    const family = await this.ownedFamily(userId);
    const plan = await this.prisma.subscriptionPlan.findFirst({ where: { code: planCode, active: true, priceCents: { gt: 0 }, currency: 'ETB' } });
    if (!plan) throw new BadRequestException('This plan cannot be paid with Telebirr');
    const amountCents = plan.priceCents * months;
    const order = await this.prisma.paymentOrder.create({
      data: { familyId: family.id, merchOrderId: `FG${randomBytes(14).toString('hex')}`, planCode: plan.code, months, amountCents },
    });
    const url = await this.telebirr.checkoutUrl(order.merchOrderId, `FamilyGuard ${plan.code} ${months} month`, (amountCents / 100).toFixed(2));
    return { orderId: order.id, url };
  }

  async check(userId: string, orderId: string) {
    const family = await this.ownedFamily(userId);
    const order = await this.prisma.paymentOrder.findFirst({ where: { id: orderId, familyId: family.id } });
    if (!order) throw new NotFoundException('No such order');
    return { paid: await this.settle(order.merchOrderId) };
  }

  /** Safe to call any number of times, by anyone: the answer comes from Telebirr and an order is applied once. */
  async settle(merchOrderId: string): Promise<boolean> {
    const order = await this.prisma.paymentOrder.findUnique({ where: { merchOrderId }, include: { family: { select: { ownerId: true } } } });
    if (!order) return false;
    if (order.paidAt) return true;
    const result = await this.telebirr.status(merchOrderId);
    if (!result.paid) return false;
    if (Math.round(result.amount * 100) !== order.amountCents) {
      this.log.error(`order ${merchOrderId}: paid amount does not match, plan not changed`);
      return false;
    }
    const plan = await this.prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: order.planCode } });
    const applied = await this.prisma.$transaction(async (tx) => {
      const first = await tx.paymentOrder.updateMany({ where: { id: order.id, paidAt: null }, data: { paidAt: new Date() } });
      if (!first.count) return false;
      await tx.payment.create({
        data: {
          familyId: order.familyId, planCode: plan.code, amountCents: order.amountCents, currency: 'ETB', months: order.months,
          method: 'TELEBIRR', reference: result.reference,
        },
      });
      await extendPlan(tx, order.familyId, plan.id, order.months);
      return true;
    });
    if (applied) {
      await this.audit.record({ familyId: order.familyId, action: 'PAYMENT_RECEIVED', entity: 'payments', metadata: { plan: plan.code } });
      await this.notifications.create(order.family.ownerId, 'SYSTEM', 'Payment received', `Your ${plan.name} plan is on.`, { kind: 'PAYMENT' });
    }
    return true;
  }

  /** In case the parent closed the app and Telebirr's callback never arrived. */
  @Cron('*/5 * * * *')
  async settleWaiting() {
    if (!this.telebirr.configured()) return;
    const waiting = await this.prisma.paymentOrder.findMany({
      where: { paidAt: null, createdAt: { gt: new Date(Date.now() - 24 * 3600_000) } }, orderBy: { createdAt: 'desc' }, take: 50,
    });
    for (const o of waiting) await this.settle(o.merchOrderId).catch((e) => this.log.warn(`order ${o.merchOrderId}: ${e.message}`));
  }
}
