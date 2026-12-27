import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

/**
 * Learn membership: a parent pays for it, every child in the family can then use Learn. It is separate from the family plan.
 * It is off until staff create an active, priced ETB plan with this code. Children never pay, invite or earn anything.
 */
export const LEARN_PLAN = 'LEARN';
export const REWARD_DAYS = 30;
/** A limit, so invites cannot be farmed without end. */
export const MAX_REWARDS = 12;

const DAY = 86_400_000;

export const learnPlan = (db: PrismaService | Prisma.TransactionClient) =>
  db.subscriptionPlan.findFirst({ where: { code: LEARN_PLAN, active: true, priceCents: { gt: 0 }, currency: 'ETB' } });

const later = (a: Date | null, b: Date) => (a && a > b ? a : b);

/**
 * Adds paid months, and on a family's first payment gives the family that invited it its free days.
 * Returns the new end date and the inviter's owner when one was rewarded.
 */
export async function extendLearn(tx: Prisma.TransactionClient, familyId: string, months: number) {
  const family = await tx.familyAccount.findUniqueOrThrow({ where: { id: familyId } });
  const end = new Date(later(family.learnUntil, new Date()));
  end.setUTCMonth(end.getUTCMonth() + months);
  await tx.familyAccount.update({ where: { id: familyId }, data: { learnUntil: end } });

  if (!family.invitedByFamilyId) return { until: end, rewardedOwnerId: null };
  // only the first payment counts: the mark is set once
  const first = await tx.familyAccount.updateMany({ where: { id: familyId, inviteRewardedAt: null }, data: { inviteRewardedAt: new Date() } });
  const inviter = first.count ? await tx.familyAccount.findUnique({ where: { id: family.invitedByFamilyId } }) : null;
  if (!inviter) return { until: end, rewardedOwnerId: null };
  const rewarded = await tx.familyAccount.count({ where: { invitedByFamilyId: inviter.id, inviteRewardedAt: { not: null } } });
  if (rewarded > MAX_REWARDS) return { until: end, rewardedOwnerId: null };
  await tx.familyAccount.update({ where: { id: inviter.id }, data: { learnUntil: new Date(later(inviter.learnUntil, new Date()).getTime() + REWARD_DAYS * DAY) } });
  return { until: end, rewardedOwnerId: inviter.ownerId };
}
