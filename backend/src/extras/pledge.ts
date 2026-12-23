import { FamilyAccount, PrismaClient } from '@prisma/client';

/** The phone-free time and, for each parent, how many of the last 7 days they said they kept it. */
export async function pledgeSummary(prisma: PrismaClient, family: FamilyAccount, today: Date) {
  const since = new Date(today.getTime() - 6 * 24 * 3600_000);
  const checks = await prisma.pledgeCheck.findMany({ where: { familyId: family.id, day: { gte: since, lte: today } } });
  const members = await prisma.familyMember.findMany({ where: { familyId: family.id }, select: { userId: true, user: { select: { parentProfile: { select: { displayName: true } } } } } });
  return {
    startMinute: family.phoneFreeStart,
    endMinute: family.phoneFreeEnd,
    parents: members.map((m) => ({
      name: m.user.parentProfile?.displayName ?? 'Parent',
      kept: checks.filter((c) => c.userId === m.userId && c.kept).length,
      answered: checks.filter((c) => c.userId === m.userId).length,
    })),
  };
}
