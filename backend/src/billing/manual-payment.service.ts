import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClaimDto, PaymentMethodDto } from './billing.dto';
import { extendPlan } from './billing.service';
import { extendLearn, LEARN_PLAN, REWARD_DAYS } from './learn-membership';

export const MAX_RECEIPT_BYTES = 5_000_000;
/** More than this waiting at once is a mistake or a nuisance. */
const MAX_WAITING = 3;

/** What the file really is, whatever it was called. */
export function receiptType(file: Buffer): string | null {
  const start = file.subarray(0, 8).toString('hex');
  if (start.startsWith('ffd8ff')) return 'image/jpeg';
  if (start === '89504e470d0a1a0a') return 'image/png';
  return file.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf' : null;
}

const listed = {
  id: true, planCode: true, months: true, amountCents: true, methodKind: true, paidTo: true, transactionNo: true,
  status: true, reason: true, createdAt: true, receiptMime: true,
} as const;

/** Parents pay by their own bank or Telebirr app and send the receipt; staff check the money arrived. This moves no money. */
@Injectable()
export class ManualPaymentService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  methods() {
    return this.prisma.paymentMethod.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'asc' }] });
  }

  async saveMethod(actor: AuthUser, dto: PaymentMethodDto, ip: string | null) {
    const { id, ...rest } = dto;
    const data = { ...rest, instructions: rest.instructions?.trim() || null };
    let saved: { id: string };
    if (id) {
      const done = await this.prisma.paymentMethod.updateMany({ where: { id }, data });
      if (!done.count) throw new NotFoundException('No such payment method');
      saved = { id };
    } else saved = await this.prisma.paymentMethod.create({ data, select: { id: true } });
    // where parents are told to send money is worth knowing who changed
    await this.audit.record({ actorUserId: actor.id, action: 'ADMIN_PAYMENT_METHOD_SAVED', entity: 'payment_methods', entityId: saved.id, metadata: { reason: `${data.name} ${data.accountNumber}${data.active ? '' : ' (off)'}` }, ip });
    return { id: saved.id };
  }

  private async ownedFamily(userId: string) {
    const family = await this.prisma.familyAccount.findFirst({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } });
    if (!family) throw new ForbiddenException('Only the family owner can pay');
    return family;
  }

  private payable() {
    return { active: true, priceCents: { gt: 0 }, currency: 'ETB' };
  }

  async offer(userId: string) {
    const family = await this.ownedFamily(userId);
    const [methods, plans, claims] = await Promise.all([
      this.prisma.paymentMethod.findMany({ where: { active: true }, orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, name: true, accountName: true, accountNumber: true, instructions: true } }),
      this.prisma.subscriptionPlan.findMany({ where: this.payable(), orderBy: { priceCents: 'asc' }, select: { code: true, name: true, priceCents: true } }),
      this.prisma.paymentClaim.findMany({ where: { familyId: family.id }, orderBy: { createdAt: 'desc' }, take: 10, select: listed }),
    ]);
    return { methods, plans, claims };
  }

  async claim(userId: string, dto: ClaimDto, receipt?: Buffer) {
    const family = await this.ownedFamily(userId);
    const mime = receipt && receiptType(receipt);
    if (!receipt || !mime) throw new BadRequestException('Attach the receipt as a photo or a PDF.');
    const [plan, method, waiting] = await Promise.all([
      this.prisma.subscriptionPlan.findFirst({ where: { code: dto.planCode, ...this.payable() } }),
      this.prisma.paymentMethod.findFirst({ where: { id: dto.methodId, active: true } }),
      this.prisma.paymentClaim.count({ where: { familyId: family.id, status: 'PENDING' } }),
    ]);
    if (!plan) throw new BadRequestException('Choose a plan that is offered.');
    if (!method) throw new BadRequestException('That payment method is no longer used. Choose another.');
    if (waiting >= MAX_WAITING) throw new ConflictException('Your earlier receipts are still being checked.');
    const transactionNo = dto.transactionNo.replace(/[\s-]/g, '').toUpperCase();
    const used = await this.prisma.payment.findFirst({ where: { method: method.kind, reference: transactionNo, voidedAt: null }, select: { id: true } });
    const taken = new ConflictException('This transaction number was already sent.');
    if (used) throw taken;
    try {
      return await this.prisma.paymentClaim.create({
        data: {
          familyId: family.id, planCode: plan.code, months: dto.months, amountCents: plan.priceCents * dto.months, methodKind: method.kind,
          paidTo: `${method.name}: ${method.accountNumber}`.slice(0, 160), transactionNo, receipt: new Uint8Array(receipt), receiptMime: mime,
        },
        select: listed,
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw taken;
      throw e;
    }
  }

  /** Waiting ones first, oldest first. */
  async claims() {
    const select = { ...listed, family: { select: { name: true, owner: { select: { email: true } } } } };
    const [waiting, done] = await Promise.all([
      this.prisma.paymentClaim.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 100, select }),
      this.prisma.paymentClaim.findMany({ where: { status: 'REJECTED' }, orderBy: { reviewedAt: 'desc' }, take: 10, select }),
    ]);
    return [...waiting, ...done].map(({ family, ...c }) => ({ ...c, familyName: family.name, ownerEmail: family.owner.email }));
  }

  async receipt(actor: AuthUser, id: string, ip: string | null) {
    const claim = await this.prisma.paymentClaim.findUnique({ where: { id }, select: { receipt: true, receiptMime: true, familyId: true } });
    if (!claim) throw new NotFoundException('No such receipt');
    await this.audit.record({ actorUserId: actor.id, familyId: claim.familyId, action: 'ADMIN_RECEIPT_VIEWED', entity: 'payment_claims', entityId: id, ip });
    return { file: Buffer.from(claim.receipt), mime: claim.receiptMime };
  }

  async approve(actor: AuthUser, id: string, ip: string | null) {
    const claim = await this.prisma.paymentClaim.findUnique({ where: { id }, omit: { receipt: true }, include: { family: { select: { ownerId: true } } } });
    if (!claim) throw new NotFoundException('No such receipt');
    const plan = await this.prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: claim.planCode } });
    let rewardedOwnerId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const first = await tx.paymentClaim.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'APPROVED', reviewedBy: actor.id, reviewedAt: new Date() } });
        if (!first.count) throw new ConflictException('This receipt was already decided.');
        await tx.payment.create({
          data: { familyId: claim.familyId, planCode: plan.code, amountCents: claim.amountCents, currency: 'ETB', months: claim.months, method: claim.methodKind, reference: claim.transactionNo, recordedBy: actor.id },
        });
        if (plan.code === LEARN_PLAN) rewardedOwnerId = (await extendLearn(tx, claim.familyId, claim.months)).rewardedOwnerId;
        else await extendPlan(tx, claim.familyId, plan.id, claim.months);
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('This transaction number was already entered as a payment.');
      throw e;
    }
    await this.audit.record({ actorUserId: actor.id, familyId: claim.familyId, action: 'ADMIN_PAYMENT_APPROVED', entity: 'payment_claims', entityId: id, metadata: { plan: plan.code, reason: claim.transactionNo }, ip });
    await this.notifications.create(claim.family.ownerId, 'SYSTEM', 'Payment received', `Your ${plan.name} plan is on.`, { kind: 'PAYMENT' });
    if (rewardedOwnerId) await this.notifications.create(rewardedOwnerId, 'SYSTEM', 'You earned free days', `A family you invited joined. ${REWARD_DAYS} days of Learn were added.`, { kind: 'PAYMENT' });
    return { ok: true };
  }

  async reject(actor: AuthUser, id: string, reason: string, ip: string | null) {
    const done = await this.prisma.paymentClaim.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'REJECTED', reason: reason.slice(0, 200), reviewedBy: actor.id, reviewedAt: new Date() } });
    if (!done.count) throw new ConflictException('This receipt was already decided.');
    const claim = await this.prisma.paymentClaim.findUniqueOrThrow({ where: { id }, select: { familyId: true, family: { select: { ownerId: true } } } });
    await this.audit.record({ actorUserId: actor.id, familyId: claim.familyId, action: 'ADMIN_PAYMENT_REJECTED', entity: 'payment_claims', entityId: id, metadata: { reason }, ip });
    await this.notifications.create(claim.family.ownerId, 'SYSTEM', 'Payment not confirmed', `${reason}`.slice(0, 200), { kind: 'PAYMENT' });
    return { ok: true };
  }
}
