"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Category = { id: string | number; name: string; expense_account_code: string };
type Expense = { id: string; title: string; description: string; amount_minor: string; expense_date: string; payment_date?: string | null; payment_method?: string | null; cash_account_code?: string | null; vendor: string; transaction_reference?: string | null; receipt_url?: string | null; department: string; campaign_id?: number | null; recurring: boolean; internal_notes: string; status: string; category: string; expense_account_code: string };
type Data = { categories: Category[]; expenses: Expense[] };
const field: React.CSSProperties = { display: "grid", gap: 6, fontSize: 11, fontWeight: 750, color: "#667085" };
const input: React.CSSProperties = { border: "1px solid #d0d5dd", borderRadius: 9, background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", padding: "10px 12px", fontSize: 13, width: "100%" };
const card: React.CSSProperties = { background: "var(--qeixova-color-ff-ff-ff)", border: "1px solid var(--qeixova-color-e5-e7-eb)", borderRadius: 14, padding: 18 };
const formatMoney = (minor: string) => {
  const amount = BigInt(minor || "0");
  return `₦${new Intl.NumberFormat("en-NG").format(amount / BigInt(100))}.${String(amount % BigInt(100)).padStart(2, "0")}`;
};
const today = new Date().toISOString().slice(0, 10);

export default function ExpenseManagementPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filters, setFilters] = useState({ search: "", category: "", status: "", from: "", to: "" });
  const [paymentAccount, setPaymentAccount] = useState("1020");
  const [paymentDate, setPaymentDate] = useState(today);
  const [form, setForm] = useState({ title: "", description: "", amountNaira: "", categoryId: "", expenseDate: today, vendor: "", reference: "", receiptUrl: "", department: "", campaignId: "", recurring: false, internalNotes: "" });

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams(filters);
      const response = await fetch(`/api/admin/accounting/expenses?${params}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Expenses could not be loaded.");
      setData(result as Data);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Expenses could not be loaded."); }
  }, [filters]);
  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/accounting/expenses", { method: editingId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editingId ? { ...form, id: editingId, action: "edit" } : form) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "Expense could not be saved.");
      setForm({ ...form, title: "", description: "", amountNaira: "", vendor: "", reference: "", receiptUrl: "", department: "", campaignId: "", internalNotes: "" });
      setNotice(editingId ? `Draft expense ${editingId} updated.` : `Draft expense ${result.id} saved.`); setEditingId(null); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Expense could not be saved."); }
    finally { setBusy(false); }
  }

  async function action(expense: Expense, task: "approve" | "reject" | "pay") {
    setBusy(true); setError(""); setNotice("");
    try {
      const body = task === "pay" ? { id: expense.id, action: task, paymentMethod: paymentAccount === "1030" ? "cash" : "bank_transfer", cashAccountCode: paymentAccount, paymentDate } : { id: expense.id, action: task };
      const response = await fetch("/api/admin/accounting/expenses", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "Expense could not be updated.");
      setNotice(`Expense ${expense.id} ${task === "approve" ? "approved and accrued" : task === "pay" ? "payment recorded" : "rejected"}.`); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Expense could not be updated."); }
    finally { setBusy(false); }
  }

  async function addCategory() {
    const name = window.prompt("New expense category name"); if (!name?.trim()) return;
    const response = await fetch("/api/admin/accounting/expenses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add_category", name }) });
    const result = await response.json(); if (!response.ok) { setError(result.error || "Category could not be added."); return; }
    await load(); setNotice("Expense category added.");
  }

  function editDraft(expense: Expense) {
    const amount = BigInt(expense.amount_minor);
    const amountNaira = `${amount / BigInt(100)}.${String(amount % BigInt(100)).padStart(2,"0")}`;
    const category = data?.categories.find(item=>item.name===expense.category);
    setForm({title:expense.title,description:expense.description,amountNaira,categoryId:String(category?.id??""),expenseDate:String(expense.expense_date).slice(0,10),vendor:expense.vendor,reference:expense.transaction_reference??"",receiptUrl:expense.receipt_url??"",department:expense.department,campaignId:String(expense.campaign_id??""),recurring:expense.recurring,internalNotes:expense.internal_notes});
    setEditingId(expense.id);
  }

  function exportExpenses() {
    const rows = data?.expenses ?? []; if (!rows.length) return;
    const headers = ["id","expense_date","title","category","vendor","amount_minor","status","department","campaign_id","transaction_reference","receipt_url"] as const;
    const quote=(value:unknown)=>`"${String(value??"").replaceAll('"','""')}"`;
    const csv=[headers.map(quote).join(","),...rows.map(row=>headers.map(key=>quote(key==="category"?row.category:row[key as keyof Expense])).join(","))].join("\n");
    const url=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));const link=document.createElement("a");link.href=url;link.download="qeixova-expenses.csv";link.click();URL.revokeObjectURL(url);
  }

  return <div className="adminPage" style={{ display: "grid", gap: 18 }}>
    <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}><div><p style={{ margin: "0 0 6px", color: "#149447", fontSize: 11, fontWeight: 800, textTransform: "uppercase" }}>Finance · Expense management</p><h1 style={{ margin: 0, fontSize: 27, fontWeight: 800 }}>Expenses</h1></div><a href="/admin/accounting" style={{ ...card, padding: "10px 14px", textDecoration: "none", fontSize: 13, fontWeight: 750 }}>Back to accounting</a></header>
    <div role="note" style={{ ...card, background: "#fffbeb", borderColor: "#f6d98b", color: "#754c00", fontSize: 12, lineHeight: 1.55 }}>Approval accrues the expense to accounts payable. Recording payment clears the payable against the selected operating bank account. This module does not verify bank transfers or store uploaded receipt files yet.</div>
    {error && <div role="alert" style={{ ...card, borderColor: "#f1b4b4", color: "#b42318" }}>{error}</div>}{notice && <div role="status" style={{ ...card, borderColor: "#b7e4c7", color: "#137547" }}>{notice}</div>}
    <form onSubmit={submit} style={{ ...card, display: "grid", gap: 13 }}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><h2 style={{ margin: 0, fontSize: 16 }}>{editingId?`Edit draft expense ${editingId}`:"Record an expense draft"}</h2><div><button type="button" onClick={addCategory} style={{ border: 0, background: "transparent", color: "#149447", fontWeight: 750, cursor: "pointer" }}>Add category</button>{editingId&&<button type="button" onClick={()=>{setEditingId(null);setForm({...form,title:"",amountNaira:"",description:"",vendor:"",reference:"",receiptUrl:"",department:"",campaignId:"",internalNotes:""});}} style={{border:0,background:"transparent",cursor:"pointer"}}>Cancel edit</button>}</div></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 12 }}>
        <label style={field}>Title<input required maxLength={180} style={input} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
        <label style={field}>Category<select required style={input} value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}><option value="">Select category</option>{data?.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label style={field}>Amount (NGN)<input required inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,2})?" style={input} value={form.amountNaira} onChange={e => setForm({ ...form, amountNaira: e.target.value })} /></label>
        <label style={field}>Expense date<input required type="date" style={input} value={form.expenseDate} onChange={e => setForm({ ...form, expenseDate: e.target.value })} /></label>
        <label style={field}>Vendor / supplier<input style={input} value={form.vendor} onChange={e => setForm({ ...form, vendor: e.target.value })} /></label>
        <label style={field}>Transaction reference<input style={input} value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} /></label>
        <label style={field}>Department<input style={input} value={form.department} onChange={e => setForm({ ...form, department: e.target.value })} /></label>
        <label style={field}>Related campaign ID<input inputMode="numeric" style={input} value={form.campaignId} onChange={e => setForm({ ...form, campaignId: e.target.value })} /></label>
        <label style={field}>Receipt URL<input type="url" style={input} value={form.receiptUrl} onChange={e => setForm({ ...form, receiptUrl: e.target.value })} /></label>
        <label style={{ ...field, display: "flex", alignItems: "center", flexDirection: "row", paddingTop: 20 }}><input type="checkbox" checked={form.recurring} onChange={e => setForm({ ...form, recurring: e.target.checked })} />Recurring expense</label>
        <label style={{ ...field, gridColumn: "1 / -1" }}>Description<textarea rows={2} style={input} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
        <label style={{ ...field, gridColumn: "1 / -1" }}>Internal notes<textarea rows={2} style={input} value={form.internalNotes} onChange={e => setForm({ ...form, internalNotes: e.target.value })} /></label>
      </div><button disabled={busy} style={{ justifySelf: "start", border: 0, borderRadius: 9, background: "#149447", color: "white", padding: "10px 15px", fontWeight: 800, cursor: "pointer" }}>{editingId?"Save draft changes":"Save draft"}</button>
    </form>
    <section style={{ ...card, overflowX: "auto" }}><h2 style={{ margin: "0 0 14px", fontSize: 16 }}>Expense register</h2><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:8,marginBottom:12}}><input placeholder="Search expenses" value={filters.search} onChange={e=>setFilters({...filters,search:e.target.value})} style={input}/><select value={filters.category} onChange={e=>setFilters({...filters,category:e.target.value})} style={input}><option value="">All categories</option>{data?.categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><select value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value})} style={input}><option value="">All statuses</option>{["draft","approved","paid","rejected"].map(s=><option key={s}>{s}</option>)}</select><input aria-label="From date" type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})} style={input}/><input aria-label="To date" type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})} style={input}/><button type="button" onClick={exportExpenses} style={input}>Export CSV</button><label style={field}>Payment date<input type="date" value={paymentDate} onChange={e=>setPaymentDate(e.target.value)} style={input}/></label><label style={field}>Pay from<select value={paymentAccount} onChange={e=>setPaymentAccount(e.target.value)} style={input}><option value="1020">Operating bank</option><option value="1030">Cash on hand</option></select></label></div><table style={{ width: "100%", minWidth: 850, borderCollapse: "collapse", fontSize: 12 }}><thead><tr>{["Date", "Expense", "Category", "Vendor", "Amount", "Status", "Actions"].map(x => <th key={x} style={{ textAlign: "left", padding: 10, color: "#667085", borderBottom: "1px solid #e5e7eb" }}>{x}</th>)}</tr></thead><tbody>{data?.expenses.map(expense => <tr key={expense.id}><td style={{ padding: 10, borderBottom: "1px solid #eee" }}>{String(expense.expense_date).slice(0, 10)}</td><td style={{ padding: 10, borderBottom: "1px solid #eee" }}><strong>{expense.title}</strong>{expense.receipt_url && <div><a href={expense.receipt_url} target="_blank" rel="noreferrer">Receipt</a></div>}</td><td style={{ padding: 10, borderBottom: "1px solid #eee" }}>{expense.category}</td><td style={{ padding: 10, borderBottom: "1px solid #eee" }}>{expense.vendor || "—"}</td><td style={{ padding: 10, borderBottom: "1px solid #eee", whiteSpace: "nowrap" }}>{formatMoney(expense.amount_minor)}</td><td style={{ padding: 10, borderBottom: "1px solid #eee", textTransform: "capitalize" }}>{expense.status}</td><td style={{ padding: 10, borderBottom: "1px solid #eee", whiteSpace: "nowrap" }}>{expense.status === "draft" && <><button disabled={busy} onClick={() => editDraft(expense)}>Edit</button> <button disabled={busy} onClick={() => void action(expense, "approve")}>Approve</button> <button disabled={busy} onClick={() => void action(expense, "reject")}>Reject</button></>}{expense.status === "approved" && <button disabled={busy} onClick={() => void action(expense, "pay")}>Record payment</button>}</td></tr>)}</tbody></table>{data?.expenses.length === 0 && <p style={{ color: "#667085", fontSize: 13 }}>No expenses recorded yet.</p>}</section>
  </div>;
}
