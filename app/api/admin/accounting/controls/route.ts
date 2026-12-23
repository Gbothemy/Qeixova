import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { getAdminContext, logAdminAction } from "@/lib/adminPlatform";
import { ensureAccountingControls, accountingImportKey } from "@/lib/accountingControls";
import { postJournal } from "@/lib/accountingLedger";
import { sql } from "@/lib/db";

function toMinor(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ""));
  return match ? (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString() : null;
}
const validDate = (value: unknown) => { if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const parsed=new Date(`${value}T00:00:00Z`);return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value; };

export async function GET(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const accountCode = request.nextUrl.searchParams.get("account") || "1020";
  if (!["1020", "1030"].includes(accountCode)) return NextResponse.json({ error: "Select a bank or cash account." }, { status: 400 });
  const [treatments, transactions, statementLines, candidates, accounts, settlements] = await Promise.all([
    sql`SELECT * FROM accounting_tax_treatments ORDER BY effective_from DESC,id DESC LIMIT 250`,
    sql`SELECT t.*,a.name AS treatment FROM accounting_tax_transactions t LEFT JOIN accounting_tax_treatments a ON a.id=t.treatment_id ORDER BY t.transaction_date DESC,t.id DESC LIMIT 500`,
    sql`SELECT * FROM accounting_bank_statement_lines WHERE account_code=${accountCode} AND reconciliation_status='unmatched' ORDER BY transaction_date DESC,id DESC LIMIT 500`,
    sql`SELECT l.id,j.occurred_at,j.description AS journal_description,j.source_type,j.source_id,a.code AS account_code,a.name AS account_name,l.debit_minor::text,l.credit_minor::text,l.description AS line_description
      FROM accounting_journal_lines l JOIN accounting_journals j ON j.id=l.journal_id JOIN accounting_accounts a ON a.id=l.account_id
      WHERE a.code=${accountCode} AND NOT EXISTS (SELECT 1 FROM accounting_bank_statement_lines s WHERE s.matched_journal_line_id=l.id)
      ORDER BY j.occurred_at DESC,l.id DESC LIMIT 1000`,
    sql`SELECT code,name FROM accounting_accounts WHERE code IN ('1020','1030') AND active=TRUE ORDER BY code`,
    sql`SELECT settlement_id,transaction_date,processed_date,status,gross_minor::text,app_fee_minor::text,merchant_fee_minor::text,stampduty_minor::text,refund_minor::text,chargeback_minor::text,net_minor::text,disburse_reference,destination,accounting_status,journal_id FROM accounting_flutterwave_settlements ORDER BY processed_date DESC NULLS LAST,settlement_id DESC LIMIT 100`,
  ]);
  return NextResponse.json({ treatments, transactions, statementLines, candidates, accounts, settlements, selectedAccount: accountCode, currency: "NGN", amountUnit: "kobo" });
}

