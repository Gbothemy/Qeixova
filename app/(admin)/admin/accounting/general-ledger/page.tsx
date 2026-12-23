"use client";

import { useEffect, useState } from "react";

type JournalLine = { accountCode: string; accountName: string; accountType: string; debitMinor: string; creditMinor: string; lineDescription: string };
type Journal = { id: string; source_type: string; source_id: string; description: string; occurred_at: string; posted_at: string; posted_by_email: string; lines: JournalLine[] };
type Account = { code: string; name: string; account_type: string; normal_balance_minor: string };
type JournalDraft = { id:string|number;description:string;occurred_at:string;status:string;lines:{accountCode:string;debitMinor:string;creditMinor:string;description:string}[];created_by:number|null };
type LedgerData = { journals: Journal[]; accounts: Account[]; drafts:JournalDraft[]; currency: string; amountUnit: string; canManage?: boolean };

const ngn = (minor: string) => {
  const signedAmount = BigInt(minor || "0");
  const amount = signedAmount < BigInt(0) ? -signedAmount : signedAmount;
  const whole = amount / BigInt(100);
  const fraction = String(amount % BigInt(100)).padStart(2, "0");
  return `${signedAmount < BigInt(0) ? "−" : ""}₦${new Intl.NumberFormat("en-NG").format(whole)}.${fraction}`;
};
const card: React.CSSProperties = { background: "var(--qeixova-color-ff-ff-ff)", border: "1px solid var(--qeixova-color-e5-e7-eb)", borderRadius: 14, padding: 18 };

