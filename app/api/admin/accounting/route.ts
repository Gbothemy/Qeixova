import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { getAdminContext, ensureAdminPlatformTables, logAdminAction } from "@/lib/adminPlatform";
import { ensureBusinessWalletTables } from "@/lib/businessWallet";
import { ensureUniversalCampaignTables } from "@/lib/universalCampaignEngine";
import { ensurePremiumSubscriptionTable } from "@/lib/premium";
import { sql } from "@/lib/db";

async function ensureAccountingTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS admin_accounting_entries (
      id BIGSERIAL PRIMARY KEY,
      direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
      category TEXT NOT NULL,
      counterparty TEXT NOT NULL,
      counterparty_email TEXT,
      amount_naira NUMERIC(14,2) NOT NULL CHECK (amount_naira > 0),
      reference TEXT,
      description TEXT NOT NULL DEFAULT '',
      occurred_at TIMESTAMPTZ NOT NULL,
      recorded_by INTEGER,
      recorded_by_email TEXT NOT NULL DEFAULT 'system',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_admin_accounting_entries_occurred ON admin_accounting_entries(occurred_at DESC)`;
}

export async function GET(req: NextRequest) {
  if (!await checkAdminAuth(req, "economy.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await Promise.all([
    ensureBusinessWalletTables(), ensureUniversalCampaignTables(), ensurePremiumSubscriptionTable(),
    ensureAdminPlatformTables(), ensureAccountingTable(),
  ]);

  const params = req.nextUrl.searchParams;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(params.get("pageSize")) || 50));
  const offset = (page - 1) * pageSize;
  const search = params.get("search")?.trim() ?? "";
  const searchLike = `%${search}%`;
  const flow = params.get("flow") || "all";
  const source = params.get("source") || "all";
  const fromInput = params.get("from") || "";
  const toInput = params.get("to") || "";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromInput) ? fromInput : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(toInput) ? toInput : null;

  const [ledger, countRows, businessFundRows, subscriptionRows, withdrawalRows, pendingWithdrawalRows, failedWithdrawalRows, refundRows, campaignFeeRows, rewardRows, balances, manualSummary, context] = await Promise.all([
    sql`
      WITH ledger AS (
        SELECT
          'business:' || bt.id::text AS id, bt.created_at, 'Business wallet'::text AS source,
          CASE WHEN bt.provider = 'flutterwave' AND bt.type = 'credit' THEN 'in'
               WHEN bt.provider IN ('campaign_budget', 'campaign_refund') THEN 'internal'
               ELSE CASE WHEN bt.type = 'credit' THEN 'in' ELSE 'out' END END::text AS direction,
          CASE WHEN bt.provider = 'flutterwave' THEN 'Business wallet funding'
               WHEN bt.provider = 'campaign_budget' THEN 'Campaign budget movement'
               WHEN bt.provider = 'campaign_refund' THEN 'Campaign refund'
               ELSE 'Business wallet transaction' END::text AS category,
          b.name::text AS counterparty, b.email::text AS counterparty_email, bt.label::text AS description,
          bt.amount::numeric AS qlt_amount,
          CASE WHEN bt.provider = 'flutterwave' AND bt.type = 'credit' AND bt.status = 'completed'
               THEN NULLIF(bt.metadata->>'flutterwaveAmount', '')::numeric ELSE NULL::numeric END AS naira_amount,
          bt.status::text AS status, bt.provider::text AS provider, bt.reference::text AS reference
        FROM business_transactions bt JOIN businesses b ON b.id = bt.business_id
        UNION ALL
        SELECT
          'user:' || t.id::text, t.created_at, 'Contributor wallet',
          CASE WHEN t.label ILIKE 'Withdrawal to %' AND t.type = 'debit' THEN 'out' ELSE 'internal' END,
          CASE WHEN t.label ILIKE 'Withdrawal to %' THEN 'Contributor withdrawal'
               WHEN t.type = 'credit' THEN 'Contributor wallet credit' ELSE 'Contributor wallet debit' END,
          u.full_name::text, u.email::text, t.label::text, t.amount::numeric,
          CASE WHEN t.label ILIKE 'Withdrawal to %' AND t.type = 'debit' THEN t.amount::numeric / 10 ELSE NULL::numeric END,
          t.status::text, 'Qeixova wallet'::text, ('QLT-' || t.id::text)::text
        FROM transactions t JOIN users u ON u.id = t.user_id
        UNION ALL
        SELECT
          'campaign:' || ct.id::text, ct.created_at, 'Campaign ledger',
          CASE WHEN ct.transaction_type IN ('platform_commission', 'verification_fee') AND ct.status = 'completed' THEN 'in'
               WHEN ct.transaction_type = 'release_reward' THEN 'internal' ELSE 'internal' END,
          CASE ct.transaction_type WHEN 'fund_campaign' THEN 'Campaign funding allocation'
               WHEN 'release_reward' THEN 'Approved contributor reward'
               WHEN 'platform_commission' THEN 'Platform commission earned'
               WHEN 'verification_fee' THEN 'Verification fee earned' ELSE 'Campaign ledger entry' END,
          CASE WHEN ct.transaction_type = 'release_reward' THEN COALESCE(u.full_name, 'Contributor') ELSE COALESCE(b.name, 'Business') END::text,
          CASE WHEN ct.transaction_type = 'release_reward' THEN u.email ELSE b.email END::text,
          (c.title || ' · ' || ct.transaction_type)::text, ct.amount::numeric, NULL::numeric,
          ct.status::text, 'Campaign ledger'::text, ct.reference::text
        FROM campaign_transactions ct
        JOIN campaigns c ON c.id = ct.campaign_id
        LEFT JOIN businesses b ON b.id = c.business_id
        LEFT JOIN users u ON u.id = ct.user_id AND ct.transaction_type = 'release_reward'
        UNION ALL
        SELECT
          'premium:' || ps.id::text, ps.created_at, 'Premium subscription', CASE WHEN ps.status IN ('active','expired') THEN 'in' ELSE 'internal' END, 'Premium subscription',
          COALESCE(b.name, u.full_name, 'Account')::text, COALESCE(b.email, u.email)::text,
          CASE WHEN ps.business_id IS NOT NULL THEN 'Business premium subscription' ELSE 'Contributor premium subscription' END::text,
          NULL::numeric, ps.amount_naira::numeric, ps.status::text, 'Flutterwave'::text,
          COALESCE(ps.provider_transaction_id, ps.reference)::text
        FROM contributor_premium_subscriptions ps
        LEFT JOIN businesses b ON b.id = ps.business_id
        LEFT JOIN users u ON u.id = ps.user_id
        UNION ALL
        SELECT
          'manual:' || ae.id::text, ae.occurred_at, 'Recorded cashbook', ae.direction,
          ae.category, ae.counterparty::text, ae.counterparty_email::text, ae.description::text,
          NULL::numeric, ae.amount_naira::numeric, 'completed'::text, 'Manual record'::text, ae.reference::text
        FROM admin_accounting_entries ae
      )
      SELECT * FROM ledger
      WHERE (${flow} = 'all' OR direction = ${flow})
        AND (${source} = 'all' OR source = ${source})
        AND (${search} = '' OR counterparty ILIKE ${searchLike} OR counterparty_email ILIKE ${searchLike} OR description ILIKE ${searchLike} OR category ILIKE ${searchLike} OR COALESCE(reference, '') ILIKE ${searchLike})
        AND (${from}::date IS NULL OR created_at >= ${from}::date)
        AND (${to}::date IS NULL OR created_at < (${to}::date + INTERVAL '1 day'))
      ORDER BY created_at DESC NULLS LAST
      LIMIT ${pageSize} OFFSET ${offset}
    `,
    sql`
      WITH ledger AS (
        SELECT bt.created_at, 'Business wallet'::text AS source, CASE WHEN bt.provider='flutterwave' AND bt.type='credit' THEN 'in' WHEN bt.provider IN ('campaign_budget','campaign_refund') THEN 'internal' ELSE CASE WHEN bt.type='credit' THEN 'in' ELSE 'out' END END::text AS direction, b.name::text AS counterparty, bt.label::text AS description, bt.status::text AS status, bt.reference::text AS reference FROM business_transactions bt JOIN businesses b ON b.id=bt.business_id
        UNION ALL
        SELECT t.created_at, 'Contributor wallet', CASE WHEN t.label ILIKE 'Withdrawal to %' AND t.type='debit' THEN 'out' ELSE 'internal' END, u.full_name::text, t.label::text, t.status::text, ('QLT-'||t.id::text)::text FROM transactions t JOIN users u ON u.id=t.user_id
        UNION ALL
        SELECT ct.created_at, 'Campaign ledger', CASE WHEN ct.transaction_type IN ('platform_commission','verification_fee') AND ct.status='completed' THEN 'in' ELSE 'internal' END, COALESCE(b.name,'Business')::text, (c.title||' · '||ct.transaction_type)::text, ct.status::text, ct.reference::text FROM campaign_transactions ct JOIN campaigns c ON c.id=ct.campaign_id LEFT JOIN businesses b ON b.id=c.business_id
        UNION ALL
        SELECT ps.created_at, 'Premium subscription', CASE WHEN ps.status IN ('active','expired') THEN 'in' ELSE 'internal' END, COALESCE(b.name,u.full_name,'Account')::text, 'Premium subscription'::text, ps.status::text, ps.reference::text FROM contributor_premium_subscriptions ps LEFT JOIN businesses b ON b.id=ps.business_id LEFT JOIN users u ON u.id=ps.user_id
        UNION ALL
        SELECT ae.occurred_at, 'Recorded cashbook', ae.direction, ae.counterparty::text, ae.description::text, 'completed'::text, ae.reference::text FROM admin_accounting_entries ae
      )
      SELECT COUNT(*)::int AS total FROM ledger
      WHERE (${flow}='all' OR direction=${flow}) AND (${source}='all' OR source=${source})
        AND (${search}='' OR counterparty ILIKE ${searchLike} OR description ILIKE ${searchLike} OR COALESCE(reference,'') ILIKE ${searchLike})
        AND (${from}::date IS NULL OR created_at >= ${from}::date) AND (${to}::date IS NULL OR created_at < (${to}::date + INTERVAL '1 day'))
    `,
    sql`SELECT COALESCE(SUM(NULLIF(metadata->>'flutterwaveAmount','')::numeric),0)::numeric AS amount FROM business_transactions WHERE provider='flutterwave' AND type='credit' AND status='completed'`,
    sql`SELECT COALESCE(SUM(amount_naira),0)::numeric AS amount FROM contributor_premium_subscriptions WHERE status IN ('active','expired') AND provider_transaction_id IS NOT NULL`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS amount FROM transactions WHERE type='debit' AND status='completed' AND label ILIKE 'Withdrawal to %'`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS amount FROM transactions WHERE type='debit' AND status IN ('pending','processing') AND label ILIKE 'Withdrawal to %'`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS amount FROM transactions WHERE type='debit' AND status='failed' AND label ILIKE 'Withdrawal to %'`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS amount FROM campaign_transactions WHERE status='completed' AND transaction_type ILIKE '%refund%'`,
    sql`SELECT COALESCE(SUM(amount) FILTER (WHERE transaction_type='platform_commission'),0)::numeric AS commission, COALESCE(SUM(amount) FILTER (WHERE transaction_type='verification_fee'),0)::numeric AS verification FROM campaign_transactions WHERE status='completed' AND transaction_type IN ('platform_commission','verification_fee')`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS amount FROM campaign_transactions WHERE status='completed' AND transaction_type='release_reward'`,
    sql`SELECT (SELECT COALESCE(SUM(balance),0)::numeric FROM businesses) AS business_qlt, (SELECT COALESCE(SUM(balance),0)::numeric FROM users) AS contributor_qlt`,
    sql`SELECT COALESCE(SUM(amount_naira) FILTER (WHERE direction='in'),0)::numeric AS received, COALESCE(SUM(amount_naira) FILTER (WHERE direction='out'),0)::numeric AS paid FROM admin_accounting_entries`,
    getAdminContext(),
  ]);

  const rowCount = Number(countRows[0]?.total ?? 0);
  return NextResponse.json({
    ledger,
    pagination: { page, pageSize, total: rowCount, pages: Math.max(1, Math.ceil(rowCount / pageSize)) },
    canManage: Boolean(context && (context.role === "super_admin" || context.role === "finance")),
    summary: {
      businessFundingNaira: Number(businessFundRows[0]?.amount ?? 0),
      subscriptionRevenueNaira: Number(subscriptionRows[0]?.amount ?? 0),
      contributorPayoutsQlt: Number(withdrawalRows[0]?.amount ?? 0),
      pendingContributorPayoutsQlt: Number(pendingWithdrawalRows[0]?.amount ?? 0),
      failedContributorPayoutsQlt: Number(failedWithdrawalRows[0]?.amount ?? 0),
      campaignRefundCreditsQlt: Number(refundRows[0]?.amount ?? 0),
      platformCommissionQlt: Number(campaignFeeRows[0]?.commission ?? 0),
      verificationFeesQlt: Number(campaignFeeRows[0]?.verification ?? 0),
      contributorRewardsQlt: Number(rewardRows[0]?.amount ?? 0),
      businessWalletLiabilityQlt: Number(balances[0]?.business_qlt ?? 0),
      contributorWalletLiabilityQlt: Number(balances[0]?.contributor_qlt ?? 0),
      recordedReceiptsNaira: Number(manualSummary[0]?.received ?? 0),
      recordedPaymentsNaira: Number(manualSummary[0]?.paid ?? 0),
    },
  });
}

