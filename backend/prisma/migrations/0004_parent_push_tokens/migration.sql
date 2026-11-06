-- 0004: FCM registration tokens for guardians' phones (parent-side push notifications).

CREATE TABLE "parent_push_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token" VARCHAR(512) NOT NULL,
    "platform" VARCHAR(10) NOT NULL DEFAULT 'android',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parent_push_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "parent_push_tokens_token_key" ON "parent_push_tokens"("token");
CREATE INDEX "parent_push_tokens_user_id_idx" ON "parent_push_tokens"("user_id");

ALTER TABLE "parent_push_tokens" ADD CONSTRAINT "parent_push_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
