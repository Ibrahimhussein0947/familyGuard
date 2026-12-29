import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

/**
 * Learn membership: a parent pays for it, every child in the family can then use Learn. It is separate from the family plan.
 * It is off until staff create an active, priced ETB plan with this code. Children never pay, invite or earn anything:
 * they can only ask, and the family owner decides.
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
 * Adds paid months, and on a family's first payment rewards the family that invited it: money owed to the parent when staff
 * have set an amount, otherwise free days. Returns the new end date, the inviter's owner when rewarded, and the amount.
 */
export async function extendLearn(tx: Prisma.TransactionClient, familyId: string, months: number) {
  const family = await tx.familyAccount.findUniqueOrThrow({ where: { id: familyId } });
  const end = new Date(later(family.learnUntil, new Date()));
  end.setUTCMonth(end.getUTCMonth() + months);
  await tx.familyAccount.update({ where: { id: familyId }, data: { learnUntil: end } });

  if (!family.invitedByFamilyId) return { until: end, rewardedOwnerId: null, rewardCents: 0 };
  // only the first payment counts: the mark is set once
  const first = await tx.familyAccount.updateMany({ where: { id: familyId, inviteRewardedAt: null }, data: { inviteRewardedAt: new Date() } });
  const inviter = first.count ? await tx.familyAccount.findUnique({ where: { id: family.invitedByFamilyId } }) : null;
  if (!inviter) return { until: end, rewardedOwnerId: null, rewardCents: 0 };
  const rewarded = await tx.familyAccount.count({ where: { invitedByFamilyId: inviter.id, inviteRewardedAt: { not: null } } });
  if (rewarded > MAX_REWARDS) return { until: end, rewardedOwnerId: null, rewardCents: 0 };
  const rewardCents = (await learnPlan(tx))?.inviteRewardCents ?? 0;
  if (rewardCents > 0) {
    await tx.inviteReward.create({ data: { familyId: inviter.id, invitedFamilyId: familyId, amountCents: rewardCents } });
  } else {
    await tx.familyAccount.update({ where: { id: inviter.id }, data: { learnUntil: new Date(later(inviter.learnUntil, new Date()).getTime() + REWARD_DAYS * DAY) } });
  }
  return { until: end, rewardedOwnerId: inviter.ownerId, rewardCents };
}

export const rewardMessage = (cents: number) => (cents > 0
  ? { title: 'You earned money', body: `A family you invited joined. ${(cents / 100).toFixed(2)} ETB is owed to you. Check your payout details under Plan and payment.` }
  : { title: 'You earned free days', body: `A family you invited joined. ${REWARD_DAYS} days of Learn were added.` });

/** What a parent sends to another parent. The link appears once INVITE_LINK names a page that is online. */
export function inviteMessage(code: string, link = process.env.INVITE_LINK) {
  return `Join us on FamilyGuard Learn. In the FamilyGuard parent app open Plan and payment and enter the invite code ${code} before your first payment.` +
    (link ? `\n${link}?invite=${code}` : '');
}
