import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { sql } from "@/lib/db";
import { ensureAdminPlatformTables, getAdminContext, logAdminAction } from "@/lib/adminPlatform";
import { recordContributorPayout } from "@/lib/accountingLedger";
import { QLT_PER_NAIRA } from "@/lib/currency";
import { createFlutterwaveTransfer, findFlutterwaveTransfer, getFlutterwaveBanks, getFlutterwaveTransfer, resolveFlutterwaveAccount } from "@/lib/flutterwave";

function minorNaira(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? "0"));
  return match ? (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString() : "0";
}
function nairaFromMinor(value: unknown) {
  const minor = BigInt(String(value ?? "0"));
  return `${minor / BigInt(100)}.${String(minor % BigInt(100)).padStart(2, "0")}`;
}

export async function GET(req: NextRequest) {
  if (!await checkAdminAuth(req,"withdrawals.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");

  const withdrawals = status
    ? await sql`
        SELECT t.id, t.amount, t.label, t.status, t.created_at,
          u.full_name AS user_name, u.email
        FROM transactions t
        JOIN users u ON u.id = t.user_id
        WHERE t.type = 'debit' AND t.status = ${status}
        ORDER BY t.created_at DESC
        LIMIT 100
      `
    : await sql`
        SELECT t.id, t.amount, t.label, t.status, t.created_at,
          u.full_name AS user_name, u.email
        FROM transactions t
        JOIN users u ON u.id = t.user_id
        WHERE t.type = 'debit'
        ORDER BY t.created_at DESC
        LIMIT 100
      `;

  await ensureAdminPlatformTables();
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS paid_amount_naira NUMERIC(14,2)`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS payment_confirmed_by INTEGER`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS payment_confirmed_at TIMESTAMPTZ`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS flutterwave_transfer_id BIGINT`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS flutterwave_status TEXT`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS flutterwave_fee_minor BIGINT`;
  await sql`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS withdrawal_restored_at TIMESTAMPTZ`;
  const reconciliation=await sql`SELECT * FROM payout_reconciliation WHERE transaction_id=ANY(${withdrawals.map(row=>Number(row.id))})`;
  return NextResponse.json({ withdrawals: withdrawals.map(row=>({...row,reconciliation:reconciliation.find(item=>Number(item.transaction_id)===Number(row.id))??null})) });
}

export async function PATCH(req: NextRequest) {
  if (!await checkAdminAuth(req,"withdrawals.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, action, providerReference, financeNote, recipientVerified, paymentConfirmed } = await req.json();
  if (!id || !action) return NextResponse.json({ error: "id and action required" }, { status: 400 });

  const actor=await getAdminContext();
  const before=await sql`SELECT id,user_id,amount,status,label FROM transactions WHERE id=${id} AND type='debit'`;
  if (!before[0]) return NextResponse.json({ error: "Withdrawal not found." }, { status: 404 });
  await ensureAdminPlatformTables();
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS paid_amount_naira NUMERIC(14,2)`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS payment_confirmed_by INTEGER`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS payment_confirmed_at TIMESTAMPTZ`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS flutterwave_transfer_id BIGINT`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS flutterwave_status TEXT`;
  await sql`ALTER TABLE payout_reconciliation ADD COLUMN IF NOT EXISTS flutterwave_fee_minor BIGINT`;
  await sql`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS withdrawal_restored_at TIMESTAMPTZ`;
  if (action === "flutterwave" || action === "sync_flutterwave") {
    if (!actor?.id) return NextResponse.json({ error: "Flutterwave payouts require an individual administrator account." }, { status: 403 });
    if (!['pending','processing','failed'].includes(String(before[0].status))) return NextResponse.json({ error: "Only pending, processing, or provider-failed withdrawals can be checked through Flutterwave." }, { status: 409 });
    const amountQlt = BigInt(String(before[0].amount));
    if (amountQlt % BigInt(QLT_PER_NAIRA) !== BigInt(0)) return NextResponse.json({ error: "This QLT amount does not convert to whole NGN. Review the withdrawal amount before provider payout." }, { status: 409 });
    const rows = await sql`SELECT u.full_name,u.email,u.country,t.label,r.flutterwave_transfer_id,r.provider_reference,r.flutterwave_status,r.reconciliation_status,r.first_approved_by,r.second_approved_by
      FROM transactions t JOIN users u ON u.id=t.user_id LEFT JOIN payout_reconciliation r ON r.transaction_id=t.id WHERE t.id=${Number(id)} LIMIT 1`;
    const payout = rows[0];
    if (!payout) return NextResponse.json({ error: "Withdrawal details were not found." }, { status: 404 });
    if (payout.reconciliation_status === "flutterwave_rejected") return NextResponse.json({ error: "This failed transfer was rejected and its QLT was restored. It cannot be marked paid from this payout attempt." }, { status: 409 });
    const existingTransferId = payout.flutterwave_transfer_id ? Number(payout.flutterwave_transfer_id) : null;
    let transfer;
    const reference = `QX-WD-${Number(id)}`;
    if (action === "sync_flutterwave") {
      if (existingTransferId) transfer = await getFlutterwaveTransfer(existingTransferId);
      else if (payout.provider_reference === reference) transfer = await findFlutterwaveTransfer(reference);
      if (!transfer) return NextResponse.json({ error: "Flutterwave has no transfer with the reserved reference yet. Verify the provider dashboard before any manual retry.", reference }, { status: 409 });
    } else if (existingTransferId) {
      // Never create a second transfer for the same withdrawal. Continue by querying the recorded provider transfer.
      transfer = await getFlutterwaveTransfer(existingTransferId);
    } else if (payout.provider_reference === reference) {
      // Recover safely from a lost provider response using the unique merchant reference.
      transfer = await findFlutterwaveTransfer(reference);
      if (!transfer) return NextResponse.json({ error: "Flutterwave has no transfer with the reserved reference yet. Verify the provider dashboard before any manual retry.", reference }, { status: 409 });
    } else {
      const thresholdRows = await sql`SELECT value FROM system_config WHERE key='dual_approval_withdrawal_qlt'`;
      const threshold = Number(thresholdRows[0]?.value ?? 1000000);
      if (Number(amountQlt) >= threshold) {
        if (!payout.first_approved_by) {
          await sql`INSERT INTO payout_reconciliation(transaction_id,reconciliation_status,finance_note,first_approved_by,updated_at)
            VALUES (${Number(id)},'awaiting_second_approval',${String(financeNote ?? "")},${actor.id},NOW())
            ON CONFLICT(transaction_id) DO UPDATE SET reconciliation_status='awaiting_second_approval',finance_note=EXCLUDED.finance_note,first_approved_by=EXCLUDED.first_approved_by,updated_at=NOW()`;
          await logAdminAction({ action: "withdrawal.flutterwave_first_approval", entityType: "withdrawal", entityId: id, before: before[0], after: { amountQlt: amountQlt.toString() }, reason: financeNote }, actor);
          return NextResponse.json({ ok: true, pendingSecondApproval: true, message: "First approval recorded. A different Finance or Super Admin must authorize the Flutterwave transfer." }, { status: 202 });
        }
        if (Number(payout.first_approved_by) === actor.id) return NextResponse.json({ error: "A different administrator must authorize this payout." }, { status: 409 });
        if (payout.reconciliation_status !== "awaiting_second_approval" || payout.second_approved_by) return NextResponse.json({ error: "Payout approval state has changed. Reload the queue." }, { status: 409 });
        await sql`UPDATE payout_reconciliation SET second_approved_by=${actor.id},updated_at=NOW() WHERE transaction_id=${Number(id)} AND reconciliation_status='awaiting_second_approval' AND second_approved_by IS NULL`;
      }
      const label = String(payout.label ?? "").replace(/^Withdrawal to /, "");
      const [bankName = "", accountPart = "", namePart = ""] = label.split("|").map((part) => part.trim());
      const accountNumber = accountPart.replace(/^Acct:\s*/i, "").replace(/\s/g, "");
      const accountName = namePart.replace(/^Name:\s*/i, "").trim();
      if (!bankName || !/^\d{8,20}$/.test(accountNumber) || !accountName) return NextResponse.json({ error: "This request has no complete saved bank account. Ask the contributor to update their payout details." }, { status: 409 });
      const banks = await getFlutterwaveBanks("NG");
      const normalize = (value: string) => value.toLowerCase().replace(/\b(bank|plc|limited|ltd|nigeria|of)\b/g, "").replace(/[^a-z0-9]/g, "");
      const matchedBank = banks.find((bank) => bank.code && normalize(String(bank.name ?? "")) === normalize(bankName));
      if (!matchedBank?.code) return NextResponse.json({ error: `Could not match ${bankName} to a Flutterwave Nigeria bank code. Update the saved bank name to match Flutterwave's bank list.` }, { status: 409 });
      const resolved = await resolveFlutterwaveAccount(accountNumber, String(matchedBank.code));
      const resolvedName = String(resolved?.account_name ?? "").trim();
      if (!resolvedName || normalize(resolvedName) !== normalize(accountName)) return NextResponse.json({ error: "Flutterwave account-name verification did not match the contributor's saved recipient name. No transfer was sent." }, { status: 409 });
      const amountNaira = Number(amountQlt / BigInt(QLT_PER_NAIRA));
      // Persist the deterministic reference before dispatch. A retry always queries the provider instead of generating another payout.
      await sql`INSERT INTO payout_reconciliation(transaction_id,provider_reference,recipient_verified,reconciliation_status,finance_note,updated_at)
        VALUES (${Number(id)},${reference},TRUE,'flutterwave_submitting',${String(financeNote ?? "")},NOW())
        ON CONFLICT(transaction_id) DO UPDATE SET provider_reference=EXCLUDED.provider_reference,recipient_verified=TRUE,reconciliation_status='flutterwave_submitting',finance_note=EXCLUDED.finance_note,updated_at=NOW()`;
      try {
        transfer = await createFlutterwaveTransfer({ accountBank: String(matchedBank.code), accountNumber, amountNaira, beneficiaryName: resolvedName, reference, narration: `Qeixova contributor withdrawal ${id}` });
      } catch (error) {
        // Keep the reference reserved. Flutterwave V3 uses the unique reference to reject a duplicate request if the first response timed out.
        await sql`UPDATE payout_reconciliation SET reconciliation_status='flutterwave_unknown',finance_note=${String(error instanceof Error ? error.message : "Provider response unknown").slice(0,500)},updated_at=NOW() WHERE transaction_id=${Number(id)} AND reconciliation_status='flutterwave_submitting'`;
        return NextResponse.json({ error: "Flutterwave payout result is uncertain. Check this transfer in Flutterwave before retrying; no second transfer will be submitted.", reference }, { status: 202 });
      }
      await sql`UPDATE payout_reconciliation SET flutterwave_transfer_id=${transfer.id},flutterwave_status=${transfer.status},flutterwave_fee_minor=${minorNaira(transfer.fee ?? 0)},reconciliation_status='flutterwave_pending',paid_amount_naira=${amountNaira},updated_at=NOW() WHERE transaction_id=${Number(id)}`;
    }
    if (transfer?.id) await sql`UPDATE payout_reconciliation SET flutterwave_transfer_id=${transfer.id},provider_reference=${transfer.reference},flutterwave_status=${transfer.status},flutterwave_fee_minor=${minorNaira(transfer.fee ?? 0)},updated_at=NOW() WHERE transaction_id=${Number(id)}`;
    const providerStatus = String(transfer?.status ?? "").toUpperCase();
    await sql`UPDATE payout_reconciliation SET flutterwave_status=${providerStatus},updated_at=NOW() WHERE transaction_id=${Number(id)}`;
    if (["SUCCESSFUL", "SUCCESS", "COMPLETED"].includes(providerStatus)) {
      await recordContributorPayout({ transactionId: Number(id), contributorId: Number(before[0].user_id), amountQlt: String(before[0].amount), providerReference: String(transfer?.reference ?? payout.provider_reference), providerFeeNaira: String(transfer?.fee ?? 0), cashAccountCode: "1050", occurredAt: new Date(), actorId: actor.id, actorEmail: actor.email });
      await sql`UPDATE transactions SET status='completed' WHERE id=${Number(id)} AND type='debit' AND withdrawal_restored_at IS NULL AND status IN ('pending','processing','failed')`;
      await sql`UPDATE payout_reconciliation SET reconciliation_status='reconciled',payment_confirmed_by=${actor.id},payment_confirmed_at=NOW(),updated_at=NOW() WHERE transaction_id=${Number(id)}`;
      await logAdminAction({ action: "withdrawal.flutterwave_completed", entityType: "withdrawal", entityId: id, before: before[0], after: { providerReference: transfer?.reference, transferId: transfer?.id, providerStatus } }, actor);
      return NextResponse.json({ ok: true, message: "Flutterwave confirmed the payout as successful.", providerStatus });
    }
    if (["FAILED", "REVERSED"].includes(providerStatus)) {
      await sql`UPDATE payout_reconciliation SET reconciliation_status='flutterwave_failed',updated_at=NOW() WHERE transaction_id=${Number(id)}`;
      await sql`UPDATE transactions SET status='failed' WHERE id=${Number(id)} AND type='debit' AND status IN ('pending','processing')`;
      await logAdminAction({ action: "withdrawal.flutterwave_failed", entityType: "withdrawal", entityId: id, before: before[0], after: { providerReference: transfer?.reference, providerStatus } }, actor);
      return NextResponse.json({ ok: true, message: "Flutterwave reports that the transfer failed. Reject the withdrawal to restore the reserved QLT, or investigate before taking action.", providerStatus });
    }
    await sql`UPDATE payout_reconciliation SET reconciliation_status='flutterwave_pending',updated_at=NOW() WHERE transaction_id=${Number(id)}`;
    await sql`UPDATE transactions SET status='processing' WHERE id=${Number(id)} AND type='debit' AND status='pending'`;
    await logAdminAction({ action: "withdrawal.flutterwave_pending", entityType: "withdrawal", entityId: id, before: before[0], after: { providerReference: transfer?.reference, transferId: transfer?.id, providerStatus } }, actor);
    return NextResponse.json({ ok: true, message: "Flutterwave transfer is still processing. Check status again before marking it paid.", providerStatus });
  }
  if(action==="approve"&&providerReference){
    if (!['pending','processing'].includes(String(before[0].status))) return NextResponse.json({error:"Only pending or processing withdrawals can be manually confirmed as paid."},{status:409});
    const automated=await sql`SELECT reconciliation_status FROM payout_reconciliation WHERE transaction_id=${Number(id)} AND reconciliation_status IN ('flutterwave_submitting','flutterwave_unknown','flutterwave_pending') LIMIT 1`;
    if(automated[0])return NextResponse.json({error:"This withdrawal has a submitted or uncertain Flutterwave transfer. Check its provider status before using manual confirmation."},{status:409});
    const duplicateReference=await sql`SELECT transaction_id FROM payout_reconciliation WHERE provider_reference=${String(providerReference)} AND transaction_id<>${Number(id)} AND reconciliation_status='reconciled' LIMIT 1`;
    if(duplicateReference[0])return NextResponse.json({error:"That provider reference is already reconciled to another withdrawal."},{status:409});
  }
  if (action === "approve" && before[0].status === "completed") {
    const existing = await sql`SELECT provider_reference,flutterwave_fee_minor,flutterwave_transfer_id FROM payout_reconciliation WHERE transaction_id=${Number(id)} AND reconciliation_status='reconciled' LIMIT 1`;
    if (!existing[0]?.provider_reference) return NextResponse.json({ error: "Completed withdrawal has no recorded provider confirmation." }, { status: 409 });
    await recordContributorPayout({ transactionId: Number(id), contributorId: Number(before[0].user_id), amountQlt: String(before[0].amount), providerReference: String(existing[0].provider_reference), providerFeeNaira: nairaFromMinor(existing[0].flutterwave_fee_minor), cashAccountCode: existing[0].flutterwave_transfer_id ? "1050" : "1020", actorId: actor?.id, actorEmail: actor?.email });
    return NextResponse.json({ ok: true, duplicate: true, message: "Payout journal is reconciled." });
  }
  if (action === "approve") {
    if(!providerReference||!recipientVerified||paymentConfirmed !== true) return NextResponse.json({error:"Confirm the provider shows a successful payment, verify the recipient, and provide its reference."},{status:400});
    const thresholdRows=await sql`SELECT value FROM system_config WHERE key='dual_approval_withdrawal_qlt'`;
    const dualApprovalThreshold=Number(thresholdRows[0]?.value??1000000);
    if(Number(before[0]?.amount)>=dualApprovalThreshold){
      if(!actor?.id)return NextResponse.json({error:"High-value payouts require an individual administrator account"},{status:403});
      const reviews=await sql`SELECT first_approved_by,second_approved_by FROM payout_reconciliation WHERE transaction_id=${Number(id)}`;
      if(!reviews[0]?.first_approved_by){
        await sql`INSERT INTO payout_reconciliation(transaction_id,provider_reference,recipient_verified,reconciliation_status,finance_note,first_approved_by) VALUES (${Number(id)},${String(providerReference)},TRUE,'awaiting_second_approval',${String(financeNote??"")},${actor.id}) ON CONFLICT(transaction_id) DO UPDATE SET provider_reference=EXCLUDED.provider_reference,recipient_verified=TRUE,reconciliation_status='awaiting_second_approval',finance_note=EXCLUDED.finance_note,first_approved_by=EXCLUDED.first_approved_by,updated_at=NOW()`;
        await logAdminAction({action:"withdrawal.first_approval",entityType:"withdrawal",entityId:id,before:before[0],after:{providerReference},reason:financeNote},actor);
        return NextResponse.json({ok:true,pendingSecondApproval:true,message:"First approval recorded. A different Finance or Super Admin must provide the second approval."},{status:202});
      }
      if(Number(reviews[0].first_approved_by)===actor.id)return NextResponse.json({error:"A different administrator must provide the second approval"},{status:409});
      await sql`UPDATE payout_reconciliation SET second_approved_by=${actor.id},updated_at=NOW() WHERE transaction_id=${Number(id)}`;
    }
    await sql`UPDATE transactions SET status = 'completed' WHERE id = ${id} AND type = 'debit' AND status IN ('pending','processing','completed')`;
    const paidQlt = BigInt(String(before[0].amount));
    const paidNaira = `${paidQlt / BigInt(QLT_PER_NAIRA)}.${String((paidQlt % BigInt(QLT_PER_NAIRA)) * BigInt(100) / BigInt(QLT_PER_NAIRA)).padStart(2, "0")}`;
    await sql`INSERT INTO payout_reconciliation(transaction_id,provider_reference,recipient_verified,reconciliation_status,finance_note,first_approved_by,paid_amount_naira,payment_confirmed_by,payment_confirmed_at) VALUES (${Number(id)},${String(providerReference)},TRUE,'reconciled',${String(financeNote??"")},${actor?.id??null},${paidNaira},${actor?.id??null},NOW()) ON CONFLICT(transaction_id) DO UPDATE SET provider_reference=EXCLUDED.provider_reference,recipient_verified=TRUE,reconciliation_status='reconciled',finance_note=EXCLUDED.finance_note,paid_amount_naira=EXCLUDED.paid_amount_naira,payment_confirmed_by=EXCLUDED.payment_confirmed_by,payment_confirmed_at=EXCLUDED.payment_confirmed_at,updated_at=NOW()`;
    await recordContributorPayout({ transactionId: Number(id), contributorId: Number(before[0].user_id), amountQlt: String(before[0].amount), providerReference: String(providerReference), occurredAt: new Date(), actorId: actor?.id, actorEmail: actor?.email });
  } else if (action === "processing") {
    await sql`UPDATE transactions SET status = 'processing' WHERE id = ${id} AND type = 'debit' AND status = 'pending'`;
  } else if (action === "reject") {
    const payoutEvidence=await sql`SELECT reconciliation_status FROM payout_reconciliation WHERE transaction_id=${Number(id)} AND reconciliation_status IN ('awaiting_second_approval','reconciled','flutterwave_submitting','flutterwave_unknown','flutterwave_pending','flutterwave_rejected') LIMIT 1`;
    if(payoutEvidence[0])return NextResponse.json({error:"This withdrawal has recorded payment confirmation, an uncertain provider result, or an in-flight transfer; it cannot be rejected or automatically restored."},{status:409});
    const refunded = await sql`
      WITH failed AS (
        UPDATE transactions SET status='failed',withdrawal_restored_at=NOW()
        WHERE id=${id} AND type='debit' AND withdrawal_restored_at IS NULL AND status IN ('pending','processing','failed')
        RETURNING id,user_id,amount
      ), restored AS (
        UPDATE users u SET balance=u.balance+failed.amount
        FROM failed WHERE u.id=failed.user_id
        RETURNING failed.id,failed.user_id,failed.amount
      ), refund_row AS (
        INSERT INTO transactions(user_id,type,amount,label,status)
        SELECT user_id,'credit',amount,'Withdrawal Refund','completed' FROM restored
        RETURNING id
      ) SELECT restored.id FROM restored JOIN refund_row ON TRUE
    `;
    if (!refunded[0]) return NextResponse.json({ error: "Only pending or processing withdrawals can be rejected." }, { status: 409 });
    await sql`UPDATE payout_reconciliation SET reconciliation_status='flutterwave_rejected',updated_at=NOW() WHERE transaction_id=${Number(id)} AND reconciliation_status='flutterwave_failed'`;
  } else if(action === "retry"){
    const automated=await sql`SELECT provider_reference FROM payout_reconciliation WHERE transaction_id=${Number(id)} AND provider_reference LIKE 'QX-WD-%' LIMIT 1`;
    if(automated[0])return NextResponse.json({error:"This withdrawal has a Flutterwave reference. Check its status with Flutterwave; do not create a new payout attempt."},{status:409});
    await sql`UPDATE transactions SET status='processing' WHERE id=${id} AND type='debit' AND status='failed'`;
    await sql`INSERT INTO payout_reconciliation(transaction_id,reconciliation_status,retry_count,finance_note) VALUES (${Number(id)},'retrying',1,${String(financeNote??"")}) ON CONFLICT(transaction_id) DO UPDATE SET reconciliation_status='retrying',retry_count=payout_reconciliation.retry_count+1,finance_note=EXCLUDED.finance_note,updated_at=NOW()`;
  } else {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  await logAdminAction({action:`withdrawal.${action}`,entityType:"withdrawal",entityId:id,before:before[0],after:{status:action,providerReference,recipientVerified},reason:financeNote},actor);

  return NextResponse.json({ ok: true });
}
