/**
 * Creates a staff account for the admin panel, or resets its password and two-step login.
 *   npm run admin:create -- someone@example.com ADMIN
 * Run it on the server, with the same DATABASE_URL and JWT_SECRET as the API.
 */
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { createInterface } from 'node:readline';
import { totpMasterKey } from '../src/admin/admin.service';
import { newTotpSecret, sealSecret } from '../src/admin/totp';

function askHidden(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
  });
}

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  const role = (process.argv[3] ?? 'ADMIN').toUpperCase();
  const roles = ['ADMIN', 'SUPPORT', 'EDUCATION_ADMIN', 'CONTENT_REVIEWER'] as const;
  if (!email?.includes('@') || !roles.includes(role as (typeof roles)[number])) throw new Error(`Usage: npm run admin:create -- <email> [${roles.join('|')}]`);
  const password = process.env.ADMIN_PASSWORD ?? (await askHidden('New password (12+ characters, not shown): '));
  if (password.length < 12) throw new Error('The password must be at least 12 characters');

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email }, include: { memberships: true } });
    if (existing && (existing.role === 'PARENT' || existing.memberships.length)) {
      throw new Error('That email belongs to a parent account. Use a separate email for staff.');
    }
    const secret = newTotpSecret();
    const data = {
      role: role as (typeof roles)[number], status: 'ACTIVE' as const, totpLastStep: null, adminSessionId: null,
      passwordHash: await hash(password, { algorithm: 2 /* Argon2id */ }), totpSecret: sealSecret(secret, totpMasterKey()),
    };
    await prisma.user.upsert({ where: { email }, create: { email, ...data }, update: data });
    console.log(`\n${role} account ready: ${email}`);
    console.log('Sign in with your email and password. The key below is only needed if you start the API with ADMIN_TWO_STEP=on:');
    console.log('add it to an authenticator app. It is shown only once.');
    console.log(`  Key: ${secret}`);
    console.log(`  Link: otpauth://totp/FamilyGuard:${encodeURIComponent(email)}?secret=${secret}&issuer=FamilyGuard`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
