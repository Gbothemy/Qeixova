import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { getAdminContext, logAdminAction } from "@/lib/adminPlatform";
import { ensureAccountingControls } from "@/lib/accountingControls";
import { postJournal } from "@/lib/accountingLedger";
import { createFlutterwaveRefund, getFlutterwaveRefund } from "@/lib/flutterwave";
import { sql } from "@/lib/db";

function toMinor(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ""));
  return match ? (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString() : null;
}

export async function GET(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const [sources, refunds] = await Promise.all([
    sql`SELECT t.id,t.business_id,b.name AS business_name,t.amount,t.reference,t.metadata->>'flutterwaveId' AS provider_transaction_id,t.metadata->>'flutterwaveAmount' AS amount_naira,t.created_at
      FROM business_transactions t JOIN businesses b ON b.id=t.business_id
      WHERE t.provider='flutterwave' AND t.type='credit' AND t.status='completed' AND NULLIF(t.metadata->>'flutterwaveId','') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM accounting_flutterwave_refunds r WHERE r.source_business_transaction_id=t.id)
      ORDER BY t.created_at DESC LIMIT 250`,
    sql`SELECT r.*,b.name AS business_name FROM accounting_flutterwave_refunds r JOIN businesses b ON b.id=r.business_id ORDER BY r.created_at DESC,r.id DESC LIMIT 250`,
  ]);
  return NextResponse.json({ sources, refunds, currency: "NGN", amountUnit: "kobo" });
}

