import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { ensureAccountingRevenue } from "@/lib/accountingRevenue";
import { getAdminContext, logAdminAction } from "@/lib/adminPlatform";
import { postJournal, type JournalLineInput } from "@/lib/accountingLedger";
import { sql } from "@/lib/db";

function toMinor(value: unknown) { const m=/^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value??"")); return m?(BigInt(m[1])*BigInt(100)+BigInt((m[2]??"").padEnd(2,"0"))).toString():null; }
const date=(value:unknown)=>{if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return"";const parsed=new Date(`${value}T00:00:00Z`);return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value?value:"";};

export async function GET(request:NextRequest){
 if(!await checkAdminAuth(request,"economy.read"))return NextResponse.json({error:"Unauthorized"},{status:401});
 await ensureAccountingRevenue(); const p=request.nextUrl.searchParams;const search=(p.get("search")||"").trim().slice(0,120);const category=Number(p.get("category")||0);const status=p.get("status")||"";
 const from=date(p.get("from"))||null;const to=date(p.get("to"))||null;
 const [revenues,categories]=await Promise.all([
  sql`SELECT r.*,c.name AS category,c.revenue_account_code FROM accounting_revenues r JOIN accounting_revenue_categories c ON c.id=r.category_id
   WHERE (${search}='' OR r.title ILIKE ${`%${search}%`} OR r.counterparty ILIKE ${`%${search}%`} OR COALESCE(r.transaction_reference,'') ILIKE ${`%${search}%`})
   AND (${category}<=0 OR r.category_id=${category}) AND (${status}='' OR r.status=${status}) AND (${from}::date IS NULL OR r.recognition_date>=${from}::date) AND (${to}::date IS NULL OR r.recognition_date<=${to}::date)
   ORDER BY r.recognition_date DESC,r.id DESC LIMIT 500`,
  sql`SELECT id,name,revenue_account_code FROM accounting_revenue_categories WHERE active=TRUE ORDER BY name`,
 ]);
 return NextResponse.json({revenues,categories,currency:"NGN",amountUnit:"kobo"});
}

export async function POST(request:NextRequest){
 if(!await checkAdminAuth(request,"economy.manage"))return NextResponse.json({error:"Unauthorized"},{status:401});
 await ensureAccountingRevenue();const actor=await getAdminContext();const body=await request.json().catch(()=>({}));
 if(body.action==="add_category"){
  const name=typeof body.name==="string"?body.name.trim().slice(0,100):"";const account=String(body.accountCode||"4040");
  const valid=await sql`SELECT code FROM accounting_accounts WHERE code=${account} AND account_type='revenue' AND active=TRUE`;
  if(!name||!valid[0])return NextResponse.json({error:"Name and active revenue account are required."},{status:400});
  const row=await sql`INSERT INTO accounting_revenue_categories(name,revenue_account_code) VALUES(${name},${account}) ON CONFLICT(name) DO NOTHING RETURNING id`;
  if(!row[0])return NextResponse.json({error:"Revenue category already exists."},{status:409});
  await logAdminAction({action:"accounting.revenue_category_created",entityType:"revenue_category",entityId:row[0].id,after:{name,account} },actor);return NextResponse.json({ok:true,id:String(row[0].id)},{status:201});
 }
 const title=typeof body.title==="string"?body.title.trim().slice(0,180):"";const gross=toMinor(body.grossNaira);const fee=toMinor(body.processingFeeNaira||"0");const tax=toMinor(body.taxNaira||"0");const categoryId=Number(body.categoryId);const receivedAt=date(body.receivedAt);const recognitionDate=date(body.recognitionDate);const reference=String(body.reference??"").slice(0,180).trim();
 const account=String(body.paymentAccountCode||"");const category=await sql`SELECT id FROM accounting_revenue_categories WHERE id=${categoryId} AND active=TRUE`;const cash=await sql`SELECT code FROM accounting_accounts WHERE code=${account} AND code IN ('1010','1020','1030') AND account_type='asset' AND active=TRUE`;
 if(!title||!gross||gross==="0"||!fee||!tax||!receivedAt||!recognitionDate||!category[0]||!cash[0]||BigInt(fee)+BigInt(tax)>BigInt(gross))return NextResponse.json({error:"Enter valid NGN gross, fee, tax, received and recognition dates, category, and cash/clearing account. Fee plus tax cannot exceed gross."},{status:400});
 const row=await sql`INSERT INTO accounting_revenues(title,category_id,counterparty,campaign_id,transaction_reference,description,gross_minor,processing_fee_minor,tax_minor,payment_account_code,received_at,recognition_date,created_by,created_by_email)
  VALUES(${title},${categoryId},${String(body.counterparty??"").slice(0,180)},${Number(body.campaignId)||null},${reference||null},${String(body.description??"").slice(0,2000)},${gross},${fee},${tax},${account},${receivedAt},${recognitionDate},${actor?.id??null},${actor?.email??"system"})
  ON CONFLICT(transaction_reference) WHERE transaction_reference IS NOT NULL AND transaction_reference<>'' DO NOTHING RETURNING id`;
 if(!row[0])return NextResponse.json({error:"A revenue record already uses this transaction reference."},{status:409});
 await logAdminAction({action:"accounting.revenue_draft_created",entityType:"revenue",entityId:row[0].id,after:{title,gross,fee,tax,categoryId,receivedAt,recognitionDate} },actor);return NextResponse.json({ok:true,id:String(row[0].id)},{status:201});
}