export async function POST(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const actor = await getAdminContext();
  const body = await request.json().catch(() => ({}));
  if (body.action === "recognize_subscriptions") {
    const date = validDate(body.asOfDate) ? body.asOfDate : new Date().toISOString().slice(0,10);
    const asOf = new Date(`${date}T23:59:59.999Z`);
    const subscriptions = await sql`SELECT s.id,s.amount_naira,s.starts_at,s.ends_at,j.id AS receipt_journal_id
      FROM contributor_premium_subscriptions s JOIN accounting_journals j ON j.source_type='premium_subscription_payment' AND j.source_id=s.id::text
      WHERE s.provider_transaction_id IS NOT NULL AND s.is_permanent=FALSE AND s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL AND s.starts_at<=${asOf.toISOString()}
      ORDER BY s.id`;
    let postedCount=0; let recognizedMinor=BigInt(0); let skipped=0;
    for (const subscription of subscriptions) {
      const start=new Date(subscription.starts_at); const end=new Date(subscription.ends_at);
      const totalMs=BigInt(Math.max(1,end.getTime()-start.getTime()));
      const elapsedMs=BigInt(Math.max(0,Math.min(asOf.getTime(),end.getTime())-start.getTime()));
      const totalMinor=BigInt(String(subscription.amount_naira))*BigInt(100);
      const targetMinor=(totalMinor*elapsedMs)/totalMs;
      const currentRows=await sql`SELECT COALESCE(SUM(amount_minor),0)::text AS recognized FROM accounting_subscription_recognition WHERE subscription_id=${subscription.id}`;
      const currentMinor=BigInt(String(currentRows[0]?.recognized??"0"));
      if(targetMinor<=currentMinor){skipped++;continue;}
      const delta=targetMinor-currentMinor; const sourceId=`${subscription.id}:${date}`;
      await postJournal({sourceType:"subscription_revenue_recognition",sourceId,description:`Subscription revenue recognized through ${date}`,occurredAt:new Date(`${date}T12:00:00Z`),actorId:actor?.id,actorEmail:actor?.email,lines:[
        {accountCode:"2060",debitMinor:delta.toString(),description:"Release earned subscription service from deferred revenue"},
        {accountCode:"4030",creditMinor:delta.toString(),description:"Subscription service revenue earned"},
      ]});
      await sql`INSERT INTO accounting_subscription_recognition(subscription_id,as_of_date,amount_minor,journal_source_id,created_by,created_by_email)
        VALUES (${subscription.id},${date},${delta.toString()},${sourceId},${actor?.id??null},${actor?.email??"system"}) ON CONFLICT(subscription_id,as_of_date) DO NOTHING`;
      postedCount++; recognizedMinor+=delta;
    }
    await logAdminAction({action:"accounting.subscription_revenue_recognized",entityType:"subscription_revenue",after:{asOfDate:date,subscriptionsPosted:postedCount,amountMinor:recognizedMinor.toString(),skipped}},actor);
    return NextResponse.json({ok:true,asOfDate:date,subscriptionsPosted:postedCount,amountMinor:recognizedMinor.toString(),skipped});
  }
  if (body.action === "tax_treatment") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const taxType = typeof body.taxType === "string" ? body.taxType.trim().slice(0, 80) : "";
    const rateBps = Number(body.rateBasisPoints);
    if (!name || !taxType || !Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000 || !validDate(body.effectiveFrom) || (body.effectiveTo && !validDate(body.effectiveTo))) return NextResponse.json({ error: "Enter a treatment, tax type, rate in basis points, and valid effective dates." }, { status: 400 });
    const rows = await sql`INSERT INTO accounting_tax_treatments(name,tax_type,rate_basis_points,effective_from,effective_to,created_by,created_by_email)
      VALUES (${name},${taxType},${rateBps},${body.effectiveFrom},${body.effectiveTo || null},${actor?.id ?? null},${actor?.email ?? "system"}) RETURNING id`;
    await logAdminAction({ action: "accounting.tax_treatment_created", entityType: "tax_treatment", entityId: rows[0].id, after: { name, taxType, rateBps, effectiveFrom: body.effectiveFrom, effectiveTo: body.effectiveTo || null } }, actor);
    return NextResponse.json({ ok: true, id: String(rows[0].id) }, { status: 201 });
  }
  if (body.action === "tax_record") {
    const type = String(body.transactionType || "");
    const reference = typeof body.reference === "string" ? body.reference.trim().slice(0, 160) : "";
    const date = validDate(body.date) ? body.date : "";
    const treatmentId = type === "payment" ? null : Number(body.treatmentId);
    const treatmentRows = treatmentId ? await sql`SELECT * FROM accounting_tax_treatments WHERE id=${treatmentId} AND active=TRUE AND effective_from<=${date} AND (effective_to IS NULL OR effective_to>=${date})` : [];
    if (!reference || !date || !["liability","payment","input_credit"].includes(type) || (type !== "payment" && !treatmentRows[0])) return NextResponse.json({ error: "Enter a unique reference, date, valid tax transaction type, and an effective treatment where required." }, { status: 400 });
    let amountMinor: string | null = toMinor(body.amountNaira);
    if (type !== "payment") {
      const base = toMinor(body.taxableBaseNaira);
      if (!base || base === "0") return NextResponse.json({ error: "Enter a positive taxable base amount." }, { status: 400 });
      const bps = BigInt(treatmentRows[0].rate_basis_points);
      amountMinor = ((BigInt(base) * bps + BigInt(5000)) / BigInt(10000)).toString();
      if (amountMinor === "0") return NextResponse.json({ error: "Calculated tax amount rounds to zero." }, { status: 400 });
    }
    if (!amountMinor || amountMinor === "0") return NextResponse.json({ error: "Enter a positive NGN amount." }, { status: 400 });
    const account = String(body.bankAccountCode || "1020");
    if (type === "payment" && !["1020","1030"].includes(account)) return NextResponse.json({ error: "Tax payment account must be bank or cash." }, { status: 400 });
    const lines = type === "liability"
      ? [{ accountCode: "1010", debitMinor: amountMinor, description: "Tax collected/assessed clearing" }, { accountCode: "2030", creditMinor: amountMinor, description: "Tax liability" }]
      : type === "payment"
        ? [{ accountCode: "2030", debitMinor: amountMinor, description: "Tax liability settled" }, { accountCode: account, creditMinor: amountMinor, description: "Tax remittance paid" }]
        : [{ accountCode: "1040", debitMinor: amountMinor, description: "Recoverable input tax" }, { accountCode: "1010", creditMinor: amountMinor, description: "Input tax credit" }];
    await postJournal({ sourceType: "tax_transaction", sourceId: reference, description: String(body.description || `Tax ${type}: ${reference}`).slice(0, 240), occurredAt: new Date(`${date}T12:00:00Z`), actorId: actor?.id, actorEmail: actor?.email, lines });
    const rows = await sql`INSERT INTO accounting_tax_transactions(treatment_id,transaction_type,amount_minor,base_minor,rate_basis_points,transaction_date,reference,description,created_by,created_by_email)
      VALUES (${treatmentId},${type},${amountMinor},${body.taxableBaseNaira ? toMinor(body.taxableBaseNaira) : null},${treatmentRows[0]?.rate_basis_points ?? null},${date},${reference},${String(body.description ?? "").slice(0,500)},${actor?.id ?? null},${actor?.email ?? "system"})
      ON CONFLICT(reference) DO NOTHING RETURNING id`;
    if (!rows[0]) return NextResponse.json({ ok: true, duplicate: true });
    await logAdminAction({ action: "accounting.tax_transaction_recorded", entityType: "tax_transaction", entityId: rows[0].id, after: { type, amountMinor, reference, date } }, actor);
    return NextResponse.json({ ok: true, id: String(rows[0].id), amountMinor }, { status: 201 });
  }
  if (body.action === "import_statement") {
    const accountCode = String(body.accountCode || "");
    const lines = Array.isArray(body.lines) ? body.lines.slice(0, 2000) : [];
    if (!["1020","1030"].includes(accountCode) || lines.length === 0) return NextResponse.json({ error: "Choose a bank/cash account and provide statement rows." }, { status: 400 });
    const importRows: { transaction_date:string;description:string;reference:string;debit_minor:string;credit_minor:string;import_key:string }[]=[];
    for (const line of lines) {
      const date = validDate(line.date) ? line.date : "";
      const debitInput=String(line.debitNaira??"").trim();const creditInput=String(line.creditNaira??"").trim();
      const debit = debitInput ? toMinor(debitInput) : "0";
      const credit = creditInput ? toMinor(creditInput) : "0";
      const description = String(line.description ?? "").slice(0, 500);
      const reference = String(line.reference ?? "").slice(0, 180);
      if (!date || !debit || !credit || (debit === "0") === (credit === "0")) continue;
      const key = accountingImportKey({ accountCode, date, description, reference, debitMinor: debit, creditMinor: credit });
      importRows.push({transaction_date:date,description,reference,debit_minor:debit,credit_minor:credit,import_key:key});
    }
    const inserted=importRows.length?await sql`INSERT INTO accounting_bank_statement_lines(account_code,transaction_date,description,reference,debit_minor,credit_minor,import_key,imported_by,imported_by_email)
      SELECT ${accountCode},p.transaction_date,p.description,p.reference,p.debit_minor,p.credit_minor,p.import_key,${actor?.id??null},${actor?.email??"system"}
      FROM jsonb_to_recordset(${JSON.stringify(importRows)}::jsonb) AS p(transaction_date date,description text,reference text,debit_minor bigint,credit_minor bigint,import_key text)
      ON CONFLICT(import_key) DO NOTHING RETURNING id`:[];
    const imported=inserted.length;
    await logAdminAction({ action: "accounting.bank_statement_imported", entityType: "bank_statement", after: { accountCode, rows: lines.length, imported } }, actor);
    return NextResponse.json({ ok: true, imported, skipped: lines.length - imported });
  }
  return NextResponse.json({ error: "Unknown finance control action." }, { status: 400 });
}