export async function POST(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const actor = await getAdminContext();
  if (!actor?.id) return NextResponse.json({ error: "Refund requests require an individual Finance administrator." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const sourceId = Number(body.sourceTransactionId);
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0 || !reason) return NextResponse.json({ error: "Select a verified Flutterwave funding transaction and enter the refund reason." }, { status: 400 });
  const sourceRows = await sql`SELECT id,business_id,amount,status,reference,metadata,created_at FROM business_transactions WHERE id=${sourceId} AND provider='flutterwave' AND type='credit' AND status='completed' LIMIT 1`;
  const source = sourceRows[0];
  if (!source) return NextResponse.json({ error: "Only completed Flutterwave wallet funding can be refunded through this workflow." }, { status: 404 });
  const metadata = source.metadata as Record<string, unknown> | null;
  const providerTransactionId = Number(metadata?.flutterwaveId);
  const amountNaira = String(metadata?.flutterwaveAmount ?? "");
  const amountMinor = toMinor(amountNaira);
  const amountQlt = BigInt(String(source.amount));
  if (!Number.isSafeInteger(providerTransactionId) || providerTransactionId <= 0 || !amountMinor || BigInt(amountMinor) < BigInt(10000) || amountQlt <= BigInt(0)) {
    return NextResponse.json({ error: "The verified provider transaction is missing a usable full-refund amount or is below Flutterwave's NGN 100 minimum." }, { status: 409 });
  }
  const journal = await sql`SELECT id FROM accounting_journals WHERE source_type='flutterwave_business_funding' AND source_id=${String(source.id)} LIMIT 1`;
  if (!journal[0]) return NextResponse.json({ error: "This funding transaction has no posted NGN source journal, so it cannot be refunded through accounting yet." }, { status: 409 });
  const reference = `QX-RF-${Number(source.id)}-1`;
  const inserted = await sql`INSERT INTO accounting_flutterwave_refunds(source_business_transaction_id,business_id,provider_transaction_id,provider_reference,amount_minor,amount_qlt,reason,status,created_by,created_by_email)
    VALUES (${Number(source.id)},${Number(source.business_id)},${providerTransactionId},${reference},${amountMinor},${amountQlt.toString()},${reason},'reserving',${actor.id},${actor.email ?? "system"})
    ON CONFLICT(source_business_transaction_id) DO NOTHING RETURNING id`;
  if (!inserted[0]) return NextResponse.json({ error: "A refund request already exists for this original payment." }, { status: 409 });
  const refundId = Number(inserted[0].id);
  const reserved = await sql`WITH debit AS (
      UPDATE businesses SET balance=balance-${amountQlt.toString()} WHERE id=${Number(source.business_id)} AND balance>=${amountQlt.toString()} RETURNING id
    ) UPDATE accounting_flutterwave_refunds SET status='pending_approval',wallet_reserved=TRUE,updated_at=NOW()
      WHERE id=${refundId} AND status='reserving' AND EXISTS(SELECT 1 FROM debit) RETURNING id`;
  if (!reserved[0]) {
    await sql`DELETE FROM accounting_flutterwave_refunds WHERE id=${refundId} AND status='reserving'`;
    return NextResponse.json({ error: "The business wallet does not have enough available QLT to reserve a full cash refund." }, { status: 409 });
  }
  await logAdminAction({ action: "accounting.flutterwave_refund_requested", entityType: "flutterwave_refund", entityId: refundId, after: { sourceTransactionId: source.id, amountMinor, amountQlt: amountQlt.toString(), reference }, reason }, actor);
  return NextResponse.json({ ok: true, id: refundId, status: "pending_approval", reference, message: "Full cash refund reserved and submitted for a different Finance administrator's approval." }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingControls();
  const actor = await getAdminContext();
  if (!actor?.id) return NextResponse.json({ error: "Refund actions require an individual Finance administrator." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id);
  const action = String(body.action ?? "");
  const rows = await sql`SELECT * FROM accounting_flutterwave_refunds WHERE id=${id} LIMIT 1`;
  const refund = rows[0];
  if (!refund) return NextResponse.json({ error: "Refund request not found." }, { status: 404 });
  if (action === "retry") {
    if (refund.status !== "failed") return NextResponse.json({ error: "Only a provider-confirmed failed refund can be retried." }, { status: 409 });
    const nextAttempt = Number(refund.attempt) + 1;
    const newReference = `QX-RF-${Number(refund.source_business_transaction_id)}-${nextAttempt}`;
    const lock = await sql`UPDATE accounting_flutterwave_refunds SET status='reserving' WHERE id=${id} AND status='failed' RETURNING business_id,amount_qlt`;
    if (!lock[0]) return NextResponse.json({ error: "Another administrator changed the refund." }, { status: 409 });
    const retried = await sql`WITH debit AS (
        UPDATE businesses SET balance=balance-${String(lock[0].amount_qlt)} WHERE id=${Number(lock[0].business_id)} AND balance>=${String(lock[0].amount_qlt)} RETURNING id
      ) UPDATE accounting_flutterwave_refunds SET status='pending_approval',attempt=${nextAttempt},provider_reference=${newReference},provider_refund_id=NULL,provider_status=NULL,provider_flw_ref=NULL,journal_id=NULL,
        created_by=${actor.id},created_by_email=${actor.email ?? "system"},approved_by=NULL,approved_by_email=NULL,wallet_reserved=TRUE,updated_at=NOW()
        WHERE id=${id} AND status='reserving' AND EXISTS(SELECT 1 FROM debit) RETURNING id`;
    if (!retried[0]) {
      await sql`UPDATE accounting_flutterwave_refunds SET status='failed',updated_at=NOW() WHERE id=${id} AND status='reserving'`;
      return NextResponse.json({ error: "Business wallet could not reserve the refund amount." }, { status: 409 });
    }
    await logAdminAction({ action: "accounting.flutterwave_refund_retry_requested", entityType: "flutterwave_refund", entityId: id, after: { attempt: nextAttempt, reference: newReference }, reason: "Retry after provider-confirmed failure" }, actor);
    return NextResponse.json({ ok: true, status: "pending_approval", message: "Refund amount reserved again. A different Finance administrator must approve this retry." }, { status: 202 });
  }
  if (action === "approve") {
    if (refund.status !== "pending_approval") return NextResponse.json({ error: "Only a pending refund request can be approved." }, { status: 409 });
    if (Number(refund.created_by) === actor.id) return NextResponse.json({ error: "A different administrator must approve this refund." }, { status: 403 });
    const locked = await sql`UPDATE accounting_flutterwave_refunds SET status='submitting',approved_by=${actor.id},approved_by_email=${actor.email ?? "system"},updated_at=NOW() WHERE id=${id} AND status='pending_approval' RETURNING id`;
    if (!locked[0]) return NextResponse.json({ error: "Refund approval state changed. Reload the page." }, { status: 409 });
    try {
      const providerResult = await createFlutterwaveRefund({ transactionId: Number(refund.provider_transaction_id), comments: `${refund.provider_reference}: ${String(refund.reason).slice(0,350)}` });
      await sql`UPDATE accounting_flutterwave_refunds SET provider_refund_id=${providerResult.id},provider_status=${providerResult.status},provider_flw_ref=${providerResult.flw_ref},status='provider_pending',updated_at=NOW() WHERE id=${id} AND status='submitting'`;
      const posted = await postJournal({ sourceType: "flutterwave_business_refund", sourceId: `${id}:${refund.attempt}`, description: `Flutterwave cash refund ${refund.provider_reference}`, occurredAt: new Date(), actorId: actor.id, actorEmail: actor.email, lines: [
        { accountCode: "2010", debitMinor: String(refund.amount_minor), description: "Release refunded business campaign-funding liability" },
        { accountCode: "1010", creditMinor: String(refund.amount_minor), description: `Flutterwave refund initiated against ${refund.provider_transaction_id}` },
      ] });
      await sql`UPDATE accounting_flutterwave_refunds SET journal_id=${Number(posted.id)} WHERE id=${id}`;
      await logAdminAction({ action: "accounting.flutterwave_refund_submitted", entityType: "flutterwave_refund", entityId: id, after: { providerRefundId: providerResult.id, providerStatus: providerResult.status, providerReference: providerResult.flw_ref } }, actor);
      return NextResponse.json({ ok: true, status: "provider_pending", message: "Flutterwave accepted the refund request. Its completed status can still mean customer disbursement is pending; check the final status before closing." });
    } catch (error) {
      await sql`UPDATE accounting_flutterwave_refunds SET status='provider_unknown',updated_at=NOW() WHERE id=${id} AND status='submitting'`;
      return NextResponse.json({ error: "Flutterwave refund result is uncertain. Check the refund in Flutterwave before taking any further action; this request is locked against duplicate submission.", detail: error instanceof Error ? error.message : "Provider error" }, { status: 202 });
    }
  }
  if (action !== "sync") return NextResponse.json({ error: "Unknown refund action." }, { status: 400 });
  if (!["provider_pending", "provider_unknown"].includes(String(refund.status))) return NextResponse.json({ error: "This refund is not awaiting provider verification." }, { status: 409 });
  const suppliedId = Number(body.providerRefundId);
  const providerRefundId = refund.provider_refund_id ? Number(refund.provider_refund_id) : suppliedId;
  if (!Number.isSafeInteger(providerRefundId) || providerRefundId <= 0) return NextResponse.json({ error: "Enter the refund ID from Flutterwave's dashboard to recover this uncertain provider response." }, { status: 400 });
  const providerRefund = await getFlutterwaveRefund(providerRefundId);
  if (Number(providerRefund?.transaction_id ?? providerRefund?.tx_id) !== Number(refund.provider_transaction_id)) return NextResponse.json({ error: "That Flutterwave refund ID does not belong to the original payment." }, { status: 409 });
  if (BigInt(toMinor(providerRefund?.amount_refunded) ?? "0") !== BigInt(refund.amount_minor)) return NextResponse.json({ error: "Flutterwave refund amount does not match the reserved full refund." }, { status: 409 });
  const providerStatus = String(providerRefund?.status ?? "unknown").toLowerCase();
  await sql`UPDATE accounting_flutterwave_refunds SET provider_refund_id=${providerRefundId},provider_flw_ref=${providerRefund?.flw_ref ?? null},provider_status=${providerStatus} WHERE id=${id} AND status IN ('provider_pending','provider_unknown')`;
  const refundJournal = await postJournal({ sourceType: "flutterwave_business_refund", sourceId: `${id}:${refund.attempt}`, description: `Flutterwave cash refund ${refund.provider_reference}`, occurredAt: new Date(), actorId: actor.id, actorEmail: actor.email, lines: [
    { accountCode: "2010", debitMinor: String(refund.amount_minor), description: "Release refunded business campaign-funding liability" },
    { accountCode: "1010", creditMinor: String(refund.amount_minor), description: `Flutterwave refund against ${refund.provider_transaction_id}` },
  ] });
  await sql`UPDATE accounting_flutterwave_refunds SET status='provider_pending',journal_id=${Number(refundJournal.id)},updated_at=NOW() WHERE id=${id} AND status IN ('provider_pending','provider_unknown')`;
  const finalSuccess = ["completed-bank-transfer", "completed-momo", "completed-mpgs", "completedmpgs", "completed-preauth"].includes(providerStatus);
  const finalFailure = ["failed", "rejected", "cancelled"].includes(providerStatus);
  if (finalSuccess) {
    await sql`UPDATE accounting_flutterwave_refunds SET status='completed',provider_status=${providerStatus},wallet_reserved=FALSE,updated_at=NOW() WHERE id=${id} AND status='provider_pending'`;
  } else if (finalFailure) {
    await postJournal({ sourceType: "flutterwave_business_refund_reversal", sourceId: `${id}:${refund.attempt}`, description: `Reverse failed Flutterwave cash refund ${refund.provider_reference}`, occurredAt: new Date(), actorId: actor.id, actorEmail: actor.email, reversesJournalId: refundJournal.id, lines: [
      { accountCode: "1010", debitMinor: String(refund.amount_minor), description: "Restore processor clearing for failed refund" },
      { accountCode: "2010", creditMinor: String(refund.amount_minor), description: "Restore business campaign-funding liability" },
    ] });
    await sql`WITH failed AS (
      UPDATE accounting_flutterwave_refunds SET status='failed',provider_status=${providerStatus},wallet_reserved=FALSE,updated_at=NOW() WHERE id=${id} AND status='provider_pending' RETURNING business_id,amount_qlt
    ) UPDATE businesses b SET balance=b.balance+failed.amount_qlt FROM failed WHERE b.id=failed.business_id`;
  } else {
    await sql`UPDATE accounting_flutterwave_refunds SET provider_status=${providerStatus},updated_at=NOW() WHERE id=${id} AND status IN ('provider_pending','provider_unknown')`;
  }
  await logAdminAction({ action: "accounting.flutterwave_refund_status_checked", entityType: "flutterwave_refund", entityId: id, after: { providerRefundId, providerStatus, finalSuccess, finalFailure } }, actor);
  return NextResponse.json({ ok: true, providerStatus, status: finalSuccess ? "completed" : finalFailure ? "failed" : "provider_pending", message: finalSuccess ? "Flutterwave confirms the refund was disbursed." : finalFailure ? "Flutterwave reports refund failure. The business QLT reservation has been restored." : "Refund is still processing. Flutterwave's generic completed state is not proof of recipient disbursement." });
}
