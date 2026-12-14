import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { hasApprovedAwarenessMission } from "@/lib/awarenessMission";

async function ensureApplicationsTable() {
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
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureApplicationsTable();
  const [approved, applications] = await Promise.all([
    hasApprovedAwarenessMission(session.userId),
    sql`SELECT qeixova_name, qeixova_username, full_name, whatsapp_phone, status FROM ambassador_applications WHERE user_id = ${session.userId} LIMIT 1`,
  ]);
  const application = applications[0] ?? null;
  const [account, referralCount, earnings] = application ? await Promise.all([
    sql`SELECT referral_code FROM users WHERE id = ${session.userId} LIMIT 1`,
    sql`SELECT COUNT(*)::int AS count FROM users WHERE referred_by = ${session.userId}`,
    sql`SELECT COALESCE(SUM(amount), 0)::int AS total FROM transactions WHERE user_id = ${session.userId} AND type = 'credit' AND label ILIKE '%Referral Earnings%'`,
  ]) : [[], [], []];
  return NextResponse.json({
    eligible: approved,
    application: application ? { ...application, status: "active" } : null,
    dashboard: application ? {
      referralCode: account[0]?.referral_code ?? "",
      referralCount: Number(referralCount[0]?.count ?? 0),
      referralEarnings: Number(earnings[0]?.total ?? 0),
    } : null,
  });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const qeixovaName = typeof body?.qeixovaName === "string" ? body.qeixovaName.trim() : "";
  const qeixovaUsername = typeof body?.qeixovaUsername === "string" ? body.qeixovaUsername.trim().replace(/^@/, "") : "";
  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const whatsappPhone = typeof body?.whatsappPhone === "string" ? body.whatsappPhone.trim() : "";
  if ([qeixovaName, qeixovaUsername, fullName, whatsappPhone].some((value) => !value) || [qeixovaName, qeixovaUsername, fullName, whatsappPhone].some((value) => value.length > 120)) {
    return NextResponse.json({ error: "Complete all fields using 120 characters or fewer." }, { status: 400 });
  }

  try {
    await ensureApplicationsTable();
    if (!await hasApprovedAwarenessMission(session.userId)) return NextResponse.json({ error: "Complete and get approval for your welcome mission before applying." }, { status: 403 });

    const rows = await sql`INSERT INTO ambassador_applications (user_id, qeixova_name, qeixova_username, full_name, whatsapp_phone, status)
      VALUES (${session.userId}, ${qeixovaName}, ${qeixovaUsername}, ${fullName}, ${whatsappPhone}, 'active')
      ON CONFLICT (user_id) DO UPDATE SET qeixova_name = EXCLUDED.qeixova_name, qeixova_username = EXCLUDED.qeixova_username,
        full_name = EXCLUDED.full_name, whatsapp_phone = EXCLUDED.whatsapp_phone, status = 'active', updated_at = NOW()
      RETURNING status`;
    return NextResponse.json({ ok: true, status: rows[0]?.status ?? "active" });
  } catch (error) {
    console.error("Ambassador registration error:", error);
    return NextResponse.json({ error: "Registration could not be saved. Please try again." }, { status: 500 });
  }
}
