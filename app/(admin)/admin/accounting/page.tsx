"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type LedgerRow = {
  id: string;
  created_at: string;
  source: string;
  direction: "in" | "out" | "internal";
  category: string;
  counterparty: string;
  counterparty_email?: string | null;
  description: string;
  qlt_amount?: number | null;
  naira_amount?: number | null;
  status: string;
  provider?: string | null;
  reference?: string | null;
};

type AccountingData = {
  ledger: LedgerRow[];
  pagination: { page: number; pageSize: number; total: number; pages: number };
  canManage: boolean;
  summary: {
    businessFundingNaira: number;
    subscriptionRevenueNaira: number;
    contributorPayoutsQlt: number;
    pendingContributorPayoutsQlt: number;
    failedContributorPayoutsQlt: number;
    campaignRefundCreditsQlt: number;
    platformCommissionQlt: number;
    verificationFeesQlt: number;
    contributorRewardsQlt: number;
    businessWalletLiabilityQlt: number;
    contributorWalletLiabilityQlt: number;
    recordedReceiptsNaira: number;
    recordedPaymentsNaira: number;
  };
};
type FinancialAccount = { code?:string;account_type: string; normal_balance_minor: string };

const money = (value: number) => `₦${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qlt = (value: number) => `${Number(value || 0).toLocaleString()} QLT`;
const cardStyle: React.CSSProperties = { background: "var(--qeixova-color-ff-ff-ff)", border: "1px solid var(--qeixova-color-e5-e7-eb)", borderRadius: 14, padding: 18, minWidth: 0 };
const labelStyle: React.CSSProperties = { display: "block", color: "#667085", fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: .45, marginBottom: 7 };
const inputStyle: React.CSSProperties = { border: "1px solid #d0d5dd", borderRadius: 9, background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", padding: "10px 12px", fontSize: 13, width: "100%" };
const thStyle: React.CSSProperties = { position: "sticky", top: 0, zIndex: 1, textAlign: "left", padding: "11px 13px", fontSize: 10, letterSpacing: .5, textTransform: "uppercase", color: "#667085", background: "var(--qeixova-color-fa-fa-fa)", borderBottom: "1px solid #e5e7eb", whiteSpace: "nowrap" };
const tdStyle: React.CSSProperties = { padding: "12px 13px", fontSize: 12, color: "var(--qeixova-color-1a-1a-1a)", borderBottom: "1px solid var(--qeixova-color-ee-ee-ee)", verticalAlign: "top" };

export default function AccountingPage() {
  const [data, setData] = useState<AccountingData | null>(null);
  const [financial, setFinancial] = useState<{ pnl: FinancialAccount[]; balance: FinancialAccount[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [flow, setFlow] = useState("all");
  const [source, setSource] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [entry, setEntry] = useState({ direction: "out", category: "Operating expense", counterparty: "", counterpartyEmail: "", amountNaira: "", reference: "", description: "", occurredAt: new Date().toISOString().slice(0, 10) });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ page: String(page), pageSize: "50", flow, source, search, from, to });
    try {
      const response = await fetch(`/api/admin/accounting?${params}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Accounting records could not be loaded.");
      setData(result as AccountingData);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Accounting records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [flow, from, page, search, source, to]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const period = new URLSearchParams({ from, to });
    Promise.all(["profit_and_loss", "balance_sheet"].map(async (report) => {
      const response = await fetch(`/api/admin/accounting/reports?${new URLSearchParams({ ...Object.fromEntries(period), report })}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Financial summary could not be loaded.");
      return body.records as FinancialAccount[];
    })).then(([pnl, balance]) => setFinancial({ pnl, balance })).catch(() => setFinancial(null));
  }, [from, to]);

  const summary = data?.summary;
  const cashReceived = useMemo(() => summary ? summary.businessFundingNaira + summary.subscriptionRevenueNaira + summary.recordedReceiptsNaira : 0, [summary]);
  const cashPaid = useMemo(() => summary ? summary.contributorPayoutsQlt / 10 + summary.recordedPaymentsNaira : 0, [summary]);
  const revenueMinor = financial?.pnl.filter(row => row.account_type === "revenue").reduce<bigint>((sum, row) => sum + BigInt(row.normal_balance_minor || "0"), BigInt(0)) ?? BigInt(0);
  const expenseMinor = financial?.pnl.filter(row => row.account_type === "expense").reduce<bigint>((sum, row) => sum + BigInt(row.normal_balance_minor || "0"), BigInt(0)) ?? BigInt(0);
  const assetMinor = financial?.balance.filter(row => row.account_type === "asset").reduce<bigint>((sum, row) => sum + BigInt(row.normal_balance_minor || "0"), BigInt(0)) ?? BigInt(0);
  const liabilityMinor = financial?.balance.filter(row => row.account_type === "liability").reduce<bigint>((sum, row) => sum + BigInt(row.normal_balance_minor || "0"), BigInt(0)) ?? BigInt(0);
  const bankCashMinor = financial?.balance.filter(row => ["1020","1030"].includes(String(row.code))).reduce<bigint>((sum,row)=>sum+BigInt(row.normal_balance_minor||"0"),BigInt(0))??BigInt(0);
  const campaignLiabilityMinor = BigInt(financial?.balance.find(row=>row.code==="2010")?.normal_balance_minor||"0");
  const contributorPayableMinor = BigInt(financial?.balance.find(row=>row.code==="2020")?.normal_balance_minor||"0");
  const displayMinor = (value: bigint) => { const amount = value < BigInt(0) ? -value : value; return `${value < BigInt(0) ? "−" : ""}₦${(amount / BigInt(100)).toLocaleString("en-NG")}.${String(amount % BigInt(100)).padStart(2, "0")}`; };

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/admin/accounting", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Accounting record could not be saved.");
      setNotice("Cash movement recorded. No payment was initiated by this form.");
      setEntry((current) => ({ ...current, counterparty: "", counterpartyEmail: "", amountNaira: "", reference: "", description: "" }));
      setPage(1);
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Accounting record could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function exportCurrentPage() {
    if (!data) return;
    const quote = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const lines = [
      ["Date", "Flow", "Source", "Category", "Counterparty", "Email", "Description", "Amount QLT", "Amount NGN", "Status", "Provider", "Reference"].map(quote).join(","),
      ...data.ledger.map((row) => [row.created_at, row.direction, row.source, row.category, row.counterparty, row.counterparty_email, row.description, row.qlt_amount, row.naira_amount, row.status, row.provider, row.reference].map(quote).join(",")),
    ];
    const url = URL.createObjectURL(new Blob(["\uFEFF", lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `qeixova-accounting-page-${page}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="adminPage" style={{ display: "grid", gap: 18 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, flexWrap: "wrap" }}>
        <div>
          <p style={{ ...labelStyle, color: "#149447", margin: "0 0 7px" }}>Finance · Cashbook and ledger</p>
          <h1 style={{ margin: "0 0 7px", fontSize: 27, fontWeight: 800, color: "var(--qeixova-color-1a-1a-1a)" }}>Accounting</h1>
          <p style={{ margin: 0, color: "#667085", fontSize: 13, maxWidth: 760, lineHeight: 1.55 }}>Trace business funding, subscriptions, contributor payouts, campaign allocations, platform fees, and recorded off-platform payments in one place.</p>
        </div>
        <div style={{ display: "flex", gap: 9, flexWrap: "wrap" }}>
          <a href="/admin/accounting/general-ledger" style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, textDecoration: "none", fontSize: 13 }}>General ledger</a>
          <a href="/admin/accounting/expenses" style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, textDecoration: "none", fontSize: 13 }}>Expenses</a>
          <a href="/admin/accounting/revenues" style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, textDecoration: "none", fontSize: 13 }}>Revenue</a>
          <a href="/admin/accounting/reports" style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, textDecoration: "none", fontSize: 13 }}>Financial reports</a>
          <a href="/admin/accounting/controls" style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, textDecoration: "none", fontSize: 13 }}>Tax & reconciliation</a>
          <a href="/admin/accounting/refunds" style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, textDecoration: "none", fontSize: 13 }}>Cash refunds</a>
          <button type="button" onClick={exportCurrentPage} disabled={!data?.ledger.length} style={{ border: "1px solid #d0d5dd", background: "var(--qeixova-color-ff-ff-ff)", color: "var(--qeixova-color-1a-1a-1a)", borderRadius: 9, padding: "10px 13px", fontWeight: 750, cursor: "pointer" }}>Export current page CSV</button>
        </div>
      </header>

      <div role="note" style={{ ...cardStyle, background: "#fffbeb", borderColor: "#f6d98b", color: "#754c00", fontSize: 12, lineHeight: 1.6 }}>
        External cash collections and payments are shown separately from internal QLT wallet movements. Bank balances and provider fees are not synced from a bank feed; this view reports records stored in Qeixova. Recorded cashbook entries document off-platform money already received or paid and do not initiate transfers.
      </div>

      {error && <div role="alert" style={{ ...cardStyle, borderColor: "#f1b4b4", color: "#b42318" }}>{error}</div>}
      {notice && <div role="status" style={{ ...cardStyle, borderColor: "#b7e4c7", color: "#137547" }}>{notice}</div>}

      <section aria-label="Account overview" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12 }}>
        <article style={cardStyle}><span style={labelStyle}>Posted revenue</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(revenueMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Recognized NGN revenue from posted journals</p></article>
        <article style={cardStyle}><span style={labelStyle}>Posted expenses</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(expenseMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Accrual expenses from posted journals</p></article>
        <article style={cardStyle}><span style={labelStyle}>Net profit / (loss)</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(revenueMinor-expenseMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Posted revenue less posted expenses for selected period</p></article>
        <article style={cardStyle}><span style={labelStyle}>Posted assets</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(assetMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>NGN asset balances in the general ledger</p></article>
        <article style={cardStyle}><span style={labelStyle}>Posted liabilities</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(liabilityMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>NGN liability balances in the general ledger</p></article>
        <article style={cardStyle}><span style={labelStyle}>Bank and cash ledger balance</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(bankCashMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Posted bank/cash accounts; compare with statement reconciliation</p></article>
        <article style={cardStyle}><span style={labelStyle}>Campaign funds held</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(campaignLiabilityMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>NGN campaign/customer liability balance</p></article>
        <article style={cardStyle}><span style={labelStyle}>Contributor earnings payable</span><strong style={{ fontSize: 22 }}>{financial ? displayMinor(contributorPayableMinor) : "—"}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>NGN accrued reward liability from posted entries</p></article>
        <article style={cardStyle}><span style={labelStyle}>Recorded cash received</span><strong style={{ fontSize: 22 }}>{money(cashReceived)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Business funding + subscriptions + cashbook receipts</p></article>
        <article style={cardStyle}><span style={labelStyle}>Recorded cash paid</span><strong style={{ fontSize: 22 }}>{money(cashPaid)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Completed contributor payouts + cashbook payments</p></article>
        <article style={cardStyle}><span style={labelStyle}>Pending contributor payouts</span><strong style={{ fontSize: 22 }}>{qlt(summary?.pendingContributorPayoutsQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Requests not yet marked paid</p></article>
        <article style={cardStyle}><span style={labelStyle}>Failed withdrawals</span><strong style={{ fontSize: 22 }}>{qlt(summary?.failedContributorPayoutsQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Failed QLT withdrawal requests</p></article>
        <article style={cardStyle}><span style={labelStyle}>Campaign refund credits</span><strong style={{ fontSize: 22 }}>{qlt(summary?.campaignRefundCreditsQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>QLT credits returned to campaign owners</p></article>
        <article style={cardStyle}><span style={labelStyle}>Campaign reward releases</span><strong style={{ fontSize: 22 }}>{qlt(summary?.contributorRewardsQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>QLT allocated to approved participants</p></article>
        <article style={cardStyle}><span style={labelStyle}>Platform commission earned</span><strong style={{ fontSize: 22 }}>{qlt(summary?.platformCommissionQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Completed campaign commission entries</p></article>
        <article style={cardStyle}><span style={labelStyle}>Verification fees earned</span><strong style={{ fontSize: 22 }}>{qlt(summary?.verificationFeesQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Completed campaign verification entries</p></article>
        <article style={cardStyle}><span style={labelStyle}>Business wallet balances</span><strong style={{ fontSize: 22 }}>{qlt(summary?.businessWalletLiabilityQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Outstanding QLT held for businesses</p></article>
        <article style={cardStyle}><span style={labelStyle}>Contributor wallet balances</span><strong style={{ fontSize: 22 }}>{qlt(summary?.contributorWalletLiabilityQlt ?? 0)}</strong><p style={{ margin: "7px 0 0", fontSize: 11, color: "#667085" }}>Outstanding QLT held for contributors</p></article>
      </section>

      {data?.canManage && (
        <details style={cardStyle}>
          <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 800 }}>Record an off-platform receipt or payment</summary>
          <p style={{ color: "#667085", fontSize: 12, lineHeight: 1.5 }}>Use this after money has actually entered or left the company through a bank or cash transaction that is not already recorded above. This is an accounting record only; it will not move funds.</p>
          <form onSubmit={submitEntry} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12 }}>
            <label><span style={labelStyle}>Cash movement</span><select value={entry.direction} onChange={(e) => setEntry({ ...entry, direction: e.target.value })} style={inputStyle}><option value="out">Payment made</option><option value="in">Money received</option></select></label>
            <label><span style={labelStyle}>Category</span><input required maxLength={80} value={entry.category} onChange={(e) => setEntry({ ...entry, category: e.target.value })} style={inputStyle} placeholder="Operating expense, sales income…" /></label>
            <label><span style={labelStyle}>Paid to / received from</span><input required maxLength={160} value={entry.counterparty} onChange={(e) => setEntry({ ...entry, counterparty: e.target.value })} style={inputStyle} /></label>
            <label><span style={labelStyle}>Counterparty email (optional)</span><input type="email" value={entry.counterpartyEmail} onChange={(e) => setEntry({ ...entry, counterpartyEmail: e.target.value })} style={inputStyle} /></label>
            <label><span style={labelStyle}>Amount (NGN)</span><input required type="number" min="0.01" step="0.01" value={entry.amountNaira} onChange={(e) => setEntry({ ...entry, amountNaira: e.target.value })} style={inputStyle} /></label>
            <label><span style={labelStyle}>Date money moved</span><input required type="date" value={entry.occurredAt} onChange={(e) => setEntry({ ...entry, occurredAt: e.target.value })} style={inputStyle} /></label>
            <label><span style={labelStyle}>Bank/provider reference (optional)</span><input maxLength={120} value={entry.reference} onChange={(e) => setEntry({ ...entry, reference: e.target.value })} style={inputStyle} /></label>
            <label style={{ gridColumn: "1 / -1" }}><span style={labelStyle}>Purpose / notes</span><textarea rows={2} maxLength={1000} value={entry.description} onChange={(e) => setEntry({ ...entry, description: e.target.value })} style={{ ...inputStyle, resize: "vertical" }} /></label>
            <button type="submit" disabled={saving} style={{ gridColumn: "1 / -1", justifySelf: "start", border: 0, borderRadius: 9, padding: "11px 16px", background: "#13271b", color: "white", fontWeight: 800, cursor: saving ? "wait" : "pointer" }}>{saving ? "Saving record…" : "Save cashbook record"}</button>
          </form>
        </details>
      )}

      <section style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
        <div style={{ padding: 16, borderBottom: "1px solid #eaecf0" }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>Full transaction ledger</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8 }}>
            <input aria-label="Search ledger" placeholder="Search names, purpose, reference…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} style={inputStyle} />
            <select aria-label="Filter flow" value={flow} onChange={(e) => { setFlow(e.target.value); setPage(1); }} style={inputStyle}><option value="all">All movement types</option><option value="in">Cash/fee received</option><option value="out">Paid out</option><option value="internal">Internal QLT movement</option></select>
            <select aria-label="Filter source" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} style={inputStyle}><option value="all">All sources</option><option>Business wallet</option><option>Contributor wallet</option><option>Campaign ledger</option><option>Premium subscription</option><option>Recorded cashbook</option></select>
            <input aria-label="From date" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} style={inputStyle} />
            <input aria-label="To date" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} style={inputStyle} />
          </div>
        </div>
        <div style={{ overflow: "auto", maxHeight: "65vh" }}>
          <table style={{ width: "100%", minWidth: 1050, borderCollapse: "collapse" }}>
            <thead><tr>{["Date", "Flow / source", "Who", "Purpose and reference", "Amount", "Status"].map((title) => <th key={title} style={thStyle}>{title}</th>)}</tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={6} style={{ ...tdStyle, padding: 36, textAlign: "center", color: "#667085" }}>Loading accounting records…</td></tr>
                : !data?.ledger.length ? <tr><td colSpan={6} style={{ ...tdStyle, padding: 36, textAlign: "center", color: "#667085" }}>No records match these filters.</td></tr>
                  : data.ledger.map((row) => <tr key={row.id}>
                    <td style={{ ...tdStyle, whiteSpace: "nowrap" }}>{new Date(row.created_at).toLocaleString()}</td>
                    <td style={tdStyle}><strong>{row.direction === "in" ? "Received" : row.direction === "out" ? "Paid out" : "Internal"}</strong><span style={{ display: "block", color: "#667085", marginTop: 3 }}>{row.source} · {row.category}</span></td>
                    <td style={tdStyle}><strong>{row.counterparty || "—"}</strong>{row.counterparty_email && <span style={{ display: "block", color: "#667085", marginTop: 3 }}>{row.counterparty_email}</span>}</td>
                    <td style={{ ...tdStyle, maxWidth: 320 }}><span>{row.description}</span>{row.reference && <span style={{ display: "block", color: "#667085", marginTop: 4, overflowWrap: "anywhere" }}>Ref: {row.reference}</span>}{row.provider && <span style={{ display: "block", color: "#667085", marginTop: 3 }}>Provider: {row.provider}</span>}</td>
                    <td style={{ ...tdStyle, whiteSpace: "nowrap", fontWeight: 750 }}>{row.naira_amount != null && Number.isFinite(Number(row.naira_amount)) ? money(Number(row.naira_amount)) : "—"}{row.qlt_amount != null && <span style={{ display: "block", color: "#667085", fontWeight: 500, marginTop: 4 }}>{qlt(Number(row.qlt_amount))}</span>}</td>
                    <td style={tdStyle}><span style={{ borderRadius: 999, padding: "4px 8px", background: row.status === "completed" || row.status === "active" ? "#ecfdf3" : row.status === "failed" ? "#fef3f2" : "#fffaeb", color: row.status === "completed" || row.status === "active" ? "#027a48" : row.status === "failed" ? "#b42318" : "#b54708", whiteSpace: "nowrap", textTransform: "capitalize" }}>{row.status}</span></td>
                  </tr>)}
            </tbody>
          </table>
        </div>
        <footer style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: 13, borderTop: "1px solid #eaecf0", fontSize: 12, color: "#667085" }}>
          <span>{data ? `${data.pagination.total.toLocaleString()} records · Page ${data.pagination.page} of ${data.pagination.pages}` : ""}</span>
          <div style={{ display: "flex", gap: 7 }}><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</button><button type="button" disabled={!data || page >= data.pagination.pages || loading} onClick={() => setPage((current) => current + 1)}>Next</button></div>
        </footer>
      </section>
    </div>
  );
}
