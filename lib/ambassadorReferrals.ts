import { sql } from "@/lib/db";

let ambassadorReferralSchemaReady: Promise<void> | null = null;

export async function ensureAmbassadorReferralSchema() {
  ambassadorReferralSchemaReady ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS ambassador_applications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      qeixova_name TEXT NOT NULL,
      qeixova_username TEXT NOT NULL,
      full_name TEXT NOT NULL,
      whatsapp_phone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await sql`ALTER TABLE ambassador_applications ADD COLUMN IF NOT EXISTS qeixova_name TEXT`;
    await sql`ALTER TABLE ambassador_applications ADD COLUMN IF NOT EXISTS qeixova_username TEXT`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS ambassador_referrer_id INTEGER REFERENCES users(id) ON DELETE SET NULL`;
    await sql`ALTER TABLE businesses ADD COLUMN IF NOT EXISTS ambassador_referrer_id INTEGER REFERENCES users(id) ON DELETE SET NULL`;
  })().catch((error) => {
    ambassadorReferralSchemaReady = null;
    throw error;
  });
  await ambassadorReferralSchemaReady;
}

export async function findActiveAmbassadorId(referralCode: string) {
  const code = referralCode.trim().toUpperCase();
  await ensureAmbassadorReferralSchema();
  if (!code) return null;
  const rows = await sql`
    SELECT u.id
    FROM users u
    JOIN ambassador_applications a ON a.user_id = u.id AND a.status = 'active'
    WHERE u.referral_code = ${code}
    LIMIT 1
  `;
  return rows.length ? Number(rows[0].id) : null;
}
