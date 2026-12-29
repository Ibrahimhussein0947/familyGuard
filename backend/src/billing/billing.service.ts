import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { PaymentDto, PlanEditDto } from './billing.dto';
import { extendLearn, LEARN_PLAN } from './learn-membership';

const PAGE_SIZE = 25;
const LIVE = ['ACTIVE', 'TRIALING', 'PAST_DUE'] as const;
/** What every plan includes: safety is never sold. */
const BASIC_SAFETY = ['usage_monitoring', 'daily_limit', 'bedtime', 'block_app'];

const addMonths = (from: Date, months: number) => {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
};

/** Paying again for the same plan adds to the time already paid. */
export async function extendPlan(tx: Prisma.TransactionClient, familyId: string, planId: string, months: number) {
  const current = await tx.subscription.findFirst({ where: { familyId, planId, status: { in: [...LIVE] } } });
  const now = new Date();
  const from = current?.currentPeriodEnd && current.currentPeriodEnd > now ? current.currentPeriodEnd : now;
  const until = addMonths(from, months);
  await tx.subscription.updateMany({ where: { familyId, status: { in: [...LIVE] } }, data: { status: 'CANCELED' } });
  await tx.subscription.create({ data: { familyId, planId, status: 'ACTIVE', currentPeriodEnd: until } });
  return until;
}

