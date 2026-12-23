import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { ensureAccountingLedger, postJournal } from "@/lib/accountingLedger";
import { sql } from "@/lib/db";
import { getAdminContext, logAdminAction } from "@/lib/adminPlatform";

function validDate(value:unknown){if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const parsed=new Date(`${value}T00:00:00Z`);return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;}

export async function GET(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.read")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await ensureAccountingLedger();
  const journals = await sql`
    SELECT j.id, j.source_type, j.source_id, j.description, j.occurred_at,
      j.posted_at, j.posted_by_email,
      COALESCE(json_agg(json_build_object(
        'accountCode', a.code, 'accountName', a.name,
        'accountType', a.account_type, 'debitMinor', l.debit_minor::text,
        'creditMinor', l.credit_minor::text, 'lineDescription', l.description
      ) ORDER BY l.id) FILTER (WHERE l.id IS NOT NULL), '[]'::json) AS lines
    FROM accounting_journals j
    LEFT JOIN accounting_journal_lines l ON l.journal_id = j.id
    LEFT JOIN accounting_accounts a ON a.id = l.account_id
    GROUP BY j.id
    ORDER BY j.occurred_at DESC, j.id DESC
    LIMIT 100
  `;
  const accounts = await sql`
    SELECT a.code, a.name, a.account_type,
      CASE WHEN a.account_type IN ('liability','equity','revenue')
        THEN COALESCE(SUM(l.credit_minor - l.debit_minor), 0)
        ELSE COALESCE(SUM(l.debit_minor - l.credit_minor), 0)
      END::text AS normal_balance_minor
    FROM accounting_accounts a
    LEFT JOIN accounting_journal_lines l ON l.account_id = a.id
    LEFT JOIN accounting_journals j ON j.id = l.journal_id AND j.status = 'posted'
    WHERE a.active = TRUE
    GROUP BY a.id
    ORDER BY a.code
  `;
  const actor=await getAdminContext();
  const drafts=await sql`SELECT id,description,occurred_at,status,lines,created_by,created_by_email,approved_by,approved_by_email,created_at FROM accounting_journal_drafts ORDER BY created_at DESC,id DESC LIMIT 100`;
  return NextResponse.json({ journals, accounts, drafts, currency: "NGN", amountUnit: "kobo", postedOnly: true, canManage: Boolean(actor && (actor.role === "super_admin" || actor.role === "finance")) });
}

export async function POST(request: NextRequest) {
  if (!await checkAdminAuth(request, "economy.manage")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await ensureAccountingLedger();
  const body = await request.json().catch(() => ({}));
  const actor=await getAdminContext();
  if(body.action==="manual_draft"){
    const description=typeof body.description==="string"?body.description.trim().slice(0,500):"";
    const date=validDate(body.date)?body.date:"";
    if(!description||!date||!Array.isArray(body.lines)||body.lines.length<2||body.lines.length>30)return NextResponse.json({error:"Provide a description, date, and 2 to 30 balanced journal lines."},{status:400});
    const lines=[] as {accountCode:string;debitMinor:string;creditMinor:string;description:string}[];
    for(const input of body.lines){
      const accountCode=String(input.accountCode||"").trim();
      const amount=(value:unknown)=>{const m=/^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value??""));return m?(BigInt(m[1])*BigInt(100)+BigInt((m[2]??"").padEnd(2,"0"))).toString():null;};
      const debit=amount(input.debitNaira);const credit=amount(input.creditNaira);
      if(!accountCode||!debit||!credit||((BigInt(debit)>BigInt(0))===(BigInt(credit)>BigInt(0))))return NextResponse.json({error:"Each line must name an account and contain only one positive debit or credit amount."},{status:400});
      lines.push({accountCode,debitMinor:debit,creditMinor:credit,description:String(input.description||"").slice(0,240)});
    }
    const accounts=await sql`SELECT code FROM accounting_accounts WHERE active=TRUE AND currency='NGN' AND code=ANY(${lines.map(line=>line.accountCode)})`;
    if(accounts.length!==new Set(lines.map(line=>line.accountCode)).size)return NextResponse.json({error:"One or more accounts are inactive or unavailable."},{status:400});
    const debits=lines.reduce((sum,line)=>sum+BigInt(line.debitMinor),BigInt(0));const credits=lines.reduce((sum,line)=>sum+BigInt(line.creditMinor),BigInt(0));
    if(debits===BigInt(0)||debits!==credits)return NextResponse.json({error:"Draft journal debits and credits must balance exactly."},{status:400});
    const row=await sql`INSERT INTO accounting_journal_drafts(description,occurred_at,lines,created_by,created_by_email)
      VALUES(${description},${new Date(`${date}T12:00:00Z`).toISOString()},${JSON.stringify(lines)}::jsonb,${actor?.id??null},${actor?.email??"system"}) RETURNING id`;
    await logAdminAction({action:"accounting.journal_draft_created",entityType:"journal_draft",entityId:row[0].id,after:{description,date,lines}},actor);
    return NextResponse.json({ok:true,id:String(row[0].id)},{status:201});
  }
  if(body.action!=="reverse")return NextResponse.json({error:"Unknown journal action."},{status:400});
  const journalId = Number(body.journalId);
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0,500) : "";
  if (!Number.isInteger(journalId) || journalId <= 0 || !reason) return NextResponse.json({ error: "A journal ID and reversal reason are required." }, { status: 400 });
  const rows = await sql`SELECT j.id,j.source_type,j.description,j.occurred_at,j.reverses_journal_id,
    COALESCE(json_agg(json_build_object('accountCode',a.code,'debitMinor',l.debit_minor::text,'creditMinor',l.credit_minor::text,'description',l.description) ORDER BY l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
    FROM accounting_journals j LEFT JOIN accounting_journal_lines l ON l.journal_id=j.id LEFT JOIN accounting_accounts a ON a.id=l.account_id
    WHERE j.id=${journalId} AND j.status='posted' GROUP BY j.id`;
  const original=rows[0];
  if (!original) return NextResponse.json({ error: "Posted journal not found." }, { status: 404 });
  if (original.reverses_journal_id || original.source_type === "journal_reversal") return NextResponse.json({ error: "A reversal journal cannot itself be reversed from this workflow." }, { status: 409 });
  try {
    const result=await postJournal({sourceType:"journal_reversal",sourceId:String(journalId),description:`Reversal of journal ${journalId}: ${reason}`,occurredAt:new Date(),actorId:actor?.id,actorEmail:actor?.email,reversesJournalId:journalId,
      lines:(original.lines as {accountCode:string;debitMinor:string;creditMinor:string;description:string}[]).map(line=>({accountCode:line.accountCode,debitMinor:line.creditMinor,creditMinor:line.debitMinor,description:`Reversal: ${line.description}`}))});
    await logAdminAction({action:"accounting.journal_reversed",entityType:"journal",entityId:journalId,before:{sourceType:original.source_type,description:original.description},after:{reversalJournalId:result.id},reason},actor);
    return NextResponse.json({ok:true,reversalJournalId:result.id,duplicate:result.duplicate});
  } catch (error) {
    const message=error instanceof Error?error.message:"Journal reversal failed.";
    if (message.includes("duplicate key")||message.includes("unique")) return NextResponse.json({error:"This journal already has a reversal."},{status:409});
    return NextResponse.json({error:message},{status:409});
  }
}

