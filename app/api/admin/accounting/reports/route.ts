import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { ensureAdminPlatformTables } from "@/lib/adminPlatform";
import { ensureBusinessWalletTables } from "@/lib/businessWallet";
import { ensureExpenseTables } from "@/lib/accountingExpenses";
import { ensureAccountingLedger } from "@/lib/accountingLedger";
import { ensureAccountingControls } from "@/lib/accountingControls";
import { ensurePremiumSubscriptionTable } from "@/lib/premium";
import { ensureUniversalCampaignTables } from "@/lib/universalCampaignEngine";
import { sql } from "@/lib/db";
import { QLT_PER_NAIRA } from "@/lib/currency";

const dateParam = (value: string | null) => {if(!value||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;const parsed=new Date(`${value}T00:00:00Z`);return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value?value:null;};

export async function GET(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = request.nextUrl.searchParams;
  const report = params.get("report") || "profit_and_loss";
  const from = dateParam(params.get("from"));
  const to = dateParam(params.get("to"));
  await ensureAccountingLedger();

  if (["profit_and_loss", "balance_sheet", "trial_balance", "cash_flow", "revenue"].includes(report)) {
    const statements = await sql`
      SELECT a.code, a.name, a.account_type,
        COALESCE(SUM(l.debit_minor) FILTER (WHERE j.status='posted'),0)::text AS debit_minor,
        COALESCE(SUM(l.credit_minor) FILTER (WHERE j.status='posted'),0)::text AS credit_minor,
        CASE WHEN a.account_type IN ('liability','equity','revenue')
          THEN COALESCE(SUM(l.credit_minor-l.debit_minor) FILTER (WHERE j.status='posted'),0)
          ELSE COALESCE(SUM(l.debit_minor-l.credit_minor) FILTER (WHERE j.status='posted'),0)
        END::text AS normal_balance_minor
      FROM accounting_accounts a
      LEFT JOIN accounting_journal_lines l ON l.account_id=a.id
      LEFT JOIN accounting_journals j ON j.id=l.journal_id
        AND (${to}::date IS NULL OR j.occurred_at < (${to}::date + INTERVAL '1 day'))
        AND (${report === "balance_sheet" || report === "trial_balance"} OR ${from}::date IS NULL OR j.occurred_at >= ${from}::date)
      WHERE a.active=TRUE
        AND (${report !== "revenue"} OR a.account_type='revenue')
        AND (${report !== "balance_sheet"} OR a.account_type IN ('asset','liability','equity'))
      GROUP BY a.id ORDER BY a.code
    `;
    let records = statements;
    if (report === "profit_and_loss") records = statements.filter(row => ["revenue", "expense"].includes(String(row.account_type)));
    if (report === "cash_flow") records = statements.filter(row => ["1020", "1030"].includes(String(row.code)));
    if (report === "revenue") {
      const revenueRows = await sql`SELECT j.id,j.occurred_at,j.source_type,j.source_id,j.description AS journal_description,a.code AS revenue_account_code,a.name AS category,l.debit_minor::text,l.credit_minor::text,l.description AS line_description
        FROM accounting_journals j JOIN accounting_journal_lines l ON l.journal_id=j.id JOIN accounting_accounts a ON a.id=l.account_id
        WHERE j.status='posted' AND a.account_type='revenue'
          AND (${from}::date IS NULL OR j.occurred_at>=${from}::date) AND (${to}::date IS NULL OR j.occurred_at<(${to}::date+INTERVAL '1 day'))
        ORDER BY j.occurred_at DESC,j.id DESC LIMIT 1000`;
      return NextResponse.json({report,currency:"NGN",amountUnit:"kobo",records:revenueRows,source:"posted_revenue_journals",period:{from,to}});
    }
    if (report === "balance_sheet") {
      const earnings = await sql`SELECT (
        COALESCE(SUM(l.credit_minor-l.debit_minor) FILTER (WHERE a.account_type='revenue'),0)
        - COALESCE(SUM(l.debit_minor-l.credit_minor) FILTER (WHERE a.account_type='expense'),0)
      )::text AS current_earnings_minor
      FROM accounting_journal_lines l JOIN accounting_accounts a ON a.id=l.account_id JOIN accounting_journals j ON j.id=l.journal_id
      WHERE j.status='posted' AND (${to}::date IS NULL OR j.occurred_at<(${to}::date+INTERVAL '1 day'))`;
      records = [...statements, { code: "3090", name: "Current period earnings", account_type: "equity", debit_minor: "0", credit_minor: "0", normal_balance_minor: String(earnings[0]?.current_earnings_minor ?? "0") }];
    }
    return NextResponse.json({ report, currency: "NGN", amountUnit: "kobo", records, source: "posted_journals_only", period: { from, to } });
  }

  if (report === "expenses") {
    await ensureExpenseTables();
    const records = await sql`SELECT e.id,e.title,e.description,e.amount_minor::text,e.expense_date,e.payment_date,e.payment_method,e.vendor,e.transaction_reference,e.department,e.campaign_id,e.recurring,e.status,c.name AS category
      FROM accounting_expenses e JOIN accounting_expense_categories c ON c.id=e.category_id
      WHERE (${from}::date IS NULL OR e.expense_date >= ${from}::date) AND (${to}::date IS NULL OR e.expense_date <= ${to}::date)
      ORDER BY e.expense_date DESC,e.id DESC LIMIT 1000`;
    return NextResponse.json({ report, currency: "NGN", amountUnit: "kobo", records, source: "expense_register" });
  }

  await Promise.all([ensureUniversalCampaignTables(), ensureBusinessWalletTables(), ensurePremiumSubscriptionTable(), ensureAdminPlatformTables()]);
  if (report === "campaigns") {
    const records = await sql`SELECT c.id,c.title,c.status,c.mission_category AS campaign_type,b.name AS owner,c.total_budget AS original_budget_qlt,w.funded_amount AS funded_qlt,c.spent_budget AS used_qlt,w.reserved_rewards AS reserved_rewards_qlt,w.released_rewards AS rewards_qlt,w.platform_earned AS platform_fees_qlt,(COALESCE(w.platform_earned,0)-COALESCE(w.released_rewards,0))::text AS net_contribution_qlt,w.refunded_amount AS refunded_qlt,w.available_balance AS available_qlt,
      COALESCE(SUM(ct.amount) FILTER (WHERE ct.transaction_type='verification_fee' AND ct.status='completed'),0)::text AS verification_fees_qlt
      FROM campaigns c JOIN businesses b ON b.id=c.business_id LEFT JOIN campaign_wallets w ON w.campaign_id=c.id LEFT JOIN campaign_transactions ct ON ct.campaign_id=c.id
      GROUP BY c.id,b.id,w.id ORDER BY c.created_at DESC LIMIT 1000`;
    return NextResponse.json({ report, currency: "QLT", records, source: "campaign_wallets_and_campaign_transactions", ngnConversion: "Not applied; figures are QLT units." });
  }
  if (report === "contributors") {
    const records = await sql`WITH wallet AS (
        SELECT user_id,
          COALESCE(SUM(amount) FILTER (WHERE type='credit' AND status='completed'),0)::text AS credited_qlt,
          COALESCE(SUM(amount) FILTER (WHERE type='debit' AND status='completed' AND label ILIKE 'Withdrawal to %'),0)::text AS withdrawn_qlt,
          COALESCE(SUM(amount) FILTER (WHERE type='debit' AND status IN ('pending','processing') AND label ILIKE 'Withdrawal to %'),0)::text AS pending_withdrawal_qlt
        FROM transactions WHERE (${from}::date IS NULL OR created_at>=${from}::date) AND (${to}::date IS NULL OR created_at<(${to}::date+INTERVAL '1 day')) GROUP BY user_id
      ), missions AS (
        SELECT user_id,
          COUNT(*) FILTER (WHERE status='approved')::int AS approved_missions,
          COUNT(*) FILTER (WHERE status='rejected')::int AS rejected_missions,
          COUNT(*) FILTER (WHERE status IN ('pending','submitted','under_review'))::int AS pending_submissions
        FROM completions WHERE (${from}::date IS NULL OR completed_at>=${from}::date) AND (${to}::date IS NULL OR completed_at<(${to}::date+INTERVAL '1 day')) GROUP BY user_id
      )
      SELECT u.id,u.full_name,u.email,u.balance AS available_qlt,
        COALESCE(w.credited_qlt,'0') AS credited_qlt,COALESCE(w.withdrawn_qlt,'0') AS withdrawn_qlt,
        COALESCE(w.pending_withdrawal_qlt,'0') AS pending_withdrawal_qlt,
        COALESCE(m.approved_missions,0) AS approved_missions,COALESCE(m.rejected_missions,0) AS rejected_missions,
        COALESCE(m.pending_submissions,0) AS pending_submissions
      FROM users u LEFT JOIN wallet w ON w.user_id=u.id LEFT JOIN missions m ON m.user_id=u.id
      ORDER BY u.id DESC LIMIT 1000`;
    return NextResponse.json({ report, currency: "QLT", records, source: "users_transactions_and_completions", ngnConversion: "Not applied." });
  }
  if(report==="qlt_reconciliation"){
    const contributors=await sql`SELECT 'contributor'::text AS wallet_type,u.id,u.full_name AS owner,u.balance::text AS recorded_balance_qlt,
      COALESCE(SUM(CASE WHEN t.type='credit' AND t.status='completed' THEN t.amount WHEN t.type='debit' AND t.status IN('pending','processing','completed') THEN -t.amount ELSE 0 END),0)::text AS ledger_balance_qlt,
      (u.balance-COALESCE(SUM(CASE WHEN t.type='credit' AND t.status='completed' THEN t.amount WHEN t.type='debit' AND t.status IN('pending','processing','completed') THEN -t.amount ELSE 0 END),0))::text AS variance_qlt,
      COUNT(t.id)::int AS transaction_count
      FROM users u LEFT JOIN transactions t ON t.user_id=u.id GROUP BY u.id ORDER BY ABS(u.balance-COALESCE(SUM(CASE WHEN t.type='credit' AND t.status='completed' THEN t.amount WHEN t.type='debit' AND t.status IN('pending','processing','completed') THEN -t.amount ELSE 0 END),0)) DESC LIMIT 2000`;
    const businesses=await sql`SELECT 'business'::text AS wallet_type,b.id,b.name AS owner,b.balance::text AS recorded_balance_qlt,
      COALESCE(SUM(CASE WHEN t.type='credit' AND t.status='completed' THEN t.amount WHEN t.type='debit' AND t.status IN('pending','processing','completed') THEN -t.amount ELSE 0 END),0)::text AS ledger_balance_qlt,
      (b.balance-COALESCE(SUM(CASE WHEN t.type='credit' AND t.status='completed' THEN t.amount WHEN t.type='debit' AND t.status IN('pending','processing','completed') THEN -t.amount ELSE 0 END),0))::text AS variance_qlt,
      COUNT(t.id)::int AS transaction_count
      FROM businesses b LEFT JOIN business_transactions t ON t.business_id=b.id GROUP BY b.id ORDER BY ABS(b.balance-COALESCE(SUM(CASE WHEN t.type='credit' AND t.status='completed' THEN t.amount WHEN t.type='debit' AND t.status IN('pending','processing','completed') THEN -t.amount ELSE 0 END),0)) DESC LIMIT 2000`;
    return NextResponse.json({report,currency:"QLT",records:[...contributors,...businesses],source:"wallet_balances_and_wallet_transaction_history",note:"Variance is a QLT reconciliation check. Initial balances and missing historical transactions may explain differences; it is not NGN cash."});
  }
  if (report === "withdrawals") {
    const records = await sql`SELECT t.id,t.user_id,u.full_name,t.amount::text AS amount_qlt,t.status,t.label,t.created_at,p.provider_reference,p.paid_amount_naira::text,p.reconciliation_status,p.finance_note
      FROM transactions t JOIN users u ON u.id=t.user_id LEFT JOIN payout_reconciliation p ON p.transaction_id=t.id
      WHERE t.type='debit' AND t.label ILIKE 'Withdrawal to %' AND (${from}::date IS NULL OR t.created_at >= ${from}::date) AND (${to}::date IS NULL OR t.created_at < (${to}::date + INTERVAL '1 day'))
      ORDER BY t.created_at DESC LIMIT 1000`;
    return NextResponse.json({ report, currency: "QLT", records, source: "wallet_transactions_and_payout_reconciliation", qltPerNaira: QLT_PER_NAIRA });
  }
  if (report === "refunds") {
    const records = await sql`SELECT ct.id,ct.campaign_id,ct.user_id,ct.transaction_type,ct.amount::text AS amount_qlt,ct.status,ct.reference,ct.metadata,ct.created_at
      FROM campaign_transactions ct WHERE ct.transaction_type ILIKE '%refund%' AND (${from}::date IS NULL OR ct.created_at >= ${from}::date) AND (${to}::date IS NULL OR ct.created_at < (${to}::date + INTERVAL '1 day')) ORDER BY ct.created_at DESC LIMIT 1000`;
    return NextResponse.json({ report, currency: "QLT", records, source: "campaign_transactions", note: "These are recorded campaign wallet credits, not evidence of bank cash refunds." });
  }
  if (report === "flutterwave_refunds") {
    await ensureAccountingControls();
    const records = await sql`SELECT r.id,r.source_business_transaction_id,r.business_id,b.name AS business_name,r.provider_transaction_id,r.provider_refund_id,r.provider_reference,r.provider_flw_ref,r.provider_status,r.amount_minor::text,r.amount_qlt::text,r.status,r.reason,r.created_at
      FROM accounting_flutterwave_refunds r JOIN businesses b ON b.id=r.business_id
      WHERE (${from}::date IS NULL OR r.created_at::date>=${from}::date) AND (${to}::date IS NULL OR r.created_at::date<=${to}::date)
      ORDER BY r.created_at DESC,r.id DESC LIMIT 1000`;
    return NextResponse.json({ report,currency:"NGN",amountUnit:"kobo",records,source:"Flutterwave refunds linked to verified business funding",note:"A refund marked completed here uses a final provider disbursement status. Internal campaign QLT refund credits are reported separately." });
  }
  if (report === "payments") {
    const business = await sql`SELECT id,business_id,amount::text AS amount_qlt,status,provider,reference,metadata,created_at FROM business_transactions WHERE (${from}::date IS NULL OR created_at>=${from}::date) AND (${to}::date IS NULL OR created_at<(${to}::date+INTERVAL '1 day')) ORDER BY created_at DESC LIMIT 1000`;
    const subscriptions = await sql`SELECT id,user_id,business_id,amount_naira::text AS amount_naira,status,reference,provider_transaction_id,created_at FROM contributor_premium_subscriptions WHERE (${from}::date IS NULL OR created_at>=${from}::date) AND (${to}::date IS NULL OR created_at<(${to}::date+INTERVAL '1 day')) ORDER BY created_at DESC LIMIT 1000`;
    return NextResponse.json({ report, businessWalletPayments: business, premiumPayments: subscriptions, note: "Business wallet funding is QLT with verified NGN in metadata; premium records are NGN. Provider settlements and fees are not synced." });
  }
  if(report==="profit_trend"){
    const records=await sql`SELECT j.occurred_at::date::text AS date,
      COALESCE(SUM(l.credit_minor-l.debit_minor) FILTER(WHERE a.account_type='revenue'),0)::text AS revenue_minor,
      COALESCE(SUM(l.debit_minor-l.credit_minor) FILTER(WHERE a.account_type='expense'),0)::text AS expense_minor,
      (COALESCE(SUM(l.credit_minor-l.debit_minor) FILTER(WHERE a.account_type='revenue'),0)-COALESCE(SUM(l.debit_minor-l.credit_minor) FILTER(WHERE a.account_type='expense'),0))::text AS profit_minor
      FROM accounting_journals j JOIN accounting_journal_lines l ON l.journal_id=j.id JOIN accounting_accounts a ON a.id=l.account_id
      WHERE j.status='posted' AND a.account_type IN('revenue','expense') AND (${from}::date IS NULL OR j.occurred_at>=${from}::date) AND (${to}::date IS NULL OR j.occurred_at<(${to}::date+INTERVAL '1 day'))
      GROUP BY j.occurred_at::date ORDER BY j.occurred_at::date`;
    return NextResponse.json({report,currency:"NGN",amountUnit:"kobo",records,source:"posted_journals_by_day"});
  }
  if(report==="expense_trend"){
    await ensureExpenseTables();
    const records=await sql`SELECT date_trunc('month',e.expense_date)::date::text AS month,c.name AS category,e.status,COALESCE(SUM(e.amount_minor),0)::text AS amount_minor,COUNT(*)::int AS expense_count
      FROM accounting_expenses e JOIN accounting_expense_categories c ON c.id=e.category_id
      WHERE (${from}::date IS NULL OR e.expense_date>=${from}::date) AND (${to}::date IS NULL OR e.expense_date<=${to}::date)
      GROUP BY 1,c.name,e.status ORDER BY 1,c.name,e.status`;
    return NextResponse.json({report,currency:"NGN",amountUnit:"kobo",records,source:"expense_register_by_month_category_status"});
  }
  if(report==="campaign_profitability"){
    const records=await sql`SELECT c.id,c.title,b.name AS owner,c.status,c.total_budget AS original_budget_qlt,COALESCE(w.funded_amount,0)::text AS funded_qlt,c.spent_budget AS contributor_reward_cost_qlt,COALESCE(w.platform_earned,0)::text AS platform_fees_qlt,COALESCE(w.refunded_amount,0)::text AS refunded_qlt,(COALESCE(w.platform_earned,0)-c.spent_budget)::text AS net_contribution_qlt,COALESCE(w.available_balance,0)::text AS remaining_qlt
      FROM campaigns c JOIN businesses b ON b.id=c.business_id LEFT JOIN campaign_wallets w ON w.campaign_id=c.id ORDER BY c.created_at DESC LIMIT 1000`;
    return NextResponse.json({report,currency:"QLT",records,source:"campaign_wallets_and_campaign_transactions",note:"Operational QLT contribution measure is platform fee allocations less contributor reward releases; not NGN profit."});
  }
  if(report==="withdrawal_trend"){
    await ensureAdminPlatformTables();
    await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS paid_amount_naira NUMERIC(14,2)`;
    const records=await sql`SELECT t.created_at::date::text AS date,t.status,COALESCE(SUM(t.amount),0)::text AS amount_qlt,COALESCE(SUM(p.paid_amount_naira),0)::text AS paid_amount_naira,COUNT(*)::int AS withdrawal_count
      FROM transactions t LEFT JOIN payout_reconciliation p ON p.transaction_id=t.id
      WHERE t.type='debit' AND t.label ILIKE 'Withdrawal to %' AND (${from}::date IS NULL OR t.created_at>=${from}::date) AND (${to}::date IS NULL OR t.created_at<(${to}::date+INTERVAL '1 day'))
      GROUP BY 1,t.status ORDER BY 1,t.status`;
    return NextResponse.json({report,currency:"QLT",records,source:"withdrawal_transactions_and_manual_payout_reconciliation",qltPerNaira:QLT_PER_NAIRA});
  }
  if(report==="refund_trend"){
    const records=await sql`SELECT ct.created_at::date::text AS date,ct.transaction_type,COALESCE(SUM(ct.amount),0)::text AS amount_qlt,COUNT(*)::int AS refund_count
      FROM campaign_transactions ct WHERE ct.transaction_type ILIKE '%refund%' AND ct.status='completed' AND (${from}::date IS NULL OR ct.created_at>=${from}::date) AND (${to}::date IS NULL OR ct.created_at<(${to}::date+INTERVAL '1 day')) GROUP BY 1,ct.transaction_type ORDER BY 1,ct.transaction_type`;
    return NextResponse.json({report,currency:"QLT",records,source:"campaign_wallet_credit_transactions",note:"These amounts are campaign QLT credits and do not show cash returned to bank."});
  }
  if(report==="expense_categories"){
    await ensureExpenseTables();
    const records=await sql`SELECT c.name AS category,e.status,COALESCE(SUM(e.amount_minor),0)::text AS amount_minor,COUNT(*)::int AS expense_count
      FROM accounting_expenses e JOIN accounting_expense_categories c ON c.id=e.category_id WHERE (${from}::date IS NULL OR e.expense_date>=${from}::date) AND (${to}::date IS NULL OR e.expense_date<=${to}::date)
      GROUP BY c.name,e.status ORDER BY amount_minor DESC`;
    return NextResponse.json({report,currency:"NGN",amountUnit:"kobo",records,source:"expense_register_by_category"});
  }
  if (report === "tax") {
    await ensureAccountingControls();
    const records = await sql`SELECT t.id,t.transaction_date,t.transaction_type,t.amount_minor::text,t.base_minor::text,t.rate_basis_points,t.reference,t.description,x.name AS treatment,x.tax_type
      FROM accounting_tax_transactions t LEFT JOIN accounting_tax_treatments x ON x.id=t.treatment_id
      WHERE (${from}::date IS NULL OR t.transaction_date>=${from}::date) AND (${to}::date IS NULL OR t.transaction_date<=${to}::date)
      ORDER BY t.transaction_date DESC,t.id DESC LIMIT 1000`;
    return NextResponse.json({ report,currency:"NGN",amountUnit:"kobo",records,source:"accounting_tax_transactions" });
  }
  if (report === "bank_reconciliation") {
    await ensureAccountingControls();
    const records = await sql`SELECT s.id,s.account_code,a.name AS account_name,s.transaction_date,s.description,s.reference,s.debit_minor::text,s.credit_minor::text,s.reconciliation_status,s.matched_journal_line_id
      FROM accounting_bank_statement_lines s JOIN accounting_accounts a ON a.code=s.account_code
      WHERE (${from}::date IS NULL OR s.transaction_date>=${from}::date) AND (${to}::date IS NULL OR s.transaction_date<=${to}::date)
      ORDER BY s.transaction_date DESC,s.id DESC LIMIT 2000`;
    return NextResponse.json({ report,currency:"NGN",amountUnit:"kobo",records,source:"imported_bank_statement_lines" });
  }
  if (report === "gateway") {
    await ensureAccountingControls();
    const records = await sql`SELECT settlement_id,transaction_date,processed_date,status,currency,gross_minor::text,app_fee_minor::text,merchant_fee_minor::text,stampduty_minor::text,refund_minor::text,chargeback_minor::text,net_minor::text,disburse_reference,destination,accounting_status,journal_id
      FROM accounting_flutterwave_settlements WHERE (${from}::date IS NULL OR transaction_date>=${from}::date) AND (${to}::date IS NULL OR transaction_date<=${to}::date)
      ORDER BY processed_date DESC NULLS LAST,settlement_id DESC LIMIT 2000`;
    return NextResponse.json({ report,currency:"NGN",amountUnit:"kobo",available:true,records,source:"Flutterwave v3 settlements",note:"Import settlement pages under Tax and bank reconciliation. Refund and chargeback adjustments are retained for accountant review." });
  }
  return NextResponse.json({ error: "Unsupported report." }, { status: 400 });
}
