import { sql } from "@/lib/db";
import { ensureAmbassadorReferralSchema } from "@/lib/ambassadorReferrals";
import { QLT_PER_NAIRA } from "@/lib/currency";

/** NGN general-ledger amounts use integer kobo, never JavaScript floating point. */
export type JournalLineInput = {
  accountCode: string;
  debitMinor?: string | bigint;
  creditMinor?: string | bigint;
  description?: string;
};

export type JournalInput = {
  sourceType: string;
  sourceId: string;
  description: string;
  occurredAt?: Date;
  actorId?: number | null;
  actorEmail?: string;
  reversesJournalId?: number | string;
  lines: JournalLineInput[];
};

let accountingSetupPromise: Promise<void> | null = null;

async function setupAccountingLedger() {
  await sql`
    CREATE TABLE IF NOT EXISTS accounting_accounts (
      id BIGSERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK (account_type IN ('asset','liability','equity','revenue','expense')),
      currency CHAR(3) NOT NULL DEFAULT 'NGN',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS accounting_journals (
      id BIGSERIAL PRIMARY KEY,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      description TEXT NOT NULL,
      currency CHAR(3) NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
      status TEXT NOT NULL DEFAULT 'posted' CHECK (status = 'posted'),
      occurred_at TIMESTAMPTZ NOT NULL,
      posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      posted_by INTEGER,
      posted_by_email TEXT NOT NULL DEFAULT 'system',
      reverses_journal_id BIGINT UNIQUE REFERENCES accounting_journals(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source_type, source_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS accounting_journal_lines (
      id BIGSERIAL PRIMARY KEY,
      journal_id BIGINT NOT NULL REFERENCES accounting_journals(id),
      account_id BIGINT NOT NULL REFERENCES accounting_accounts(id),
      debit_minor BIGINT NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
      credit_minor BIGINT NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
      description TEXT NOT NULL DEFAULT '',
      CHECK ((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
    )
  `;
  await sql`CREATE TABLE IF NOT EXISTS accounting_journal_drafts (
    id BIGSERIAL PRIMARY KEY,description TEXT NOT NULL,occurred_at TIMESTAMPTZ NOT NULL,lines JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approving','posted','rejected')),
    created_by INTEGER,created_by_email TEXT NOT NULL DEFAULT 'system',approved_by INTEGER,approved_by_email TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_contributor_reward_events (
    completion_id BIGINT PRIMARY KEY,contributor_id BIGINT NOT NULL REFERENCES users(id),reward_qlt BIGINT NOT NULL CHECK(reward_qlt>0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_journals_date ON accounting_journals(occurred_at DESC, id DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_journal_lines_account ON accounting_journal_lines(account_id, journal_id)`;
  await sql`CREATE OR REPLACE FUNCTION accounting_reject_posted_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Posted accounting journals and lines are immutable; post a reversal or adjustment.'; END $$`;
  await sql`CREATE OR REPLACE FUNCTION accounting_validate_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE jid BIGINT; line_count BIGINT; debits NUMERIC; credits NUMERIC; BEGIN jid := CASE WHEN TG_TABLE_NAME='accounting_journals' THEN NEW.id ELSE NEW.journal_id END; SELECT COUNT(*),COALESCE(SUM(debit_minor),0),COALESCE(SUM(credit_minor),0) INTO line_count,debits,credits FROM accounting_journal_lines WHERE journal_id=jid; IF line_count<2 OR debits<=0 OR debits<>credits THEN RAISE EXCEPTION 'Accounting journal % is not balanced.',jid; END IF; RETURN NULL; END $$`;
  await sql`CREATE OR REPLACE FUNCTION accounting_reject_late_line_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE created TIMESTAMPTZ; BEGIN SELECT created_at INTO created FROM accounting_journals WHERE id=NEW.journal_id; IF created IS NULL OR created<>statement_timestamp() THEN RAISE EXCEPTION 'Lines cannot be appended to a posted journal.'; END IF; RETURN NEW; END $$`;
  await sql`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='accounting_journals_immutable') THEN CREATE TRIGGER accounting_journals_immutable BEFORE UPDATE OR DELETE ON accounting_journals FOR EACH ROW EXECUTE FUNCTION accounting_reject_posted_mutation(); END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='accounting_lines_immutable') THEN CREATE TRIGGER accounting_lines_immutable BEFORE UPDATE OR DELETE ON accounting_journal_lines FOR EACH ROW EXECUTE FUNCTION accounting_reject_posted_mutation(); END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='accounting_lines_no_append') THEN CREATE TRIGGER accounting_lines_no_append BEFORE INSERT ON accounting_journal_lines FOR EACH ROW EXECUTE FUNCTION accounting_reject_late_line_insert(); END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='accounting_journal_balanced') THEN CREATE CONSTRAINT TRIGGER accounting_journal_balanced AFTER INSERT ON accounting_journals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_validate_journal_balance(); END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='accounting_lines_balanced') THEN CREATE CONSTRAINT TRIGGER accounting_lines_balanced AFTER INSERT ON accounting_journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_validate_journal_balance(); END IF;
  END $$`;
  await sql`
    INSERT INTO accounting_accounts (code, name, account_type) VALUES
      ('1010', 'Payment processor clearing', 'asset'),
      ('1020', 'Operating bank', 'asset'),
      ('1030', 'Cash on hand', 'asset'),
      ('1040', 'Recoverable tax', 'asset'),
      ('1050', 'Flutterwave payout wallet', 'asset'),
      ('2010', 'Campaign funds held for customers', 'liability'),
      ('2020', 'Contributor rewards payable', 'liability'),
      ('2030', 'Tax payable', 'liability'),
      ('2040', 'Refunds payable', 'liability'),
      ('2050', 'Accounts payable', 'liability'),
      ('2060', 'Deferred subscription revenue', 'liability'),
      ('2070', 'Contributor withdrawals in transit', 'liability'),
      ('3010', 'Opening equity and retained earnings', 'equity'),
      ('4010', 'Campaign service fee revenue', 'revenue'),
      ('4020', 'Verification fee revenue', 'revenue'),
      ('4030', 'Subscription revenue', 'revenue'),
      ('4040', 'Other approved revenue', 'revenue'),
      ('5010', 'Contributor reward expense', 'expense'),
      ('5020', 'Payment processing expense', 'expense'),
      ('5030', 'Operating expenses', 'expense'),
      ('5040', 'Tax expense', 'expense')
    ON CONFLICT (code) DO NOTHING
  `;
}

