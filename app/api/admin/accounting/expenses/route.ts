import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { getAdminContext, logAdminAction } from "@/lib/adminPlatform";
import { postJournal } from "@/lib/accountingLedger";
import { ensureExpenseTables } from "@/lib/accountingExpenses";
import { sql } from "@/lib/db";

function toMinor(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ""));
  if (!match) return null;
  return (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString();
}

export async function GET(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.read")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureExpenseTables();
  const params = request.nextUrl.searchParams;
  const search = (params.get("search") || "").trim().slice(0,120);
  const categoryId = Number(params.get("category") || 0);
  const status = params.get("status") || "";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(params.get("from") || "") ? params.get("from") : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(params.get("to") || "") ? params.get("to") : null;
  const [expenses, categories] = await Promise.all([
    sql`SELECT e.*, c.name AS category, c.expense_account_code FROM accounting_expenses e
      JOIN accounting_expense_categories c ON c.id=e.category_id
      WHERE (${search}='' OR e.title ILIKE ${`%${search}%`} OR e.vendor ILIKE ${`%${search}%`} OR COALESCE(e.transaction_reference,'') ILIKE ${`%${search}%`})
        AND (${categoryId}<=0 OR e.category_id=${categoryId}) AND (${status}='' OR e.status=${status})
        AND (${from}::date IS NULL OR e.expense_date>=${from}::date) AND (${to}::date IS NULL OR e.expense_date<=${to}::date)
      ORDER BY e.expense_date DESC, e.id DESC LIMIT 500`,
    sql`SELECT id, name, expense_account_code FROM accounting_expense_categories WHERE active=TRUE ORDER BY name`,
  ]);
  return NextResponse.json({ expenses, categories, amountUnit: "kobo" });
}

