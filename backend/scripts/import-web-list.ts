/**
 * Load a published block list into the internet protection table.
 *
 *   npm run import:domains -- ADULT   path/to/list.txt
 *   npm run import:domains -- GAMBLING https://example.org/list.txt
 *
 * Reads hosts-format, adblock-format or one-domain-per-line files. Entries from an AI check are replaced by list entries.
 * Check a list's licence before you use it; FamilyGuard ships only a small starter list of its own.
 * Needs DATABASE_URL (the same one the API uses).
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { isWebCategory, parseListLine } from '../src/web-protection/web-rules';

async function main() {
  const [category, source] = process.argv.slice(2);
  if (!isWebCategory(category) || !source) {
    console.error('Usage: npm run import:domains -- <ADULT|GAMBLING|HARMFUL|DANGEROUS> <file or https URL>');
    process.exit(2);
  }
  const text = /^https:\/\//.test(source)
    ? await fetch(source).then((r) => { if (!r.ok) throw new Error(`Download failed: ${r.status}`); return r.text(); })
    : readFileSync(source, 'utf8');
  const domains = [...new Set(text.split(/\r?\n/).map(parseListLine).filter((d): d is string => !!d))];
  console.log(`${domains.length} domains read for ${category}`);

  const prisma = new PrismaClient();
  try {
    let changed = 0;
    for (let i = 0; i < domains.length; i += 2000) {
      const batch = domains.slice(i, i + 2000);
      // Only rows that are new or differ are touched, so re-importing the same list does not make every phone download it again.
      changed += await prisma.$executeRaw`
        INSERT INTO web_domain_categories (domain, category, source, confidence, updated_at)
        SELECT d, ${category}::"WebCategory", 'LIST'::"WebCategorySource", 100, now() FROM unnest(${batch}::text[]) AS d
        ON CONFLICT (domain) DO UPDATE SET category = EXCLUDED.category, source = 'LIST', confidence = 100, updated_at = now()
        WHERE web_domain_categories.source <> 'LIST' OR web_domain_categories.category IS DISTINCT FROM EXCLUDED.category`;
    }
    console.log(`${changed} added or changed`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
