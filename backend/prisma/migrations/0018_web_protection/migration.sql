-- 0018: internet protection. Per-child switches (all off until a parent turns one on), a table of domains with a category,
-- and a small starter list. The starter list is only a start: real coverage comes from importing a published list
-- (npm run import:domains) and, if the parent opts in, from an AI that sees only a domain name, never a URL or page.

-- CreateEnum
CREATE TYPE "WebCategory" AS ENUM ('ADULT', 'GAMBLING', 'HARMFUL', 'DANGEROUS');

-- CreateEnum
CREATE TYPE "WebCategorySource" AS ENUM ('LIST', 'AI');

-- AlterEnum
ALTER TYPE "SignalKind" ADD VALUE 'WEB_BLOCKED';

-- AlterEnum
ALTER TYPE "WebsiteRuleMode" ADD VALUE 'UNBLOCK';

-- CreateTable
CREATE TABLE "web_domain_categories" (
    "domain" VARCHAR(253) NOT NULL,
    "category" "WebCategory",
    "source" "WebCategorySource" NOT NULL,
    "confidence" SMALLINT NOT NULL DEFAULT 100,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "web_domain_categories_pkey" PRIMARY KEY ("domain"),
    CONSTRAINT "web_domain_categories_confidence_check" CHECK ("confidence" BETWEEN 0 AND 100)
);

-- CreateTable
CREATE TABLE "web_protection_settings" (
    "child_id" UUID NOT NULL,
    "block_adult" BOOLEAN NOT NULL DEFAULT false,
    "block_gambling" BOOLEAN NOT NULL DEFAULT false,
    "block_harmful" BOOLEAN NOT NULL DEFAULT false,
    "block_dangerous" BOOLEAN NOT NULL DEFAULT false,
    "safe_search" BOOLEAN NOT NULL DEFAULT false,
    "ai_check" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "web_protection_settings_pkey" PRIMARY KEY ("child_id")
);

-- CreateIndex
CREATE INDEX "web_domain_categories_category_idx" ON "web_domain_categories"("category");

-- AddForeignKey
ALTER TABLE "web_protection_settings" ADD CONSTRAINT "web_protection_settings_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Starter list (well-known adult and gambling sites)
INSERT INTO "web_domain_categories" ("domain", "category", "source", "confidence") VALUES
    ('pornhub.com', 'ADULT', 'LIST', 100),
    ('xvideos.com', 'ADULT', 'LIST', 100),
    ('xnxx.com', 'ADULT', 'LIST', 100),
    ('xhamster.com', 'ADULT', 'LIST', 100),
    ('redtube.com', 'ADULT', 'LIST', 100),
    ('youporn.com', 'ADULT', 'LIST', 100),
    ('tube8.com', 'ADULT', 'LIST', 100),
    ('spankbang.com', 'ADULT', 'LIST', 100),
    ('eporner.com', 'ADULT', 'LIST', 100),
    ('brazzers.com', 'ADULT', 'LIST', 100),
    ('chaturbate.com', 'ADULT', 'LIST', 100),
    ('stripchat.com', 'ADULT', 'LIST', 100),
    ('livejasmin.com', 'ADULT', 'LIST', 100),
    ('bongacams.com', 'ADULT', 'LIST', 100),
    ('cam4.com', 'ADULT', 'LIST', 100),
    ('myfreecams.com', 'ADULT', 'LIST', 100),
    ('camsoda.com', 'ADULT', 'LIST', 100),
    ('onlyfans.com', 'ADULT', 'LIST', 100),
    ('fansly.com', 'ADULT', 'LIST', 100),
    ('rule34.xxx', 'ADULT', 'LIST', 100),
    ('e-hentai.org', 'ADULT', 'LIST', 100),
    ('nhentai.net', 'ADULT', 'LIST', 100),
    ('porn.com', 'ADULT', 'LIST', 100),
    ('pornhd.com', 'ADULT', 'LIST', 100),
    ('beeg.com', 'ADULT', 'LIST', 100),
    ('motherless.com', 'ADULT', 'LIST', 100),
    ('thumbzilla.com', 'ADULT', 'LIST', 100),
    ('tnaflix.com', 'ADULT', 'LIST', 100),
    ('drtuber.com', 'ADULT', 'LIST', 100),
    ('hclips.com', 'ADULT', 'LIST', 100),
    ('txxx.com', 'ADULT', 'LIST', 100),
    ('erome.com', 'ADULT', 'LIST', 100),
    ('naughtyamerica.com', 'ADULT', 'LIST', 100),
    ('realitykings.com', 'ADULT', 'LIST', 100),
    ('bangbros.com', 'ADULT', 'LIST', 100),
    ('mofos.com', 'ADULT', 'LIST', 100),
    ('playboy.com', 'ADULT', 'LIST', 100),
    ('bet365.com', 'GAMBLING', 'LIST', 100),
    ('1xbet.com', 'GAMBLING', 'LIST', 100),
    ('betway.com', 'GAMBLING', 'LIST', 100),
    ('williamhill.com', 'GAMBLING', 'LIST', 100),
    ('ladbrokes.com', 'GAMBLING', 'LIST', 100),
    ('paddypower.com', 'GAMBLING', 'LIST', 100),
    ('betfair.com', 'GAMBLING', 'LIST', 100),
    ('unibet.com', 'GAMBLING', 'LIST', 100),
    ('888casino.com', 'GAMBLING', 'LIST', 100),
    ('888poker.com', 'GAMBLING', 'LIST', 100),
    ('pokerstars.com', 'GAMBLING', 'LIST', 100),
    ('partypoker.com', 'GAMBLING', 'LIST', 100),
    ('draftkings.com', 'GAMBLING', 'LIST', 100),
    ('fanduel.com', 'GAMBLING', 'LIST', 100),
    ('betmgm.com', 'GAMBLING', 'LIST', 100),
    ('stake.com', 'GAMBLING', 'LIST', 100),
    ('bovada.lv', 'GAMBLING', 'LIST', 100),
    ('betonline.ag', 'GAMBLING', 'LIST', 100),
    ('mybookie.ag', 'GAMBLING', 'LIST', 100),
    ('22bet.com', 'GAMBLING', 'LIST', 100),
    ('melbet.com', 'GAMBLING', 'LIST', 100),
    ('mostbet.com', 'GAMBLING', 'LIST', 100),
    ('parimatch.com', 'GAMBLING', 'LIST', 100),
    ('betsson.com', 'GAMBLING', 'LIST', 100),
    ('bwin.com', 'GAMBLING', 'LIST', 100),
    ('leovegas.com', 'GAMBLING', 'LIST', 100),
    ('casumo.com', 'GAMBLING', 'LIST', 100),
    ('sportingbet.com', 'GAMBLING', 'LIST', 100),
    ('dafabet.com', 'GAMBLING', 'LIST', 100),
    ('10bet.com', 'GAMBLING', 'LIST', 100),
    ('betfred.com', 'GAMBLING', 'LIST', 100),
    ('skybet.com', 'GAMBLING', 'LIST', 100),
    ('pinnacle.com', 'GAMBLING', 'LIST', 100),
    ('ggpoker.com', 'GAMBLING', 'LIST', 100)
ON CONFLICT ("domain") DO NOTHING;
