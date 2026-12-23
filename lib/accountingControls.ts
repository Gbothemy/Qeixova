import { createHash } from "crypto";
import { ensureAccountingLedger } from "@/lib/accountingLedger";
import { sql } from "@/lib/db";
import { ensurePremiumSubscriptionTable } from "@/lib/premium";

let setup: Promise<void> | null = null;

async function setupAccountingControls() {
  await ensureAccountingLedger();
  await ensurePremiumSubscriptionTable();
  await sql`CREATE TABLE IF NOT EXISTS accounting_tax_treatments (
    id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, jurisdiction TEXT NOT NULL DEFAULT 'NG',
    tax_type TEXT NOT NULL, rate_basis_points INTEGER NOT NULL CHECK (rate_basis_points BETWEEN 0 AND 10000),
    effective_from DATE NOT NULL, effective_to DATE, active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by INTEGER, created_by_email TEXT NOT NULL DEFAULT 'system', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (effective_to IS NULL OR effective_to >= effective_from), UNIQUE(name,effective_from)
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_tax_treatments_effective ON accounting_tax_treatments(active,effective_from,effective_to)`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_tax_transactions (
    id BIGSERIAL PRIMARY KEY, treatment_id BIGINT REFERENCES accounting_tax_treatments(id),
    transaction_type TEXT NOT NULL CHECK(transaction_type IN ('liability','payment','input_credit')),
    amount_minor BIGINT NOT NULL CHECK(amount_minor > 0), transaction_date DATE NOT NULL,
    reference TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', created_by INTEGER,
    created_by_email TEXT NOT NULL DEFAULT 'system', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_subscription_recognition (
    id BIGSERIAL PRIMARY KEY, subscription_id BIGINT NOT NULL REFERENCES contributor_premium_subscriptions(id) ON DELETE CASCADE,
    as_of_date DATE NOT NULL, amount_minor BIGINT NOT NULL CHECK(amount_minor > 0), journal_source_id TEXT NOT NULL UNIQUE,
    created_by INTEGER, created_by_email TEXT NOT NULL DEFAULT 'system', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(subscription_id,as_of_date)
  )`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_bank_statement_lines (
    id BIGSERIAL PRIMARY KEY, account_code TEXT NOT NULL REFERENCES accounting_accounts(code),
    transaction_date DATE NOT NULL, description TEXT NOT NULL DEFAULT '', reference TEXT NOT NULL DEFAULT '',
    debit_minor BIGINT NOT NULL DEFAULT 0 CHECK(debit_minor >= 0), credit_minor BIGINT NOT NULL DEFAULT 0 CHECK(credit_minor >= 0),
    import_key TEXT NOT NULL UNIQUE, reconciliation_status TEXT NOT NULL DEFAULT 'unmatched' CHECK(reconciliation_status IN ('unmatched','matched','excluded')),
    matched_journal_line_id BIGINT UNIQUE REFERENCES accounting_journal_lines(id), imported_by INTEGER,
    imported_by_email TEXT NOT NULL DEFAULT 'system', imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_bank_lines_date ON accounting_bank_statement_lines(account_code,transaction_date DESC,id DESC)`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_flutterwave_settlements (
    settlement_id BIGINT PRIMARY KEY, transaction_date DATE NOT NULL, processed_date DATE, status TEXT NOT NULL,
    currency CHAR(3) NOT NULL, gross_minor BIGINT NOT NULL, app_fee_minor BIGINT NOT NULL, merchant_fee_minor BIGINT NOT NULL,
    stampduty_minor BIGINT NOT NULL, refund_minor BIGINT NOT NULL, chargeback_minor BIGINT NOT NULL, net_minor BIGINT NOT NULL,
    disburse_reference TEXT, destination TEXT, raw_data JSONB NOT NULL, accounting_status TEXT NOT NULL DEFAULT 'needs_review',
    journal_id BIGINT REFERENCES accounting_journals(id), imported_by INTEGER, imported_by_email TEXT NOT NULL DEFAULT 'system', imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`ALTER TABLE accounting_flutterwave_settlements ADD COLUMN IF NOT EXISTS destination TEXT`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_flutterwave_settlement_date ON accounting_flutterwave_settlements(processed_date DESC,settlement_id DESC)`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_flutterwave_refunds (
    id BIGSERIAL PRIMARY KEY, source_business_transaction_id BIGINT NOT NULL UNIQUE, business_id INTEGER NOT NULL,
    provider_transaction_id BIGINT NOT NULL, provider_reference TEXT NOT NULL UNIQUE, amount_minor BIGINT NOT NULL CHECK(amount_minor>0),
    amount_qlt BIGINT NOT NULL CHECK(amount_qlt>0), reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('reserving','pending_approval','submitting','provider_unknown','provider_pending','completed','failed')),
    provider_refund_id BIGINT, provider_status TEXT, provider_flw_ref TEXT, journal_id BIGINT REFERENCES accounting_journals(id), attempt INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_by_email TEXT NOT NULL DEFAULT 'system', approved_by INTEGER, approved_by_email TEXT, wallet_reserved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`ALTER TABLE accounting_flutterwave_refunds ADD COLUMN IF NOT EXISTS attempt INTEGER NOT NULL DEFAULT 1`;
  await sql`ALTER TABLE accounting_flutterwave_refunds ADD COLUMN IF NOT EXISTS wallet_reserved BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_flutterwave_refunds_status ON accounting_flutterwave_refunds(status,created_at DESC)`;
}

export async function ensureAccountingControls() {
  setup ??= setupAccountingControls();
  try { await setup; } catch (error) { setup = null; throw error; }
}

export function accountingImportKey(input: { accountCode: string; date: string; description: string; reference: string; debitMinor: string; creditMinor: string }) {
  return createHash("sha256").update([input.accountCode,input.date,input.description,input.reference,input.debitMinor,input.creditMinor].join("\u001f")).digest("hex");
}