export async function ensureAccountingLedger() {
  accountingSetupPromise ??= setupAccountingLedger();
  try {
    await accountingSetupPromise;
  } catch (error) {
    accountingSetupPromise = null;
    throw error;
  }
}

function minorAmount(value: string | bigint | undefined) {
  const amount = BigInt(value ?? 0);
  if (amount < BigInt(0)) throw new Error("Journal amounts cannot be negative.");
  return amount;
}

/**
 * Posts a balanced, idempotent NGN journal. Header and lines are inserted by
 * one PostgreSQL statement so a failed line insert cannot leave a header behind.
 * Source references must identify the originating business event uniquely.
 */
export async function postJournal(input: JournalInput) {
  if (!input.sourceType.trim() || !input.sourceId.trim() || !input.description.trim()) {
    throw new Error("Journal source and description are required.");
  }
  if (input.lines.length < 2) throw new Error("A journal requires at least two lines.");

  const lines = input.lines.map((line) => {
    const debit = minorAmount(line.debitMinor);
    const credit = minorAmount(line.creditMinor);
    if ((debit > BigInt(0)) === (credit > BigInt(0))) throw new Error("Each journal line must contain either a debit or a credit.");
    return {
      accountCode: line.accountCode.trim(),
      debitMinor: debit.toString(),
      creditMinor: credit.toString(),
      description: line.description?.trim() ?? "",
    };
  });
  const debits = lines.reduce((sum, line) => sum + BigInt(line.debitMinor), BigInt(0));
  const credits = lines.reduce((sum, line) => sum + BigInt(line.creditMinor), BigInt(0));
  if (debits === BigInt(0) || debits !== credits) throw new Error("Journal debits and credits must be equal and greater than zero.");

  await ensureAccountingLedger();
  const occurredAt = input.occurredAt ?? new Date();
  if (!Number.isFinite(occurredAt.getTime())) throw new Error("Journal date is invalid.");
  const result = await sql`
    WITH payload AS (
      SELECT p.*
      FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb)
        AS p("accountCode" text, "debitMinor" bigint, "creditMinor" bigint, description text)
    ), inserted AS (
      INSERT INTO accounting_journals
        (source_type, source_id, description, occurred_at, posted_by, posted_by_email, reverses_journal_id, created_at)
      SELECT
        ${input.sourceType.trim()}, ${input.sourceId.trim()}, ${input.description.trim()}, ${occurredAt.toISOString()}, ${input.actorId ?? null}, ${input.actorEmail ?? "system"}, ${input.reversesJournalId ?? null}, statement_timestamp()
      WHERE (SELECT COUNT(*) FROM payload JOIN accounting_accounts a ON a.code = payload."accountCode" AND a.active = TRUE AND a.currency = 'NGN') = ${lines.length}
      ON CONFLICT (source_type, source_id) DO NOTHING
      RETURNING id
    ), posted_lines AS (
      INSERT INTO accounting_journal_lines (journal_id, account_id, debit_minor, credit_minor, description)
      SELECT inserted.id, accounts.id, payload."debitMinor", payload."creditMinor", payload.description
      FROM inserted
      CROSS JOIN payload
      JOIN accounting_accounts accounts ON accounts.code = payload."accountCode" AND accounts.active = TRUE AND accounts.currency = 'NGN'
      RETURNING journal_id
    )
    SELECT inserted.id, (SELECT COUNT(*)::int FROM posted_lines) AS line_count
    FROM inserted
  `;

  if (result[0]) {
    if (Number(result[0].line_count) !== lines.length) {
      throw new Error("Journal posting failed to create every requested line.");
    }
    return { id: String(result[0].id), duplicate: false };
  }
  const existing = await sql`SELECT id FROM accounting_journals WHERE source_type=${input.sourceType.trim()} AND source_id=${input.sourceId.trim()} LIMIT 1`;
  if (!existing[0]) throw new Error("A journal account is missing or inactive; no journal was posted.");
  return { id: String(existing[0]?.id ?? ""), duplicate: true };
}

