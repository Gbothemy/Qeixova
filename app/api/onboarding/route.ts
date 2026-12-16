import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { canonicalizeInterests } from "@/lib/interestTaxonomy";
import { findActiveAmbassadorId } from "@/lib/ambassadorReferrals";

async function ensureBankAccountsTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      bank_name TEXT NOT NULL,
      account_number TEXT NOT NULL,
      account_name TEXT NOT NULL,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, account_number)
    )
  `;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rows = await sql`SELECT onboarding_completed FROM users WHERE id = ${session.userId}`;
  return NextResponse.json({ onboarding_completed: rows[0]?.onboarding_completed ?? false });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const {
    bank_name, account_number, account_name, referralCode,
    profession, interests, platforms, age_range, gender, country, state,
  } = await req.json();

  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'Nigeria'`;

  const normalizedInterests = canonicalizeInterests(interests, 5);
  const normalizedPlatforms = Array.isArray(platforms)
    ? [...new Set(platforms
      .filter((platform): platform is string => typeof platform === "string")
      .map((platform) => platform.trim())
      .filter(Boolean))].slice(0, 4)
    : [];

  // Save bank account if provided
  if (bank_name && account_number && account_name) {
    await ensureBankAccountsTable();
    await sql`
      INSERT INTO bank_accounts (user_id, bank_name, account_number, account_name, is_default)
      VALUES (${session.userId}, ${bank_name}, ${account_number}, ${account_name}, TRUE)
      ON CONFLICT (user_id, account_number) DO NOTHING
    `;
  }

  // Save targeting profile
  await sql`
    UPDATE users SET
      profession   = ${profession || null},
      interests    = ${normalizedInterests},
      platforms    = ${normalizedPlatforms},
      age_range    = ${age_range || null},
      gender       = ${gender || null},
      country      = ${country || "Nigeria"},
      state        = ${state || null}
    WHERE id = ${session.userId}
  `;

  // Record an ambassador referral only. There are no general referral or
  // signup bonuses; ambassadors earn commissions from eligible approved work.
  if (referralCode && referralCode.trim()) {
    const ambassadorId = await findActiveAmbassadorId(String(referralCode));
    if (!ambassadorId) return NextResponse.json({ error: "This referral code does not belong to an active ambassador." }, { status: 400 });
    await sql`UPDATE users SET ambassador_referrer_id = ${ambassadorId} WHERE id = ${session.userId} AND ambassador_referrer_id IS NULL`;
  }

  // Mark onboarding complete
  await sql`UPDATE users SET onboarding_completed = TRUE WHERE id = ${session.userId}`;

  return NextResponse.json({ ok: true });
}
