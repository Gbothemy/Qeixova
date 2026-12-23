import { ensureAccountingLedger } from "@/lib/accountingLedger";
import { sql } from "@/lib/db";

let setup: Promise<void> | null = null;
async function setupRevenue() {
  await ensureAccountingLedger();
  await sql`CREATE TABLE IF NOT EXISTS accounting_revenue_categories (
    id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,revenue_account_code TEXT NOT NULL REFERENCES accounting_accounts(code),
    active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_revenues (
    id BIGSERIAL PRIMARY KEY,title TEXT NOT NULL,category_id BIGINT NOT NULL REFERENCES accounting_revenue_categories(id),
    counterparty TEXT NOT NULL DEFAULT '',campaign_id BIGINT,transaction_reference TEXT,description TEXT NOT NULL DEFAULT '',
    gross_minor BIGINT NOT NULL CHECK(gross_minor > 0),processing_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK(processing_fee_minor>=0),
    tax_minor BIGINT NOT NULL DEFAULT 0 CHECK(tax_minor>=0),payment_account_code TEXT NOT NULL REFERENCES accounting_accounts(code),
    received_at DATE NOT NULL,recognition_date DATE NOT NULL,status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approving','posted','rejected')),
    created_by INTEGER,created_by_email TEXT NOT NULL DEFAULT 'system',approved_by INTEGER,approved_by_email TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_revenues_date ON accounting_revenues(recognition_date DESC,id DESC)`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_accounting_revenues_reference_unique ON accounting_revenues(transaction_reference) WHERE transaction_reference IS NOT NULL AND transaction_reference<>''`;
  await sql`INSERT INTO accounting_revenue_categories(name,revenue_account_code) VALUES
    ('Campaign service fees','4010'),('Campaign verification fees','4020'),('Subscription revenue','4030'),('Other approved business income','4040')
    ON CONFLICT(name) DO NOTHING`;
}
export async function ensureAccountingRevenue() { setup ??= setupRevenue(); try { await setup; } catch (error) { setup=null; throw error; } }
