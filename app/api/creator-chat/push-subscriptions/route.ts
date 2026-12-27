import { NextRequest, NextResponse } from "next/server";
import { getBusinessSession } from "@/lib/businessAuth";
import { getSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ensureContributorPushSubscriptionsTable, getVapidPublicKey, isWebPushConfigured, removeBusinessPushSubscription, removeContributorPushSubscription, saveBusinessPushSubscription, saveContributorPushSubscription, type ContributorPushSubscription } from "@/lib/webPush";

async function currentActor() {
  const business = await getBusinessSession();
  if (business) return { type: "business" as const, id: business.businessId };
  const contributor = await getSession();
  return contributor ? { type: "contributor" as const, id: contributor.userId } : null;
}

export async function GET() {
  const actor = await currentActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await ensureContributorPushSubscriptionsTable();
    const rows = actor.type === "business"
      ? await sql`SELECT 1 FROM contributor_push_subscriptions WHERE business_id=${actor.id} LIMIT 1`
      : await sql`SELECT 1 FROM contributor_push_subscriptions WHERE user_id=${actor.id} LIMIT 1`;
    return NextResponse.json({ configured: isWebPushConfigured(), publicKey: getVapidPublicKey() || null, subscribed: rows.length > 0 });
  } catch {
    return NextResponse.json({ error: "Push notification settings could not load." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const actor = await currentActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (body.action === "unsubscribe") {
    const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
    if (!endpoint.startsWith("https://")) return NextResponse.json({ error: "Invalid push subscription." }, { status: 400 });
    if (actor.type === "business") await removeBusinessPushSubscription(actor.id, endpoint);
    else await removeContributorPushSubscription(actor.id, endpoint);
    return NextResponse.json({ ok: true });
  }
  if (!isWebPushConfigured()) return NextResponse.json({ error: "Browser notifications are not configured on the server yet." }, { status: 503 });
  const subscription = body.subscription as ContributorPushSubscription | undefined;
  if (!subscription || typeof subscription.endpoint !== "string" || !subscription.endpoint.startsWith("https://") || typeof subscription.keys?.p256dh !== "string" || typeof subscription.keys?.auth !== "string") {
    return NextResponse.json({ error: "Invalid push subscription." }, { status: 400 });
  }
  try {
    if (actor.type === "business") await saveBusinessPushSubscription(actor.id, subscription);
    else await saveContributorPushSubscription(actor.id, subscription);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "This device could not be registered for notifications." }, { status: 503 });
  }
}