export async function PATCH(request:NextRequest){
 if(!await checkAdminAuth(request,"economy.manage"))return NextResponse.json({error:"Unauthorized"},{status:401});await ensureAccountingRevenue();const actor=await getAdminContext();const body=await request.json().catch(()=>({}));const id=Number(body.id);
 const rows=await sql`SELECT r.*,c.revenue_account_code,c.name AS category FROM accounting_revenues r JOIN accounting_revenue_categories c ON c.id=r.category_id WHERE r.id=${id}`;const revenue=rows[0];if(!revenue)return NextResponse.json({error:"Revenue record not found."},{status:404});
 if(body.action==="reject"){
  const changed=await sql`UPDATE accounting_revenues SET status='rejected',updated_at=NOW() WHERE id=${id} AND status='draft' RETURNING id`;
  if(!changed[0])return NextResponse.json({error:"Only draft income can be rejected."},{status:409});
  await logAdminAction({action:"accounting.revenue_rejected",entityType:"revenue",entityId:id,before:{status:revenue.status},after:{status:"rejected"},reason:String(body.reason??"")},actor);return NextResponse.json({ok:true});
 }
 if(body.action!=="approve")return NextResponse.json({error:"Unknown revenue action."},{status:400});
 if(revenue.created_by!==null&&Number(revenue.created_by)===actor?.id)return NextResponse.json({error:"A different administrator must approve this income record."},{status:403});
 if(revenue.status==="draft")await sql`UPDATE accounting_revenues SET status='approving',updated_at=NOW() WHERE id=${id} AND status='draft'`;
 const current=await sql`SELECT status FROM accounting_revenues WHERE id=${id}`;if(current[0]?.status==="posted")return NextResponse.json({ok:true,duplicate:true});if(current[0]?.status!=="approving")return NextResponse.json({error:"Only draft income can be approved."},{status:409});
 const gross=BigInt(String(revenue.gross_minor));const fee=BigInt(String(revenue.processing_fee_minor));const tax=BigInt(String(revenue.tax_minor));const earned=gross-tax;const net=gross-fee;
 const lines:JournalLineInput[]=[];
 if(net>BigInt(0))lines.push({accountCode:String(revenue.payment_account_code),debitMinor:net.toString(),description:`Net collection: ${revenue.transaction_reference||revenue.title}`});
 if(fee>BigInt(0))lines.push({accountCode:"5020",debitMinor:fee.toString(),description:"Payment processing charge"});
 if(tax>BigInt(0))lines.push({accountCode:"2030",creditMinor:tax.toString(),description:"Tax collected payable"});
 if(earned>BigInt(0))lines.push({accountCode:String(revenue.revenue_account_code),creditMinor:earned.toString(),description:revenue.title});
 await postJournal({sourceType:"registered_revenue",sourceId:String(id),description:`Recognized income: ${revenue.title}`,occurredAt:new Date(`${String(revenue.recognition_date).slice(0,10)}T12:00:00Z`),actorId:actor?.id,actorEmail:actor?.email,lines});
 await sql`UPDATE accounting_revenues SET status='posted',approved_by=${actor?.id??null},approved_by_email=${actor?.email??"system"},updated_at=NOW() WHERE id=${id} AND status='approving'`;
 await logAdminAction({action:"accounting.revenue_posted",entityType:"revenue",entityId:id,before:{status:revenue.status},after:{status:"posted",journalSource:`registered_revenue:${id}`,grossMinor:String(gross),taxMinor:String(tax),feeMinor:String(fee)}},actor);return NextResponse.json({ok:true});
}