export async function recordSubscriptionReceipt(input: { subscriptionId: number | string; amountNaira: number | string; reference: string; occurredAt?: Date }) {
  const amount = String(input.amountNaira);
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) throw new Error("Subscription payment amount must be a valid NGN amount.");
  const [whole, fraction = ""] = amount.split(".");
  const minor = (BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"))).toString();
  return postJournal({
    sourceType: "premium_subscription_payment",
    sourceId: String(input.subscriptionId),
    description: `Verified premium subscription payment ${input.reference}`,
    occurredAt: input.occurredAt,
    lines: [
      { accountCode: "1010", debitMinor: minor, description: "Flutterwave payment received; settlement pending" },
      { accountCode: "2060", creditMinor: minor, description: "Premium service revenue deferred over the subscription term" },
    ],
  });
}

export async function recordContributorPayout(input: { transactionId: number | string; contributorId: number | string; amountQlt: number | string; providerReference: string; providerFeeNaira?: number | string; cashAccountCode?: "1020" | "1050"; occurredAt?: Date; actorId?: number | null; actorEmail?: string }) {
  const qlt = BigInt(input.amountQlt);
  if (qlt <= BigInt(0)) throw new Error("Withdrawal QLT amount must be positive.");
  const paidMinor = qlt * BigInt(100) / BigInt(QLT_PER_NAIRA);
  await ensureAccountingLedger();
  await ensureAmbassadorReferralSchema();
  const payableRows = await sql`WITH earned AS (
      SELECT COALESCE(SUM(l.credit_minor-l.debit_minor),0) AS amount
      FROM accounting_journals j JOIN accounting_journal_lines l ON l.journal_id=j.id JOIN accounting_accounts a ON a.id=l.account_id
      WHERE a.code='2020' AND j.status='posted' AND (
        (j.source_type IN ('approved_contributor_reward','approved_campaign_completion') AND EXISTS(SELECT 1 FROM completions c WHERE c.id::text=j.source_id AND c.user_id=${input.contributorId}))
        OR (j.source_type='approved_referral_bonus' AND EXISTS(SELECT 1 FROM completions c JOIN users referred ON referred.id=c.user_id WHERE c.id::text=j.source_id AND referred.ambassador_referrer_id=${input.contributorId}))
        OR (j.source_type='approved_business_referral_bonus' AND EXISTS(SELECT 1 FROM completions c JOIN tasks t ON t.id=c.task_id JOIN businesses b ON b.id=t.business_id WHERE c.id::text=j.source_id AND b.ambassador_referrer_id=${input.contributorId}))
      )
    ), settled AS (
      SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS amount
      FROM accounting_journals j JOIN accounting_journal_lines l ON l.journal_id=j.id JOIN accounting_accounts a ON a.id=l.account_id
      JOIN transactions t ON t.id::text=j.source_id
      WHERE a.code='2020' AND j.source_type='contributor_withdrawal_completed' AND t.user_id=${input.contributorId}
    ) SELECT GREATEST(0,earned.amount-settled.amount)::text AS available FROM earned CROSS JOIN settled`;
  const reportedPayable = BigInt(String(payableRows[0]?.available ?? "0"));
  const availablePayable = reportedPayable > BigInt(0) ? reportedPayable : BigInt(0);
  const payableSettlement = availablePayable < paidMinor ? availablePayable : paidMinor;
  const unaccruedSettlement = paidMinor - payableSettlement;
  const feeInput = String(input.providerFeeNaira ?? "0");
  const feeMatch = /^(\d+)(?:\.(\d{1,2}))?$/.exec(feeInput);
  if (!feeMatch) throw new Error("Flutterwave transfer fee is not a valid NGN amount.");
  const feeMinor = BigInt(feeMatch[1]) * BigInt(100) + BigInt((feeMatch[2] ?? "").padEnd(2, "0"));
  const lines: JournalLineInput[] = [];
  if (payableSettlement > BigInt(0)) lines.push({ accountCode: "2020", debitMinor: payableSettlement.toString(), description: "Settle previously accrued contributor reward payable" });
  if (unaccruedSettlement > BigInt(0)) lines.push({ accountCode: "5010", debitMinor: unaccruedSettlement.toString(), description: "Payout for legacy rewards without an NGN accrual record" });
  if (feeMinor > BigInt(0)) lines.push({ accountCode: "5020", debitMinor: feeMinor.toString(), description: `Flutterwave payout fee ${input.providerReference}` });
  lines.push({ accountCode: input.cashAccountCode ?? "1020", creditMinor: (paidMinor + feeMinor).toString(), description: `Completed payout ${input.providerReference}, including provider fee` });
  return postJournal({
    sourceType: "contributor_withdrawal_completed",
    sourceId: String(input.transactionId),
    description: `Contributor payout ${input.providerReference}`,
    occurredAt: input.occurredAt,
    actorId: input.actorId,
    actorEmail: input.actorEmail,
    lines,
  });
}
