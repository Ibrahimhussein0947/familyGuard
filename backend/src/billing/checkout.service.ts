import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomBytes, randomInt } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { extendPlan } from './billing.service';
import { extendLearn, LEARN_PLAN, learnPlan, MAX_REWARDS, REWARD_DAYS, rewardMessage, inviteMessage } from './learn-membership';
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
        where: { active: true, code: { not: LEARN_PLAN }, priceCents: { gt: 0 }, currency: 'ETB' }, orderBy: { priceCents: 'asc' },
        select: { code: true, name: true, priceCents: true, maxChildren: true },
      }),
      this.prisma.subscription.findFirst({
        where: { familyId: family.id, status: 'ACTIVE', OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: new Date() } }] },
        orderBy: { startedAt: 'desc' }, include: { plan: { select: { name: true } } },
      }),
    ]);
    return { available: this.telebirr.configured(), plans, current: current && { name: current.plan.name, until: current.currentPeriodEnd } };
  }

  /** What the owner sees about Learn membership and their invites. */
  async learn(userId: string) {
    const family = await this.ownedFamily(userId);
    const [plan, rewards, money, requests] = await Promise.all([
      learnPlan(this.prisma),
      this.prisma.familyAccount.count({ where: { invitedByFamilyId: family.id, inviteRewardedAt: { not: null } } }),
      this.prisma.inviteReward.groupBy({ by: ['status'], where: { familyId: family.id }, _sum: { amountCents: true } }),
      this.prisma.membershipRequest.findMany({ where: { status: 'PENDING', child: { familyId: family.id } }, orderBy: { createdAt: 'asc' }, include: { child: { select: { displayName: true } } } }),
    ]);
    const sum = (status: string) => money.find((m) => m.status === status)?._sum.amountCents ?? 0;
    return {
      required: !!plan, priceCents: plan?.priceCents ?? null, available: this.telebirr.configured(),
      until: family.learnUntil && family.learnUntil > new Date() ? family.learnUntil : null,
      inviteCode: family.inviteCode ?? (await this.newInviteCode(family.id)),
      canEnterCode: !family.invitedByFamilyId && !(await this.hasPaidLearn(family.id)),
      inviteMessage: inviteMessage(family.inviteCode ?? (await this.newInviteCode(family.id))),
      rewards: Math.min(rewards, MAX_REWARDS), rewardDays: REWARD_DAYS, maxRewards: MAX_REWARDS,
      rewardCents: plan?.inviteRewardCents ?? 0, owedCents: sum('OWED'), paidCents: sum('PAID'),
      payout: family.payoutAccount ? { kind: family.payoutKind, name: family.payoutName, account: family.payoutAccount } : null,
      requests: requests.map((r) => ({ id: r.id, kind: r.kind, childName: r.child.displayName })),
    };
  }

  /** The family owner answers a child. Approving only records the answer: paying and inviting stay in the parent's hands. */
  async decide(userId: string, id: string, approve: boolean) {
    const family = await this.ownedFamily(userId);
    const done = await this.prisma.membershipRequest.updateMany({
      where: { id, status: 'PENDING', child: { familyId: family.id } }, data: { status: approve ? 'APPROVED' : 'DECLINED', decidedAt: new Date() },
    });
    if (!done.count) throw new NotFoundException('This request was already answered');
    await this.audit.record({ actorUserId: userId, familyId: family.id, action: approve ? 'MEMBERSHIP_REQUEST_APPROVED' : 'MEMBERSHIP_REQUEST_DECLINED', entity: 'membership_requests', entityId: id });
    return this.learn(userId);
  }

  async setPayout(userId: string, kind: string, name: string, account: string) {
    const family = await this.ownedFamily(userId);
    await this.prisma.familyAccount.update({ where: { id: family.id }, data: { payoutKind: kind, payoutName: name.trim(), payoutAccount: account.trim() } });
    await this.audit.record({ actorUserId: userId, familyId: family.id, action: 'PAYOUT_DETAILS_SET', entity: 'family_accounts', entityId: family.id });
    return this.learn(userId);
  }

  private async newInviteCode(familyId: string) {
    // no 0, O, 1 or I: the code is read out and typed by hand
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('');
    await this.prisma.familyAccount.updateMany({ where: { id: familyId, inviteCode: null }, data: { inviteCode: code } });
    return (await this.prisma.familyAccount.findUniqueOrThrow({ where: { id: familyId } })).inviteCode!;
  }

  private async hasPaidLearn(familyId: string) {
    return !!(await this.prisma.payment.findFirst({ where: { familyId, planCode: LEARN_PLAN, voidedAt: null }, select: { id: true } }));
  }

  /** A new family says who invited it, once, before it first pays. */
  async useInvite(userId: string, code: string) {
    const family = await this.ownedFamily(userId);
    const inviter = await this.prisma.familyAccount.findUnique({ where: { inviteCode: code.trim().toUpperCase() } });
    if (!inviter || inviter.ownerId === userId || inviter.invitedByFamilyId === family.id) throw new BadRequestException('That invite code cannot be used.');
    if (await this.hasPaidLearn(family.id)) throw new BadRequestException('A code can only be added before the first payment.');
    const done = await this.prisma.familyAccount.updateMany({ where: { id: family.id, invitedByFamilyId: null }, data: { invitedByFamilyId: inviter.id } });
    if (!done.count) throw new BadRequestException('An invite code was already added.');
    return this.learn(userId);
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
    let rewardedOwnerId: string | null = null;
    let rewardCents = 0;
    const applied = await this.prisma.$transaction(async (tx) => {
      const first = await tx.paymentOrder.updateMany({ where: { id: order.id, paidAt: null }, data: { paidAt: new Date() } });
      if (!first.count) return false;
      await tx.payment.create({
        data: {
          familyId: order.familyId, planCode: plan.code, amountCents: order.amountCents, currency: 'ETB', months: order.months,
          method: 'TELEBIRR', reference: result.reference,
        },
      });
      if (plan.code === LEARN_PLAN) ({ rewardedOwnerId, rewardCents } = await extendLearn(tx, order.familyId, order.months));
      else await extendPlan(tx, order.familyId, plan.id, order.months);
      return true;
    });
    if (applied) {
      await this.audit.record({ familyId: order.familyId, action: 'PAYMENT_RECEIVED', entity: 'payments', metadata: { plan: plan.code } });
      await this.notifications.create(order.family.ownerId, 'SYSTEM', 'Payment received', `Your ${plan.name} plan is on.`, { kind: 'PAYMENT' });
      if (rewardedOwnerId) await this.notifications.create(rewardedOwnerId, 'SYSTEM', rewardMessage(rewardCents).title, rewardMessage(rewardCents).body, { kind: 'PAYMENT' });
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
