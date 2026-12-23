import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { getAdminContext, logAdminAction } from "@/lib/adminPlatform";
import { ensureAccountingControls, accountingImportKey } from "@/lib/accountingControls";
import { postJournal } from "@/lib/accountingLedger";
import { getFlutterwaveSettlements } from "@/lib/flutterwave";
import { sql } from "@/lib/db";

function minor(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ""));
  return match ? (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString() : null;
}

function dateOnly(value: unknown) {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

export async function GET(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const records = await sql`SELECT settlement_id,transaction_date,processed_date,status,currency,gross_minor::text,app_fee_minor::text,merchant_fee_minor::text,stampduty_minor::text,refund_minor::text,chargeback_minor::text,net_minor::text,disburse_reference,destination,accounting_status,journal_id,imported_at FROM accounting_flutterwave_settlements ORDER BY processed_date DESC NULLS LAST,settlement_id DESC LIMIT 500`;
  return NextResponse.json({ records, currency: "NGN", amountUnit: "kobo" });
}

export async function POST(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const actor = await getAdminContext();
  const body = await request.json().catch(() => ({}));
  const from = dateOnly(body.from);
  const to = dateOnly(body.to);
  const page = Number(body.page ?? 1);
  if ((body.from && !from) || (body.to && !to) || !Number.isInteger(page) || page < 1 || page > 1000 || (from && to && from > to)) {
    return NextResponse.json({ error: "Enter valid settlement dates and page number." }, { status: 400 });
  }
  const settlements = await getFlutterwaveSettlements({ from: from ?? undefined, to: to ?? undefined, page });
  let imported = 0;
  let journalsPosted = 0;
  let needsReview = 0;
  for (const settlement of settlements) {
    const transactionDate = dateOnly(settlement.transaction_date);
    const processedDate = dateOnly(settlement.processed_date);
    const gross = minor(settlement.gross_amount);
    const appFee = minor(settlement.app_fee);
    const merchantFee = minor(settlement.merchant_fee);
    const stampDuty = minor(settlement.stampduty_charge);
    const refund = minor(settlement.refund);
    const chargeback = minor(settlement.chargeback);
    const net = minor(settlement.net_amount);
    if (!settlement.id || !transactionDate || !gross || !appFee || !merchantFee || !stampDuty || !refund || !chargeback || !net || settlement.currency !== "NGN") { needsReview++; continue; }
    const status = String(settlement.status ?? "unknown");
    const isSettled = ["successful", "success", "completed", "processed"].includes(status.toLowerCase());
    const fees = BigInt(appFee) + BigInt(merchantFee) + BigInt(stampDuty);
    const destination = String(settlement.destination ?? "").toLowerCase();
    const canPost = isSettled && ["bank", "wallet"].includes(destination) && BigInt(refund) === BigInt(0) && BigInt(chargeback) === BigInt(0) && BigInt(net) + fees === BigInt(gross);
    const rows = await sql`INSERT INTO accounting_flutterwave_settlements(settlement_id,transaction_date,processed_date,status,currency,gross_minor,app_fee_minor,merchant_fee_minor,stampduty_minor,refund_minor,chargeback_minor,net_minor,disburse_reference,destination,raw_data,accounting_status,imported_by,imported_by_email)
      VALUES (${settlement.id},${transactionDate},${processedDate},${status},${settlement.currency},${gross},${appFee},${merchantFee},${stampDuty},${refund},${chargeback},${net},${settlement.disburse_ref ?? null},${destination},${JSON.stringify(settlement)}::jsonb,${canPost ? "ready" : "needs_review"},${actor?.id ?? null},${actor?.email ?? "system"})
      ON CONFLICT(settlement_id) DO UPDATE SET transaction_date=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.transaction_date ELSE accounting_flutterwave_settlements.transaction_date END,
        processed_date=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.processed_date ELSE accounting_flutterwave_settlements.processed_date END,
        status=EXCLUDED.status,destination=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.destination ELSE accounting_flutterwave_settlements.destination END,
        gross_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.gross_minor ELSE accounting_flutterwave_settlements.gross_minor END,
        app_fee_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.app_fee_minor ELSE accounting_flutterwave_settlements.app_fee_minor END,
        merchant_fee_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.merchant_fee_minor ELSE accounting_flutterwave_settlements.merchant_fee_minor END,
        stampduty_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.stampduty_minor ELSE accounting_flutterwave_settlements.stampduty_minor END,
        refund_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.refund_minor ELSE accounting_flutterwave_settlements.refund_minor END,
        chargeback_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.chargeback_minor ELSE accounting_flutterwave_settlements.chargeback_minor END,
        net_minor=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.net_minor ELSE accounting_flutterwave_settlements.net_minor END,
        disburse_reference=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.disburse_reference ELSE accounting_flutterwave_settlements.disburse_reference END,
        raw_data=EXCLUDED.raw_data,accounting_status=CASE WHEN accounting_flutterwave_settlements.journal_id IS NULL THEN EXCLUDED.accounting_status ELSE accounting_flutterwave_settlements.accounting_status END
      RETURNING settlement_id,journal_id,(xmax=0) AS inserted`;
    const inserted = Boolean(rows[0]?.inserted);
    if (inserted) imported++;
    if (!canPost) { needsReview++; continue; }
    const sourceId = String(settlement.id);
    const journal = await postJournal({
      sourceType: "flutterwave_settlement",
      sourceId,
      description: `Flutterwave settlement ${settlement.disburse_ref || settlement.id}`,
      occurredAt: new Date(`${processedDate ?? transactionDate}T12:00:00Z`),
      actorId: actor?.id,
      actorEmail: actor?.email,
      lines: [
        { accountCode: destination === "wallet" ? "1050" : "1020", debitMinor: net, description: destination === "wallet" ? "Flutterwave net settlement received in payout wallet" : "Flutterwave net settlement deposited to operating bank" },
        ...(fees !== BigInt(0) ? [{ accountCode: "5020", debitMinor: fees.toString(), description: "Flutterwave collection and stamp-duty fees" }] : []),
        { accountCode: "1010", creditMinor: gross, description: "Clear gross verified Flutterwave collections" },
      ],
    });
    const rowDate = processedDate ?? transactionDate;
    const description = `Flutterwave settlement ${settlement.disburse_ref || settlement.id}`;
    const reference = String(settlement.disburse_ref || settlement.id);
    const importKey = accountingImportKey({ accountCode: "1020", date: rowDate, description, reference, debitMinor: "0", creditMinor: net });
    if (destination === "bank") await sql`INSERT INTO accounting_bank_statement_lines(account_code,transaction_date,description,reference,debit_minor,credit_minor,import_key,imported_by,imported_by_email)
      VALUES ('1020',${rowDate},${description},${reference},0,${net},${importKey},${actor?.id ?? null},${actor?.email ?? "system"}) ON CONFLICT(import_key) DO NOTHING`;
    await sql`UPDATE accounting_flutterwave_settlements SET accounting_status='posted',journal_id=${Number(journal.id)} WHERE settlement_id=${settlement.id}`;
    if (!journal.duplicate) journalsPosted++;
  }
  await logAdminAction({ action: "accounting.flutterwave_settlements_imported", entityType: "flutterwave_settlements", after: { fetched: settlements.length, imported, journalsPosted, needsReview, from, to, page } }, actor);
  return NextResponse.json({ ok: true, fetched: settlements.length, imported, journalsPosted, needsReview });
}