/** Plans and the record of money received. Nothing here charges a card or moves money. */
@Injectable()
export class BillingService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  plans() {
    return this.prisma.subscriptionPlan.findMany({
      orderBy: [{ priceCents: 'asc' }, { code: 'asc' }], select: { code: true, name: true, priceCents: true, currency: true, maxChildren: true, active: true, inviteRewardCents: true },
    });
  }

  async savePlan(actor: AuthUser, dto: PlanEditDto, ip: string | null) {
    const priceCents = Math.round(dto.price * 100);
    if (dto.code === 'FREE' && (priceCents !== 0 || !dto.active)) throw new BadRequestException('The free plan stays free and available');
    const inviteRewardCents = dto.inviteReward === undefined ? undefined : Math.round(dto.inviteReward * 100);
    const data = { name: dto.name, priceCents, currency: dto.currency, maxChildren: dto.maxChildren, active: dto.active, inviteRewardCents };
    await this.prisma.subscriptionPlan.upsert({ where: { code: dto.code }, create: { code: dto.code, features: { basicSafety: BASIC_SAFETY }, ...data }, update: data });
    await this.audit.record({ actorUserId: actor.id, action: 'ADMIN_PLAN_EDITED', entity: 'subscription_plans', entityId: dto.code, metadata: { reason: dto.reason, plan: dto.code, ...data }, ip });
    return { ok: true };
  }

  async recordPayment(actor: AuthUser, familyId: string, dto: PaymentDto, ip: string | null) {
    const [family, plan] = await Promise.all([
      this.prisma.familyAccount.findUnique({ where: { id: familyId }, select: { id: true } }),
      this.prisma.subscriptionPlan.findFirst({ where: { code: dto.planCode, active: true } }),
    ]);
    if (!family) throw new NotFoundException('No such family');
    if (!plan || plan.priceCents === 0) throw new BadRequestException('Choose an active paid plan');
    const reference = dto.reference.trim();
    try {
      const paidUntil = await this.prisma.$transaction(async (tx) => {
        await tx.payment.create({
          data: { familyId, planCode: plan.code, amountCents: Math.round(dto.amount * 100), currency: plan.currency, months: dto.months, method: dto.method, reference, recordedBy: actor.id },
        });
        if (plan.code === LEARN_PLAN) return (await extendLearn(tx, familyId, dto.months)).until;
        return extendPlan(tx, familyId, plan.id, dto.months);
      });
      await this.audit.record({ actorUserId: actor.id, familyId, action: 'ADMIN_PAYMENT_RECORDED', entity: 'payments', metadata: { plan: plan.code, reason: reference }, ip });
      return { ok: true, paidUntil };
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('This receipt number was already entered');
      throw e;
    }
  }

  /** Who invited whom, what each invited family has paid for Learn, and what the inviting parent earned from it. */
  async invites() {
    const invited = await this.prisma.familyAccount.findMany({
      where: { invitedByFamilyId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 500,
      select: {
        id: true, name: true, createdAt: true, invitedByFamilyId: true, learnUntil: true, inviteRewardedAt: true, owner: { select: { email: true } },
        payments: { where: { planCode: LEARN_PLAN, voidedAt: null }, orderBy: { createdAt: 'asc' }, select: { amountCents: true, createdAt: true } },
      },
    });
    const inviterIds = [...new Set(invited.map((f) => f.invitedByFamilyId!))];
    const [inviters, rewards] = await Promise.all([
      this.prisma.familyAccount.findMany({
        where: { id: { in: inviterIds } },
        select: { id: true, name: true, inviteCode: true, payoutKind: true, payoutName: true, payoutAccount: true, owner: { select: { email: true } } },
      }),
      this.prisma.inviteReward.findMany({ where: { familyId: { in: inviterIds } } }),
    ]);
    const total = (list: { amountCents: number }[]) => list.reduce((a, x) => a + x.amountCents, 0);
    const rows = inviters.map((f) => {
      const families = invited.filter((i) => i.invitedByFamilyId === f.id).map((i) => {
        const reward = rewards.find((r) => r.invitedFamilyId === i.id);
        return {
          name: i.name, email: i.owner.email, joinedAt: i.createdAt, firstPaidAt: i.payments[0]?.createdAt ?? null,
          payments: i.payments.length, paidCents: total(i.payments), memberUntil: i.learnUntil,
          reward: reward ? { id: reward.id, amountCents: reward.amountCents, status: reward.status, reference: reward.reference, paidAt: reward.paidAt } : null,
          // a first payment with no money owed was rewarded in free days, or passed the limit
          rewardedWithoutMoney: !reward && !!i.inviteRewardedAt,
        };
      });
      const mine = rewards.filter((r) => r.familyId === f.id);
      return {
        name: f.name, email: f.owner.email, code: f.inviteCode, payoutKind: f.payoutKind, payoutName: f.payoutName, payoutAccount: f.payoutAccount,
        invited: families.length, paying: families.filter((x) => x.payments > 0).length, broughtCents: total(families.map((x) => ({ amountCents: x.paidCents }))),
        owedCents: total(mine.filter((r) => r.status === 'OWED')), paidOutCents: total(mine.filter((r) => r.status === 'PAID')), families,
      };
    }).sort((a, b) => b.broughtCents - a.broughtCents || b.invited - a.invited);
    const sum = (key: 'invited' | 'paying' | 'broughtCents' | 'owedCents' | 'paidOutCents') => rows.reduce((a, r) => a + r[key], 0);
    return { totals: { inviters: rows.length, invited: sum('invited'), paying: sum('paying'), broughtCents: sum('broughtCents'), owedCents: sum('owedCents'), paidOutCents: sum('paidOutCents') }, inviters: rows };
  }

  async inviteRewards() {
    const rows = await this.prisma.inviteReward.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], take: 200,
      include: { family: { select: { payoutKind: true, payoutName: true, payoutAccount: true, owner: { select: { email: true } } } } },
    });
    return rows.map((r) => ({ id: r.id, createdAt: r.createdAt, amountCents: r.amountCents, status: r.status, reference: r.reference, paidAt: r.paidAt,
      ownerEmail: r.family.owner.email, payoutKind: r.family.payoutKind, payoutName: r.family.payoutName, payoutAccount: r.family.payoutAccount }));
  }

  /** Staff have already sent the money outside this system; this only records that. */
  async markRewardPaid(actor: AuthUser, id: string, reference: string, ip: string | null) {
    const done = await this.prisma.inviteReward.updateMany({ where: { id, status: 'OWED' }, data: { status: 'PAID', reference: reference.trim(), paidBy: actor.id, paidAt: new Date() } });
    if (!done.count) throw new NotFoundException('No such reward, or it is already paid');
    await this.audit.record({ actorUserId: actor.id, action: 'ADMIN_INVITE_REWARD_PAID', entity: 'invite_rewards', entityId: id, metadata: { reason: reference }, ip });
    return { ok: true };
  }

  async payments(page = 1) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const sum = (createdAt?: { gte: Date }) => this.prisma.payment.groupBy({ by: ['currency'], where: { voidedAt: null, createdAt }, _sum: { amountCents: true } });
    const [total, rows, month, all] = await Promise.all([
      this.prisma.payment.count(),
      this.prisma.payment.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        include: { family: { select: { name: true, owner: { select: { email: true } } } } },
      }),
      sum({ gte: monthStart }), sum(),
    ]);
    const plain = (g: { currency: string; _sum: { amountCents: number | null } }[]) => g.map((x) => ({ currency: x.currency, cents: x._sum.amountCents ?? 0 }));
    return {
      total, page, pageSize: PAGE_SIZE, thisMonth: plain(month), allTime: plain(all),
      items: rows.map(({ family, recordedBy: _r, familyId: _f, ...p }) => ({ ...p, familyName: family?.name ?? 'Deleted family', ownerEmail: family?.owner.email ?? null })),
    };
  }

  /** For a mistake. The family's plan is left as it is; staff change it on the Families page. */
  async voidPayment(actor: AuthUser, id: string, reason: string, ip: string | null) {
    const done = await this.prisma.payment.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date() } });
    if (!done.count) throw new NotFoundException('No such payment, or it is already cancelled');
    // money not yet sent is no longer owed once the invited family has no payment left; a corrected entry earns it again
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id } });
    if (payment.planCode === LEARN_PLAN && payment.familyId
      && !(await this.prisma.payment.findFirst({ where: { familyId: payment.familyId, planCode: LEARN_PLAN, voidedAt: null }, select: { id: true } }))) {
      const cancelled = await this.prisma.inviteReward.deleteMany({ where: { invitedFamilyId: payment.familyId, status: 'OWED' } });
      if (cancelled.count) await this.prisma.familyAccount.update({ where: { id: payment.familyId }, data: { inviteRewardedAt: null } });
    }
    await this.audit.record({ actorUserId: actor.id, action: 'ADMIN_PAYMENT_VOIDED', entity: 'payments', entityId: id, metadata: { reason }, ip });
    return { ok: true };
  }
}
