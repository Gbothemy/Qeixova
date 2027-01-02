import { NextRequest, NextResponse } from "next/server";
import { getBusinessSession } from "@/lib/businessAuth";
import { getSession } from "@/lib/auth";
import { ensureCreatorSchema } from "@/lib/contributorFeatures";
import { sql } from "@/lib/db";
import { ensurePremiumSubscriptionTable } from "@/lib/premium";
import { createContributorNotification } from "@/lib/contributorNotifications";
import { createBusinessNotification } from "@/lib/businessNotifications";
import { sendBusinessPush, sendContributorPush } from "@/lib/webPush";

async function actor() {
  const business = await getBusinessSession();
  if (business) return { type: "business" as const, id: business.businessId, name: business.name || "Business" };
  const contributor = await getSession();
  return contributor ? { type: "contributor" as const, id: contributor.userId, name: contributor.fullName || "Contributor" } : null;
}

let crossChatSchemaReady: Promise<void> | null = null;

function ensureCrossChatSchema() {
  if (!crossChatSchemaReady) crossChatSchemaReady = (async () => {
  await sql`CREATE TABLE IF NOT EXISTS creator_cross_conversations (
    id BIGSERIAL PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    contributor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    business_hidden BOOLEAN NOT NULL DEFAULT FALSE,
    contributor_hidden BOOLEAN NOT NULL DEFAULT FALSE,
    blocked BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (business_id, contributor_id)
  )`;
  await sql`CREATE TABLE IF NOT EXISTS creator_cross_messages (
    id BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES creator_cross_conversations(id) ON DELETE CASCADE,
    sender_type TEXT NOT NULL CHECK (sender_type IN ('business','contributor')),
    sender_id INTEGER NOT NULL,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    attachment_url TEXT,
    attachment_type TEXT,
    attachment_name TEXT,
    reply_to_id BIGINT REFERENCES creator_cross_messages(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    edited_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ
  )`;
  await sql`CREATE INDEX IF NOT EXISTS creator_cross_messages_thread_idx ON creator_cross_messages(conversation_id, created_at)`;
  await sql`CREATE TABLE IF NOT EXISTS creator_cross_reactions (
    message_id BIGINT NOT NULL REFERENCES creator_cross_messages(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('business','contributor')),
    actor_id INTEGER NOT NULL,
    emoji TEXT NOT NULL,
    PRIMARY KEY (message_id, actor_type, actor_id, emoji)
  )`;
  })().catch((error) => {
    crossChatSchemaReady = null;
    throw error;
  });
  return crossChatSchemaReady;
}

const signedId = (type: string, id: number) => type === "business" ? -Math.abs(id) : Math.abs(id);

