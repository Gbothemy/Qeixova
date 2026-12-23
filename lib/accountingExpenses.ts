import { ensureAccountingLedger } from '@/lib/accountingLedger';
import { sql } from '@/lib/db';

export async function ensureExpenseTables() {
  await ensureAccountingLedger();
  await sql`CREATE TABLE IF NOT EXISTS accounting_expense_categories (
    id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE,
    expense_account_code TEXT NOT NULL REFERENCES accounting_accounts(code),
    active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS accounting_expenses (
    id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    category_id BIGINT NOT NULL REFERENCES accounting_expense_categories(id),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0), expense_date DATE NOT NULL,
    payment_date DATE, payment_method TEXT, cash_account_code TEXT,
    vendor TEXT NOT NULL DEFAULT '', transaction_reference TEXT, receipt_url TEXT,
    department TEXT NOT NULL DEFAULT '', campaign_id BIGINT, recurring BOOLEAN NOT NULL DEFAULT FALSE,
    internal_notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft','approving','approved','paying','paid','rejected')),
    created_by INTEGER, created_by_email TEXT NOT NULL DEFAULT 'system',
    approved_by INTEGER, approved_by_email TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_expenses_date ON accounting_expenses(expense_date DESC, id DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_accounting_expenses_status ON accounting_expenses(status, expense_date DESC)`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_accounting_expenses_reference_unique ON accounting_expenses(transaction_reference) WHERE transaction_reference IS NOT NULL AND transaction_reference<>''`;
  await sql`INSERT INTO accounting_expense_categories(name, expense_account_code) VALUES
    ('Website hosting', '5030'), ('Cloud services', '5030'), ('Server expenses', '5030'),
    ('Domain renewals', '5030'), ('Software subscriptions', '5030'), ('API services', '5030'),
    ('Database services', '5030'), ('Email services', '5030'), ('Security services', '5030'),
    ('Technical maintenance', '5030'), ('Digital advertising', '5030'), ('Social media marketing', '5030'),
    ('Brand promotion', '5030'), ('Content production', '5030'), ('Influencer marketing', '5030'),
    ('Public relations', '5030'), ('Customer acquisition', '5030'), ('Salaries', '5030'),
    ('Staff allowances', '5030'), ('Contractor payments', '5030'), ('Office expenses', '5030'),
    ('Internet subscriptions', '5030'), ('Communication', '5030'), ('Professional services', '5030'),
    ('Training', '5030'), ('Payment gateway charges', '5020'), ('Bank charges', '5020'),
    ('Withdrawal processing charges', '5020'), ('Refund processing costs', '5020'),
    ('Foreign exchange charges', '5020'), ('Campaign verification costs', '5030'),
    ('Campaign moderation', '5030'), ('Campaign support', '5030'),
    ('Campaign execution costs', '5030'), ('Transportation', '5030'), ('Equipment', '5030'),
    ('Utilities', '5030'), ('Legal services', '5030'), ('Accounting services', '5030'),
    ('Miscellaneous expenses', '5030')
    ON CONFLICT(name) DO NOTHING`;
}
