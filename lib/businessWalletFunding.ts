import { sql } from "@/lib/db";
import { ensureBusinessWalletTables } from "@/lib/businessWallet";
import { createBusinessNotification } from "@/lib/businessNotifications";
import { qltToFlutterwaveNaira, verifyFlutterwavePayment } from "@/lib/flutterwave";
import { postJournal } from "@/lib/accountingLedger";

type CompletionResult = {
  ok: boolean;
  status: "completed" | "pending" | "failed";
  message: string;
  businessId?: number;
  amount?: number;
};

function nairaToMinorUnits(value: unknown) {
  const raw = String(value ?? "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) throw new Error("Verified Flutterwave amount is not a valid NGN decimal amount.");
  return (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString();
}

async function recordFundingJournal(input: { id: number; businessId: number; reference: string; amountNaira: unknown; occurredAt?: unknown }) {
  const parsedDate = input.occurredAt ? new Date(String(input.occurredAt)) : new Date();
  await postJournal({
    sourceType: "flutterwave_business_funding",
    sourceId: String(input.id),
    description: `Verified campaign wallet funding ${input.reference}`,
    occurredAt: Number.isFinite(parsedDate.getTime()) ? parsedDate : new Date(),
    lines: [
      { accountCode: "1010", debitMinor: nairaToMinorUnits(input.amountNaira), description: "Flutterwave funds received; settlement not yet reconciled" },
      { accountCode: "2010", creditMinor: nairaToMinorUnits(input.amountNaira), description: `Business ${input.businessId} wallet funding liability` },
    ],
  });
}

export async function completeFlutterwaveWalletFunding(reference: string): Promise<CompletionResult> {
  await ensureBusinessWalletTables();

  const transactions = await sql`
    SELECT id, business_id, amount, status, metadata, created_at
    FROM business_transactions
    WHERE reference = ${reference}
      AND provider = 'flutterwave'
      AND type = 'credit'
    LIMIT 1
  `;

  const transaction = transactions[0];
  if (!transaction) {
    return { ok: false, status: "failed", message: "Funding reference was not found." };
  }

  if (transaction.status === "completed") {
    const metadata = transaction.metadata as Record<string, unknown> | null;
    if (metadata?.flutterwaveAmount !== undefined) {
      await recordFundingJournal({ id: Number(transaction.id), businessId: Number(transaction.business_id), reference, amountNaira: metadata.flutterwaveAmount, occurredAt: metadata.paidAt ?? transaction.created_at });
    }
    return {
      ok: true,
      status: "completed",
      message: "Wallet was already funded.",
      businessId: Number(transaction.business_id),
      amount: Number(transaction.amount),
    };
  }

  const verification = await verifyFlutterwavePayment(reference);
  const data = verification.data;
  const amountQlt = Number(transaction.amount);
  const expectedAmount = qltToFlutterwaveNaira(amountQlt);

  if (!data) {
    await sql`
      UPDATE business_transactions
      SET status = 'pending',
          metadata = metadata || ${JSON.stringify({
            flutterwaveStatus: "not_found",
            expectedAmount,
            checkedAt: new Date().toISOString(),
          })}::jsonb
      WHERE id = ${transaction.id}
        AND status <> 'completed'
    `;

    return {
      ok: false,
      status: "pending",
      message: "Flutterwave payment is not available yet.",
      businessId: Number(transaction.business_id),
      amount: amountQlt,
    };
  }

  const paidAmount = Number(data?.amount ?? 0);
  const status = String(data?.status || "").toLowerCase();
  const paid = ["successful", "succeeded", "completed"].includes(status) && Math.abs(paidAmount - expectedAmount) < 0.01 && data?.currency === "NGN";

  if (!paid) {
    await sql`
      UPDATE business_transactions
      SET status = 'failed',
          metadata = metadata || ${JSON.stringify({
            flutterwaveStatus: data?.status,
            flutterwaveAmount: paidAmount,
            expectedAmount,
            processorResponse: data?.processor_response,
          })}::jsonb
      WHERE id = ${transaction.id}
        AND status <> 'completed'
    `;

    return {
      ok: false,
      status: "failed",
      message: "Flutterwave payment was not successful or amount did not match.",
      businessId: Number(transaction.business_id),
      amount: amountQlt,
    };
  }

  const updated = await sql`
    UPDATE business_transactions
    SET status = 'completed',
        metadata = metadata || ${JSON.stringify({
          flutterwaveId: data?.id,
          flutterwaveStatus: data?.status,
          flutterwaveAmount: paidAmount,
          chargedAmount: data?.charged_amount,
          paidAt: data?.created_at,
          channel: data?.payment_type,
          processorResponse: data?.processor_response,
        })}::jsonb
    WHERE id = ${transaction.id}
      AND status <> 'completed'
    RETURNING business_id, amount
  `;

  if (updated.length === 0) {
    return {
      ok: true,
      status: "completed",
      message: "Wallet was already processed.",
      businessId: Number(transaction.business_id),
      amount: amountQlt,
    };
  }

  const businessId = Number(updated[0].business_id);
  await sql`UPDATE businesses SET balance = balance + ${amountQlt} WHERE id = ${businessId}`;
  await recordFundingJournal({ id: Number(transaction.id), businessId, reference, amountNaira: paidAmount, occurredAt: data?.created_at });

  await createBusinessNotification({
    businessId,
    type: "wallet",
    tone: "green",
    title: "Wallet funded",
    body: `${amountQlt.toLocaleString()} QLT was added to your business wallet via Flutterwave.`,
    status: "Completed",
    href: "/business/wallet",
    metadata: { amount: amountQlt, method: "flutterwave", reference },
  });

  return {
    ok: true,
    status: "completed",
    message: "Wallet funded successfully.",
    businessId,
    amount: amountQlt,
  };
}

export const completePaystackWalletFunding = completeFlutterwaveWalletFunding;
