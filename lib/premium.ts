import { sql } from "@/lib/db";

export const PREMIUM_MONTHLY_PRICE_NAIRA = 5700;

let premiumSubscriptionSchemaReady: Promise<void> | null = null;
let businessPremiumSchemaReady: Promise<void> | null = null;

export async function ensurePremiumSubscriptionTable() {
  if (!premiumSubscriptionSchemaReady) {
    premiumSubscriptionSchemaReady = (async () => {
  const schemaState = await sql`
    SELECT to_regclass('contributor_premium_subscriptions') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'contributor_premium_subscriptions' AND column_name = 'business_id')
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'contributor_premium_subscriptions' AND column_name = 'is_permanent') AS ready
  `;
  if (schemaState[0]?.ready) return;
  await sql.transaction([sql`CREATE TABLE IF NOT EXISTS contributor_premium_subscriptions (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reference TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'expired', 'failed')),
    amount_naira INTEGER NOT NULL,
    starts_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ,
    is_permanent BOOLEAN NOT NULL DEFAULT FALSE,
    provider_transaction_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  sql`ALTER TABLE contributor_premium_subscriptions ADD COLUMN IF NOT EXISTS is_permanent BOOLEAN NOT NULL DEFAULT FALSE`,
  sql`ALTER TABLE contributor_premium_subscriptions ALTER COLUMN user_id DROP NOT NULL`,
  sql`ALTER TABLE contributor_premium_subscriptions ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`,
  sql`CREATE INDEX IF NOT EXISTS contributor_premium_active_idx ON contributor_premium_subscriptions(user_id, ends_at DESC) WHERE status = 'active'`]);
    })().catch((error) => {
      premiumSubscriptionSchemaReady = null;
      throw error;
    });
  }
  await premiumSubscriptionSchemaReady;
}

export function ensureBusinessPremiumSchema() {
  if (!businessPremiumSchemaReady) {
    businessPremiumSchemaReady = (async () => {
      await ensurePremiumSubscriptionTable();
      await sql.transaction([sql`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contributor_premium_one_owner_check' AND conrelid = 'contributor_premium_subscriptions'::regclass) THEN
          ALTER TABLE contributor_premium_subscriptions ADD CONSTRAINT contributor_premium_one_owner_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL));
        END IF;
      END $$`,
      sql`CREATE INDEX IF NOT EXISTS contributor_premium_business_active_idx ON contributor_premium_subscriptions(business_id, ends_at DESC) WHERE status = 'active' AND business_id IS NOT NULL`]);
    })().catch((error) => {
      businessPremiumSchemaReady = null;
      throw error;
    });
  }
  return businessPremiumSchemaReady;
}

export async function hasActivePremium(userId: number) {
  await ensurePremiumSubscriptionTable();
  const rows = await sql`
    SELECT EXISTS (
      SELECT 1 FROM contributor_premium_subscriptions
      WHERE user_id = ${userId} AND status = 'active'
        AND starts_at <= NOW() AND (is_permanent = TRUE OR ends_at > NOW())
    ) AS active
  `;
  return Boolean(rows[0]?.active);
}