export async function GET(request: NextRequest) {
  const current = await actor();
  if (!current) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await Promise.all([ensureCrossChatSchema(), ensureCreatorSchema(), ensurePremiumSubscriptionTable()]);
    const attachmentId = Number(request.nextUrl.searchParams.get("attachmentId"));
    if (Number.isSafeInteger(attachmentId) && attachmentId > 0) {
      const rows = await sql`SELECT m.attachment_url, m.attachment_type, m.attachment_name FROM creator_cross_messages m JOIN creator_cross_conversations c ON c.id=m.conversation_id
        WHERE m.id=${attachmentId} AND c.blocked=FALSE AND ((${current.type}='business' AND c.business_id=${current.id} AND c.business_hidden=FALSE) OR (${current.type}='contributor' AND c.contributor_id=${current.id} AND c.contributor_hidden=FALSE)) LIMIT 1`;
      const raw = rows[0]?.attachment_url;
      const match = typeof raw === "string" ? raw.match(/^data:(image\/(?:jpeg|png|webp)|video\/(?:mp4|webm|quicktime)|application\/pdf|audio\/(?:webm|mp4|ogg));base64,([A-Za-z0-9+/=]+)$/) : null;
      if (!match) return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
      return new NextResponse(Buffer.from(match[2], "base64"), { headers: { "Content-Type": match[1], "Content-Disposition": `${rows[0].attachment_type === "pdf" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(String(rows[0].attachment_name || "attachment").replace(/[\r\n]/g, ""))}`, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
    }
    const conversationId = Number(request.nextUrl.searchParams.get("conversationId"));
    if (Number.isSafeInteger(conversationId) && conversationId > 0) {
      const rows = await sql`SELECT c.id, c.created_at AS conversation_created_at, 'accepted' AS request_status, 0 AS initiated_by,
        CASE WHEN ${current.type}='business' THEN u.id ELSE -b.id END AS other_id,
        CASE WHEN ${current.type}='business' THEN u.full_name ELSE b.name END AS other_name,
        CASE WHEN ${current.type}='business' THEN u.avatar_url ELSE NULL END AS other_avatar_url,
        CASE WHEN ${current.type}='business' THEN u.bio ELSE b.industry END AS other_bio,
        CASE WHEN ${current.type}='business' THEN u.location ELSE NULL END AS other_location,
        CASE WHEN ${current.type}='business' THEN u.occupation ELSE NULL END AS other_occupation,
        CASE WHEN ${current.type}='business' THEN u.website ELSE b.website END AS other_website,
        (${current.type}='business') AS other_is_business,
        CASE WHEN ${current.type}='business' THEN EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.user_id=u.id AND p.business_id IS NULL AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW()))
          ELSE EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.business_id=b.id AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW())) END AS other_is_premium,
        c.blocked FROM creator_cross_conversations c JOIN users u ON u.id=c.contributor_id JOIN businesses b ON b.id=c.business_id
        WHERE c.id=${conversationId} AND ((${current.type}='business' AND c.business_id=${current.id} AND c.business_hidden=FALSE) OR (${current.type}='contributor' AND c.contributor_id=${current.id} AND c.contributor_hidden=FALSE)) LIMIT 1`;
      if (!rows.length || rows[0].blocked) return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
      await sql`UPDATE creator_cross_messages SET read_at=NOW() WHERE conversation_id=${conversationId} AND sender_type<>${current.type} AND read_at IS NULL`;
      const messages = await sql`SELECT m.id, m.sender_id, m.sender_type, m.body, m.attachment_url AS raw_attachment_url, m.attachment_type, m.attachment_name, m.reply_to_id, m.created_at, m.edited_at, m.read_at,
        CASE WHEN m.sender_type='business' THEN -m.sender_id ELSE m.sender_id END AS display_sender_id,
        COALESCE((SELECT json_agg(json_build_object('emoji',g.emoji,'count',g.c,'reacted',g.mine)) FROM (SELECT r.emoji,COUNT(*)::int c,BOOL_OR(r.actor_type=${current.type} AND r.actor_id=${current.id}) mine FROM creator_cross_reactions r WHERE r.message_id=m.id GROUP BY r.emoji) g),'[]'::json) AS reactions,
        COALESCE(NULLIF(BTRIM(reply.body),''),reply.attachment_name,'Attachment') AS reply_body,
        CASE WHEN reply.sender_type='business' THEN -reply.sender_id ELSE reply.sender_id END AS reply_sender_id,
        reply.attachment_type AS reply_attachment_type, reply.id AS reply_attachment_id
        FROM creator_cross_messages m LEFT JOIN creator_cross_messages reply ON reply.id=m.reply_to_id WHERE m.conversation_id=${conversationId} ORDER BY m.created_at DESC LIMIT 100`;
      return NextResponse.json({ conversation: { ...rows[0], id: Number(rows[0].id), initiated_by: 0, request_status: "accepted" }, messages: messages.reverse().map((m) => ({ ...m, id: Number(m.id), sender_id: Number(m.display_sender_id), reply_sender_id: m.reply_sender_id == null ? null : Number(m.reply_sender_id), attachment_url: m.raw_attachment_url ? `/api/creator-chat?attachmentId=${Number(m.id)}` : null, reply_attachment_url: m.reply_attachment_type === "audio" && m.reply_attachment_id ? `/api/creator-chat?attachmentId=${Number(m.reply_attachment_id)}` : null })) });
    }
    const rows = await sql`SELECT c.id, 'accepted' AS request_status, 0 AS initiated_by,
      CASE WHEN ${current.type}='business' THEN u.id ELSE -b.id END AS other_id,
      CASE WHEN ${current.type}='business' THEN u.full_name ELSE b.name END AS other_name,
      CASE WHEN ${current.type}='business' THEN u.avatar_url ELSE NULL END AS other_avatar_url,
      CASE WHEN ${current.type}='business' THEN EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.user_id=u.id AND p.business_id IS NULL AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW())) ELSE EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.business_id=b.id AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW())) END AS other_is_premium,
      COALESCE(NULLIF(BTRIM(last.body),''),CASE WHEN last.attachment_name IS NOT NULL THEN '📎 '||last.attachment_name END) AS last_message,last.created_at AS last_message_at,
      (SELECT COUNT(*)::int FROM creator_cross_messages unread WHERE unread.conversation_id=c.id AND unread.sender_type<>${current.type} AND unread.read_at IS NULL) AS unread_count
      FROM creator_cross_conversations c JOIN users u ON u.id=c.contributor_id JOIN businesses b ON b.id=c.business_id
      LEFT JOIN LATERAL (SELECT body,attachment_name,created_at FROM creator_cross_messages WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) last ON TRUE
      WHERE c.blocked=FALSE AND ((${current.type}='business' AND c.business_id=${current.id} AND c.business_hidden=FALSE) OR (${current.type}='contributor' AND c.contributor_id=${current.id} AND c.contributor_hidden=FALSE))
      ORDER BY COALESCE(last.created_at,c.created_at) DESC LIMIT 100`;
    const people = current.type === "business" ? await sql`SELECT u.id,u.full_name,u.avatar_url,EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.user_id=u.id AND p.business_id IS NULL AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW())) AS is_premium,FALSE AS is_business
      FROM users u WHERE COALESCE(u.email_verified,FALSE)=TRUE AND EXISTS(SELECT 1 FROM creator_business_follows f WHERE f.business_id=${current.id} AND f.creator_id=u.id) AND EXISTS(SELECT 1 FROM creator_business_followers f WHERE f.business_id=${current.id} AND f.follower_id=u.id) ORDER BY u.full_name LIMIT 200`
      : await sql`SELECT -b.id AS id,b.name AS full_name,NULL::text AS avatar_url,EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.business_id=b.id AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW())) AS is_premium,TRUE AS is_business
      FROM businesses b WHERE COALESCE(b.status,'active')<>'suspended' AND EXISTS(SELECT 1 FROM creator_business_followers f WHERE f.follower_id=${current.id} AND f.business_id=b.id) AND EXISTS(SELECT 1 FROM creator_business_follows f WHERE f.business_id=b.id AND f.creator_id=${current.id}) ORDER BY b.name LIMIT 200`;
    const conversations = rows.map((r) => ({ ...r, id: Number(r.id), other_id: Number(r.other_id), initiated_by: 0, unread_count: Number(r.unread_count), kind: "cross" }));
    return NextResponse.json({ conversations, requests: [], people: people.map((p) => ({ ...p, id: Number(p.id), is_business: Boolean(p.is_business) })) });
  } catch (error) {
    console.error("Creator cross-account chat load failed:", error);
    return NextResponse.json({ error: "Messages could not load right now." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const current = await actor();
  if (!current) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const payload = await request.json().catch(() => ({}));
  try {
    await ensureCrossChatSchema();
    if (payload.action === "start") {
      const recipientId = Number(payload.recipientId);
      const businessId = current.type === "business" ? current.id : Math.abs(recipientId);
      const contributorId = current.type === "contributor" ? current.id : recipientId;
      if (!Number.isSafeInteger(businessId) || businessId <= 0 || !Number.isSafeInteger(contributorId) || contributorId <= 0) return NextResponse.json({ error: "Choose a valid account to message." }, { status: 400 });
      const mutual = await sql`SELECT 1 WHERE EXISTS(SELECT 1 FROM creator_business_follows WHERE business_id=${businessId} AND creator_id=${contributorId}) AND EXISTS(SELECT 1 FROM creator_business_followers WHERE business_id=${businessId} AND follower_id=${contributorId})`;
      if (!mutual.length) return NextResponse.json({ error: "Follow each other to start a chat." }, { status: 403 });
      const rows = await sql`INSERT INTO creator_cross_conversations (business_id,contributor_id) VALUES (${businessId},${contributorId}) ON CONFLICT (business_id,contributor_id) DO UPDATE SET business_hidden=FALSE,contributor_hidden=FALSE WHERE creator_cross_conversations.blocked=FALSE RETURNING id`;
      if (!rows.length) return NextResponse.json({ error: "This chat is blocked." }, { status: 403 });
      return NextResponse.json({ ok: true, conversationId: Number(rows[0].id) });
    }
    const conversationId = Number(payload.conversationId);
    if (!Number.isSafeInteger(conversationId) || conversationId <= 0) return NextResponse.json({ error: "Conversation not found." }, { status: 400 });
    const access = await sql`SELECT * FROM creator_cross_conversations WHERE id=${conversationId} AND blocked=FALSE AND ((${current.type}='business' AND business_id=${current.id}) OR (${current.type}='contributor' AND contributor_id=${current.id})) LIMIT 1`;
    if (!access.length) return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    if (payload.action === "delete_conversation") {
      await sql`UPDATE creator_cross_conversations SET business_hidden=CASE WHEN ${current.type}='business' THEN TRUE ELSE business_hidden END,contributor_hidden=CASE WHEN ${current.type}='contributor' THEN TRUE ELSE contributor_hidden END WHERE id=${conversationId}`;
      return NextResponse.json({ ok: true });
    }
    if (payload.action === "block") {
      await sql`UPDATE creator_cross_conversations SET blocked=TRUE WHERE id=${conversationId}`;
      return NextResponse.json({ ok: true });
    }
    if (payload.action === "react") {
      const messageId=Number(payload.messageId),emoji=typeof payload.emoji==="string"?payload.emoji:"";
      const allowed=["❤️","😂","😮","👏","🔥","👍","🥹","🎉","😀","😄","😊","😍","😘","😎","🤔","😭","🙌","🙏","💯","✨","🤝","☕","🌈","🚀","🐈","🌻","💚","💙","💜","🧡","🥳","😢","🤗","💪","💐","🎂","🎊","✅","👀"];
      if(!Number.isSafeInteger(messageId)||messageId<=0||!allowed.includes(emoji)) return NextResponse.json({error:"Choose a supported reaction."},{status:400});
      const target=await sql`SELECT id FROM creator_cross_messages WHERE id=${messageId} AND conversation_id=${conversationId}`;
      if(!target.length) return NextResponse.json({error:"Message not found."},{status:404});
      const existing=await sql`SELECT 1 FROM creator_cross_reactions WHERE message_id=${messageId} AND actor_type=${current.type} AND actor_id=${current.id} AND emoji=${emoji}`;
      if(existing.length) await sql`DELETE FROM creator_cross_reactions WHERE message_id=${messageId} AND actor_type=${current.type} AND actor_id=${current.id} AND emoji=${emoji}`;
      else await sql`INSERT INTO creator_cross_reactions(message_id,actor_type,actor_id,emoji) VALUES(${messageId},${current.type},${current.id},${emoji}) ON CONFLICT DO NOTHING`;
      const reactions=await sql`SELECT emoji,COUNT(*)::int AS count,BOOL_OR(actor_type=${current.type} AND actor_id=${current.id}) AS reacted FROM creator_cross_reactions WHERE message_id=${messageId} GROUP BY emoji`;
      return NextResponse.json({ok:true,reactions});
    }
    if(payload.action==="edit"||payload.action==="delete") {
      const messageId=Number(payload.messageId);
      if(!Number.isSafeInteger(messageId)||messageId<=0) return NextResponse.json({error:"Message not found."},{status:400});
      const owned=await sql`SELECT id FROM creator_cross_messages WHERE id=${messageId} AND conversation_id=${conversationId} AND sender_type=${current.type} AND sender_id=${current.id}`;
      if(!owned.length) return NextResponse.json({error:"This message is no longer available to edit."},{status:404});
      if(payload.action==="delete") { await sql`DELETE FROM creator_cross_messages WHERE id=${messageId}`; return NextResponse.json({ok:true,messageId}); }
      const body=typeof payload.body==="string"?payload.body.trim():"";
      if(!body||body.length>2000) return NextResponse.json({error:"Edited messages must contain 1 to 2,000 characters."},{status:400});
      const rows=await sql`UPDATE creator_cross_messages SET body=${body},edited_at=NOW() WHERE id=${messageId} RETURNING id,sender_id,body,attachment_url,attachment_type,attachment_name,created_at,edited_at,read_at,reply_to_id`;
      return NextResponse.json({ok:true,message:{...rows[0],id:Number(rows[0].id),sender_id:signedId(current.type,Number(rows[0].sender_id)),attachment_url:rows[0].attachment_url?`/api/creator-chat?attachmentId=${messageId}`:null}});
    }
    if(payload.action!=="send") return NextResponse.json({error:"Unsupported chat action."},{status:400});
    const body=typeof payload.body==="string"?payload.body.trim():"",attachmentUrl=payload.attachmentUrl??null,attachmentType=payload.attachmentType??null,attachmentName=typeof payload.attachmentName==="string"?payload.attachmentName.trim().slice(0,120):null,replyToId=payload.replyToId==null?null:Number(payload.replyToId);
    if((!body&&!attachmentUrl)||body.length>2000) return NextResponse.json({error:"Write a message or attach a file. Messages can contain up to 2,000 characters."},{status:400});
    if(attachmentUrl!==null) {
      const valid=(attachmentType==="image"&&typeof attachmentUrl==="string"&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(attachmentUrl))||(attachmentType==="video"&&typeof attachmentUrl==="string"&&/^data:video\/(mp4|webm|quicktime);base64,[A-Za-z0-9+/=]+$/.test(attachmentUrl))||(attachmentType==="pdf"&&typeof attachmentUrl==="string"&&/^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/.test(attachmentUrl))||(attachmentType==="audio"&&typeof attachmentUrl==="string"&&/^data:audio\/(webm|mp4|ogg);base64,[A-Za-z0-9+/=]+$/.test(attachmentUrl));
      if(!valid||attachmentUrl.length>2800000||!attachmentName) return NextResponse.json({error:"Attach an image, video or PDF up to 2 MB, or record a voice note."},{status:400});
    }
    if(replyToId!==null) { const validReply=await sql`SELECT id FROM creator_cross_messages WHERE id=${replyToId} AND conversation_id=${conversationId}`; if(!validReply.length)return NextResponse.json({error:"That reply is no longer available."},{status:400}); }
    const rows=await sql`INSERT INTO creator_cross_messages(conversation_id,sender_type,sender_id,body,attachment_url,attachment_type,attachment_name,reply_to_id) VALUES(${conversationId},${current.type},${current.id},${body||" "},${attachmentUrl},${attachmentType},${attachmentName},${replyToId}) RETURNING id,sender_id,body,attachment_url,attachment_type,attachment_name,created_at,edited_at,read_at,reply_to_id`;
    await sql`UPDATE creator_cross_conversations SET business_hidden=FALSE,contributor_hidden=FALSE WHERE id=${conversationId}`;
    if(current.type==="business") {
        const href=`/messages?conversation=${conversationId}&kind=cross`;
        const title="New message from a business";
        const message=`${current.name}: ${(body||attachmentName||"sent an attachment").slice(0,100)}`;
        try { await createContributorNotification({userId:Number(access[0].contributor_id),type:"message",title,message,href}); }
        catch(error) { console.error("Creator cross-account in-app notification failed:",error); }
        await sendContributorPush(Number(access[0].contributor_id),{title,body:message,url:href,tag:`cross-message-${Number(rows[0].id)}`,kind:"message"});
      } else {
        const businessId=Number(access[0].business_id);
        const href=`/business/messages?conversation=${conversationId}`;
        const title="New message from a contributor";
        const message=`${current.name}: ${(body||attachmentName||"sent an attachment").slice(0,100)}`;
        try { await createBusinessNotification({businessId,type:"system",title,body:message,href,tone:"blue"}); }
        catch(error) { console.error("Creator cross-account in-app notification failed:",error); }
        await sendBusinessPush(businessId,{title,body:message,url:href,tag:`cross-message-${Number(rows[0].id)}`,kind:"message"});
      }
    return NextResponse.json({ok:true,message:{...rows[0],id:Number(rows[0].id),sender_id:signedId(current.type,Number(rows[0].sender_id)),attachment_url:rows[0].attachment_url?`/api/creator-chat?attachmentId=${Number(rows[0].id)}`:null,reply_body:null,reply_sender_id:null,reply_attachment_type:null,reply_attachment_url:null,reactions:[]}},{status:201});
  } catch(error) {
    console.error("Creator cross-account chat action failed:",error);
    return NextResponse.json({error:"That chat action could not be completed."},{status:503});
  }
}