export default function GeneralLedgerPage() {
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draftDescription,setDraftDescription]=useState("");
  const [draftDate,setDraftDate]=useState(new Date().toISOString().slice(0,10));
  const [draftLines,setDraftLines]=useState([{accountCode:"",debitNaira:"",creditNaira:"",description:""},{accountCode:"",debitNaira:"",creditNaira:"",description:""}]);
  useEffect(() => {
    fetch("/api/admin/accounting/general-ledger", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "General ledger could not be loaded.");
        setData(body as LedgerData);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "General ledger could not be loaded."));
  }, []);

  async function reverseJournal(journal: Journal) {
    const reason = window.prompt(`Reason for reversing journal ${journal.id}?`);
    if (!reason?.trim()) return;
    setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/accounting/general-ledger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ journalId: journal.id, reason }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Journal could not be reversed.");
      setNotice(`Reversal journal ${result.reversalJournalId} posted.`);
      const refresh = await fetch("/api/admin/accounting/general-ledger", { cache: "no-store" });
      const ledger = await refresh.json();
      if (refresh.ok) setData(ledger as LedgerData);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Journal could not be reversed."); }
  }

  async function saveJournalDraft(event:React.FormEvent<HTMLFormElement>){event.preventDefault();setError("");setNotice("");const response=await fetch("/api/admin/accounting/general-ledger",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"manual_draft",description:draftDescription,date:draftDate,lines:draftLines})});const result=await response.json();if(!response.ok){setError(result.error||"Journal draft could not be saved.");return;}setDraftDescription("");setDraftLines([{accountCode:"",debitNaira:"",creditNaira:"",description:""},{accountCode:"",debitNaira:"",creditNaira:"",description:""}]);setNotice(`Journal draft ${result.id} saved for independent approval.`);const refresh=await fetch("/api/admin/accounting/general-ledger",{cache:"no-store"});const ledger=await refresh.json();if(refresh.ok)setData(ledger as LedgerData);}
  async function reviewJournalDraft(draft:JournalDraft,action:"approve"|"reject"){const reason=action==="reject"?window.prompt("Reason for rejection?")||"":"";if(action==="reject"&&!reason)return;setError("");const response=await fetch("/api/admin/accounting/general-ledger",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:draft.id,action,reason})});const result=await response.json();if(!response.ok){setError(result.error||"Journal draft could not be updated.");return;}setNotice(action==="approve"?`Journal draft ${draft.id} posted.`:`Journal draft ${draft.id} rejected.`);const refresh=await fetch("/api/admin/accounting/general-ledger",{cache:"no-store"});const ledger=await refresh.json();if(refresh.ok)setData(ledger as LedgerData);}

  return <div className="adminPage" style={{ display: "grid", gap: 18 }}>
    <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
      <div><p style={{ margin: "0 0 6px", color: "#149447", fontSize: 11, fontWeight: 800, textTransform: "uppercase" }}>Finance · Posted journals</p><h1 style={{ margin: 0, fontSize: 27, fontWeight: 800 }}>General ledger</h1></div>
      <a href="/admin/accounting" style={{ ...card, padding: "10px 14px", textDecoration: "none", fontSize: 13, fontWeight: 750 }}>Back to accounting</a>
    </header>
    <div role="note" style={{ ...card, background: "#fffbeb", borderColor: "#f6d98b", color: "#754c00", fontSize: 12, lineHeight: 1.55 }}>
      This is the new posted NGN double-entry ledger. Only journals created by explicit accounting integrations appear here; existing QLT wallet and cashbook history has not been backfilled or converted into NGN.
    </div>
    {error && <div role="alert" style={{ ...card, color: "#b42318" }}>{error}</div>}
    {notice && <div role="status" style={{ ...card, color: "#027a48" }}>{notice}</div>}
    {data?.canManage&&<section style={{...card,display:"grid",gap:12}}><h2 style={{margin:0,fontSize:16}}>Manual journal adjustment</h2><p style={{margin:0,fontSize:12,color:"#667085"}}>For opening balances and accountant-approved adjustments. Enter exact balanced NGN lines; a different administrator must approve before posting.</p><form onSubmit={saveJournalDraft} style={{display:"grid",gap:10}}><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))",gap:8}}><input required placeholder="Journal description" value={draftDescription} onChange={e=>setDraftDescription(e.target.value)} style={{padding:10,border:"1px solid #d0d5dd",borderRadius:8}}/><input required type="date" value={draftDate} onChange={e=>setDraftDate(e.target.value)} style={{padding:10,border:"1px solid #d0d5dd",borderRadius:8}}/></div>{draftLines.map((line,index)=><div key={index} style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:8}}><select required value={line.accountCode} onChange={e=>setDraftLines(draftLines.map((x,i)=>i===index?{...x,accountCode:e.target.value}:x))} style={{padding:9,border:"1px solid #d0d5dd",borderRadius:8}}><option value="">Select account</option>{data.accounts.map(account=><option key={account.code} value={account.code}>{account.code} · {account.name}</option>)}</select><input placeholder="Debit NGN" inputMode="decimal" value={line.debitNaira} onChange={e=>setDraftLines(draftLines.map((x,i)=>i===index?{...x,debitNaira:e.target.value}:x))} style={{padding:9,border:"1px solid #d0d5dd",borderRadius:8}}/><input placeholder="Credit NGN" inputMode="decimal" value={line.creditNaira} onChange={e=>setDraftLines(draftLines.map((x,i)=>i===index?{...x,creditNaira:e.target.value}:x))} style={{padding:9,border:"1px solid #d0d5dd",borderRadius:8}}/><input placeholder="Line memo" value={line.description} onChange={e=>setDraftLines(draftLines.map((x,i)=>i===index?{...x,description:e.target.value}:x))} style={{padding:9,border:"1px solid #d0d5dd",borderRadius:8}}/>{draftLines.length>2&&<button type="button" onClick={()=>setDraftLines(draftLines.filter((_,i)=>i!==index))}>Remove line</button>}</div>)}<div style={{display:"flex",gap:8}}><button type="button" onClick={()=>setDraftLines([...draftLines,{accountCode:"",debitNaira:"",creditNaira:"",description:""}])}>Add line</button><button type="submit" style={{border:0,borderRadius:8,padding:"9px 13px",background:"#13271b",color:"white",fontWeight:800}}>Save journal draft</button></div></form><h3 style={{margin:"8px 0 0",fontSize:14}}>Journal drafts</h3>{data.drafts.filter(draft=>draft.status==="draft"||draft.status==="approving").map(draft=><div key={draft.id} style={{borderTop:"1px solid #eee",paddingTop:10,display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><span><strong>{draft.description}</strong><small style={{display:"block",color:"#667085"}}>{String(draft.occurred_at).slice(0,10)} · {draft.status} · {draft.lines.length} lines</small></span>{draft.status==="draft"&&<span><button onClick={()=>void reviewJournalDraft(draft,"approve")}>Approve & post</button> <button onClick={()=>void reviewJournalDraft(draft,"reject")}>Reject</button></span>}</div>)}</section>}
    <section style={{ ...card, overflowX: "auto" }}>
      <h2 style={{ margin: "0 0 14px", fontSize: 16 }}>Chart of accounts</h2>
      <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 650, fontSize: 12 }}><thead><tr>{["Code", "Account", "Type", "Normal balance"].map((x) => <th key={x} style={{ textAlign: "left", padding: 10, borderBottom: "1px solid #e5e7eb", color: "#667085" }}>{x}</th>)}</tr></thead><tbody>{data?.accounts.map((a) => <tr key={a.code}><td style={{ padding: 10, borderBottom: "1px solid #eee" }}>{a.code}</td><td style={{ padding: 10, borderBottom: "1px solid #eee" }}>{a.name}</td><td style={{ padding: 10, borderBottom: "1px solid #eee", textTransform: "capitalize" }}>{a.account_type}</td><td style={{ padding: 10, borderBottom: "1px solid #eee" }}>{ngn(a.normal_balance_minor)}</td></tr>)}</tbody></table>
    </section>
    <section style={{ ...card, overflowX: "auto" }}>
      <h2 style={{ margin: "0 0 14px", fontSize: 16 }}>Latest posted journals</h2>
      {!data && !error ? <p style={{ color: "#667085", fontSize: 13 }}>Loading posted journals…</p> : null}
      {data?.journals.length === 0 && <p style={{ color: "#667085", fontSize: 13 }}>No NGN journals have been posted yet.</p>}
      {data?.journals.map((journal) => <article key={journal.id} style={{ padding: "14px 0", borderTop: "1px solid #eee" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, marginBottom: 10 }}><strong>{journal.description}</strong><span style={{ color: "#667085", fontSize: 12 }}>{new Date(journal.occurred_at).toLocaleString()} · {journal.source_type}:{journal.source_id}{data?.canManage&&journal.source_type!=="journal_reversal"&&<button type="button" onClick={()=>void reverseJournal(journal)} style={{marginLeft:10,border:"1px solid #d0d5dd",borderRadius:7,padding:"5px 8px",background:"white",cursor:"pointer"}}>Reverse</button>}</span></div>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 560, fontSize: 12 }}><thead><tr>{["Account", "Description", "Debit", "Credit"].map((x) => <th key={x} style={{ textAlign: "left", padding: "7px 8px", color: "#667085" }}>{x}</th>)}</tr></thead><tbody>{journal.lines.map((line, index) => <tr key={`${journal.id}-${index}`}><td style={{ padding: 8 }}>{line.accountCode} · {line.accountName}</td><td style={{ padding: 8 }}>{line.lineDescription}</td><td style={{ padding: 8 }}>{line.debitMinor !== "0" ? ngn(line.debitMinor) : "—"}</td><td style={{ padding: 8 }}>{line.creditMinor !== "0" ? ngn(line.creditMinor) : "—"}</td></tr>)}</tbody></table>
      </article>)}
    </section>
  </div>;
}