export async function POST(req: NextRequest) {
  if (!await checkAdminAuth(req, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const actor = await getAdminContext();
  const body = await req.json().catch(() => ({}));
  const direction = body.direction === "in" ? "in" : body.direction === "out" ? "out" : "";
  const category = typeof body.category === "string" ? body.category.trim().slice(0, 80) : "";
  const counterparty = typeof body.counterparty === "string" ? body.counterparty.trim().slice(0, 160) : "";
  const counterpartyEmail = typeof body.counterpartyEmail === "string" ? body.counterpartyEmail.trim().slice(0, 200) : "";
  const amount = Number(body.amountNaira);
  const reference = typeof body.reference === "string" ? body.reference.trim().slice(0, 120) : "";
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 1000) : "";
  const occurredAt = typeof body.occurredAt === "string" ? new Date(body.occurredAt) : new Date();

  if (!direction || !category || !counterparty || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(occurredAt.getTime())) {
    return NextResponse.json({ error: "Direction, category, counterparty, valid amount, and date are required." }, { status: 400 });
  }

  await Promise.all([ensureAdminPlatformTables(), ensureAccountingTable()]);
  const inserted = await sql`
    INSERT INTO admin_accounting_entries (direction, category, counterparty, counterparty_email, amount_naira, reference, description, occurred_at, recorded_by, recorded_by_email)
    VALUES (${direction}, ${category}, ${counterparty}, ${counterpartyEmail || null}, ${Math.round(amount * 100) / 100}, ${reference || null}, ${description}, ${occurredAt.toISOString()}, ${actor?.id ?? null}, ${actor?.email ?? "system"})
    RETURNING id
  `;
  await logAdminAction({ action: "accounting.cashbook_entry_recorded", entityType: "accounting_entry", entityId: inserted[0].id, after: { direction, category, counterparty, counterpartyEmail, amountNaira: amount, reference, description, occurredAt: occurredAt.toISOString() } }, actor);
  return NextResponse.json({ ok: true, id: Number(inserted[0].id) }, { status: 201 });
}