export async function PATCH(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const actor = await getAdminContext();
  const body = await request.json().catch(() => ({}));
  const statementId = Number(body.statementId);
  const journalLineId = Number(body.journalLineId);
  const matches = await sql`SELECT s.id,s.account_code,s.debit_minor AS statement_debit,s.credit_minor AS statement_credit,l.id AS journal_line_id,l.debit_minor,l.credit_minor,a.code
    FROM accounting_bank_statement_lines s JOIN accounting_journal_lines l ON l.id=${journalLineId} JOIN accounting_accounts a ON a.id=l.account_id
    WHERE s.id=${statementId} AND s.reconciliation_status='unmatched' AND a.code=s.account_code AND ((s.debit_minor=l.credit_minor AND s.credit_minor=0 AND l.debit_minor=0) OR (s.credit_minor=l.debit_minor AND s.debit_minor=0 AND l.credit_minor=0))`;
  if (!matches[0]) return NextResponse.json({ error: "Statement and ledger amounts, direction, account, or reconciliation status do not match." }, { status: 409 });
  const changed = await sql`UPDATE accounting_bank_statement_lines SET reconciliation_status='matched',matched_journal_line_id=${journalLineId} WHERE id=${statementId} AND reconciliation_status='unmatched' RETURNING id`;
  if (!changed[0]) return NextResponse.json({ error: "Statement row was already reconciled." }, { status: 409 });
  await logAdminAction({ action: "accounting.bank_line_matched", entityType: "bank_statement_line", entityId: statementId, after: { journalLineId } }, actor);
  return NextResponse.json({ ok: true });
}