export async function POST(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureExpenseTables();
  const actor = await getAdminContext();
  const body = await request.json().catch(() => ({}));
  if (body.action === "add_category") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : "";
    if (!name) return NextResponse.json({ error: "Category name is required." }, { status: 400 });
    const rows = await sql`INSERT INTO accounting_expense_categories(name, expense_account_code)
      VALUES (${name}, '5030') ON CONFLICT(name) DO NOTHING RETURNING id`;
    if (!rows[0]) return NextResponse.json({ error: "That category already exists." }, { status: 409 });
    await logAdminAction({ action: "accounting.expense_category_created", entityType: "expense_category", entityId: rows[0].id, after: { name } }, actor);
    return NextResponse.json({ ok: true, id: String(rows[0].id) }, { status: 201 });
  }
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 180) : "";
  const amountMinor = toMinor(body.amountNaira);
  const reference = String(body.reference ?? "").trim().slice(0,160);
  const expenseDate = typeof body.expenseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.expenseDate) ? body.expenseDate : "";
  const categoryId = Number(body.categoryId);
  const category = await sql`SELECT id FROM accounting_expense_categories WHERE id=${categoryId} AND active=TRUE`;
  if (!title || !amountMinor || amountMinor === "0" || !expenseDate || !category[0]) {
    return NextResponse.json({ error: "Title, valid NGN amount, expense date, and category are required." }, { status: 400 });
  }
  const rows = await sql`INSERT INTO accounting_expenses
    (title, description, category_id, amount_minor, expense_date, vendor, transaction_reference, receipt_url, department, campaign_id, recurring, internal_notes, created_by, created_by_email)
    VALUES (${title}, ${String(body.description ?? "").slice(0, 2000)}, ${categoryId}, ${amountMinor}, ${expenseDate},
      ${String(body.vendor ?? "").slice(0, 180)}, ${reference || null},
      ${String(body.receiptUrl ?? "").slice(0, 1000) || null}, ${String(body.department ?? "").slice(0, 120)},
      ${Number(body.campaignId) || null}, ${body.recurring === true}, ${String(body.internalNotes ?? "").slice(0, 2000)}, ${actor?.id ?? null}, ${actor?.email ?? "system"})
      ON CONFLICT(transaction_reference) WHERE transaction_reference IS NOT NULL AND transaction_reference<>'' DO NOTHING RETURNING id`;
  if (!rows[0]) return NextResponse.json({ error: "An expense already uses this transaction reference." }, { status: 409 });
  await logAdminAction({ action: "accounting.expense_draft_created", entityType: "expense", entityId: rows[0].id, after: { title, amountMinor, categoryId, expenseDate } }, actor);
  return NextResponse.json({ ok: true, id: String(rows[0].id) }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureExpenseTables();
  const actor = await getAdminContext();
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "A valid expense ID is required." }, { status: 400 });
  const rows = await sql`SELECT e.*, c.expense_account_code FROM accounting_expenses e JOIN accounting_expense_categories c ON c.id=e.category_id WHERE e.id=${id}`;
  const expense = rows[0];
  if (!expense) return NextResponse.json({ error: "Expense not found." }, { status: 404 });

  if (body.action === "edit") {
    if (expense.status !== "draft") return NextResponse.json({ error: "Only draft expenses can be edited." }, { status: 409 });
    const title = typeof body.title === "string" ? body.title.trim().slice(0,180) : "";
    const amountMinor = toMinor(body.amountNaira);
    const expenseDate = typeof body.expenseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.expenseDate) ? body.expenseDate : "";
    const categoryId = Number(body.categoryId);
    const category = await sql`SELECT id FROM accounting_expense_categories WHERE id=${categoryId} AND active=TRUE`;
    if (!title || !amountMinor || amountMinor === "0" || !expenseDate || !category[0]) return NextResponse.json({ error: "Title, valid amount, expense date, and category are required." }, { status: 400 });
    const changed = await sql`UPDATE accounting_expenses SET title=${title},description=${String(body.description??"").slice(0,2000)},category_id=${categoryId},amount_minor=${amountMinor},expense_date=${expenseDate},vendor=${String(body.vendor??"").slice(0,180)},transaction_reference=${String(body.reference??"").slice(0,160)||null},receipt_url=${String(body.receiptUrl??"").slice(0,1000)||null},department=${String(body.department??"").slice(0,120)},campaign_id=${Number(body.campaignId)||null},recurring=${body.recurring===true},internal_notes=${String(body.internalNotes??"").slice(0,2000)},updated_at=NOW() WHERE id=${id} AND status='draft' RETURNING id`;
    if (!changed[0]) return NextResponse.json({ error: "Expense changed before this edit could be saved." }, { status: 409 });
    await logAdminAction({ action: "accounting.expense_draft_edited", entityType: "expense", entityId: id, before: { status: expense.status }, after: { title, amountMinor, categoryId, expenseDate } }, actor);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "reject") {
    const changed = await sql`UPDATE accounting_expenses SET status='rejected', updated_at=NOW()
      WHERE id=${id} AND status='draft' RETURNING id`;
    if (!changed[0]) return NextResponse.json({ error: "Only draft expenses can be rejected." }, { status: 409 });
    await logAdminAction({ action: "accounting.expense_rejected", entityType: "expense", entityId: id, before: { status: expense.status }, after: { status: "rejected" }, reason: String(body.reason ?? "") }, actor);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "approve") {
    if (expense.created_by !== null && actor?.id !== null && Number(expense.created_by) === actor?.id) {
      return NextResponse.json({ error: "A different administrator must approve this expense." }, { status: 403 });
    }
    if (expense.status === "draft") await sql`UPDATE accounting_expenses SET status='approving', updated_at=NOW() WHERE id=${id} AND status='draft'`;
    const current = await sql`SELECT status FROM accounting_expenses WHERE id=${id}`;
    if (current[0]?.status === "approved") return NextResponse.json({ ok: true, duplicate: true });
    if (current[0]?.status !== "approving") return NextResponse.json({ error: "Only draft expenses can be approved." }, { status: 409 });
    await postJournal({ sourceType: "expense_incurred", sourceId: String(id), description: `Expense incurred: ${expense.title}`, occurredAt: new Date(`${String(expense.expense_date).slice(0, 10)}T12:00:00Z`), actorId: actor?.id, actorEmail: actor?.email,
      lines: [{ accountCode: String(expense.expense_account_code), debitMinor: String(expense.amount_minor), description: expense.title }, { accountCode: "2050", creditMinor: String(expense.amount_minor), description: `${expense.vendor || "Vendor"} payable` }] });
    await sql`UPDATE accounting_expenses SET status='approved', approved_by=${actor?.id ?? null}, approved_by_email=${actor?.email ?? "system"}, updated_at=NOW() WHERE id=${id} AND status='approving'`;
    await logAdminAction({ action: "accounting.expense_approved", entityType: "expense", entityId: id, before: { status: expense.status }, after: { status: "approved", journalSource: `expense_incurred:${id}` } }, actor);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "pay") {
    if (!["1020", "1030"].includes(String(body.cashAccountCode))) return NextResponse.json({ error: "Select a configured bank or cash account." }, { status: 400 });
    if (expense.status === "approved") await sql`UPDATE accounting_expenses SET status='paying', payment_method=${String(body.paymentMethod ?? "bank_transfer").slice(0, 50)}, cash_account_code=${String(body.cashAccountCode)}, payment_date=${String(body.paymentDate ?? new Date().toISOString().slice(0,10))}, updated_at=NOW() WHERE id=${id} AND status='approved'`;
    const current = await sql`SELECT status, cash_account_code, payment_method, payment_date FROM accounting_expenses WHERE id=${id}`;
    if (current[0]?.status === "paid") return NextResponse.json({ ok: true, duplicate: true });
    if (current[0]?.status !== "paying") return NextResponse.json({ error: "Only approved expenses can be paid." }, { status: 409 });
    await postJournal({ sourceType: "expense_payment", sourceId: String(id), description: `Payment for expense: ${expense.title}`, occurredAt: new Date(`${String(current[0].payment_date).slice(0, 10)}T12:00:00Z`), actorId: actor?.id, actorEmail: actor?.email,
      lines: [{ accountCode: "2050", debitMinor: String(expense.amount_minor), description: `Settle ${expense.vendor || "vendor"} payable` }, { accountCode: String(current[0].cash_account_code), creditMinor: String(expense.amount_minor), description: `${current[0].payment_method} payment` }] });
    await sql`UPDATE accounting_expenses SET status='paid', updated_at=NOW() WHERE id=${id} AND status='paying'`;
    await logAdminAction({ action: "accounting.expense_paid", entityType: "expense", entityId: id, after: { status: "paid", cashAccountCode: current[0].cash_account_code, paymentMethod: current[0].payment_method } }, actor);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown expense action." }, { status: 400 });
}