export async function PATCH(request:NextRequest){
  if(!await checkAdminAuth(request,"economy.manage"))return NextResponse.json({error:"Unauthorized"},{status:401});
  await ensureAccountingLedger();const body=await request.json().catch(()=>({}));const actor=await getAdminContext();const id=Number(body.id);
  const rows=await sql`SELECT id,description,occurred_at,lines,status,created_by FROM accounting_journal_drafts WHERE id=${id}`;const draft=rows[0];if(!draft)return NextResponse.json({error:"Journal draft not found."},{status:404});
  if(body.action==="reject"){
    if(draft.status!=="draft")return NextResponse.json({error:"Only draft journals can be rejected."},{status:409});
    const updated=await sql`UPDATE accounting_journal_drafts SET status='rejected',approved_by=${actor?.id??null},approved_by_email=${actor?.email??"system"},updated_at=NOW() WHERE id=${id} AND status='draft' RETURNING id`;
    if(!updated[0])return NextResponse.json({error:"Journal draft changed before rejection."},{status:409});
    await logAdminAction({action:"accounting.journal_draft_rejected",entityType:"journal_draft",entityId:id,before:{status:draft.status},after:{status:"rejected"},reason:String(body.reason??"")},actor);return NextResponse.json({ok:true});
  }
  if(body.action!=="approve")return NextResponse.json({error:"Unknown journal draft action."},{status:400});
  if(draft.created_by!==null&&Number(draft.created_by)===actor?.id)return NextResponse.json({error:"A different administrator must approve this journal."},{status:403});
  if(draft.status==="draft")await sql`UPDATE accounting_journal_drafts SET status='approving',updated_at=NOW() WHERE id=${id} AND status='draft'`;
  const current=await sql`SELECT status FROM accounting_journal_drafts WHERE id=${id}`;if(current[0]?.status==="posted")return NextResponse.json({ok:true,duplicate:true});if(current[0]?.status!=="approving")return NextResponse.json({error:"Only draft journals can be approved."},{status:409});
  const result=await postJournal({sourceType:"manual_adjustment",sourceId:String(id),description:String(draft.description),occurredAt:new Date(draft.occurred_at),actorId:actor?.id,actorEmail:actor?.email,lines:draft.lines as {accountCode:string;debitMinor:string;creditMinor:string;description:string}[]});
  await sql`UPDATE accounting_journal_drafts SET status='posted',approved_by=${actor?.id??null},approved_by_email=${actor?.email??"system"},updated_at=NOW() WHERE id=${id} AND status='approving'`;
  await logAdminAction({action:"accounting.journal_draft_posted",entityType:"journal_draft",entityId:id,after:{status:"posted",journalId:result.id}},actor);return NextResponse.json({ok:true,journalId:result.id});
}
