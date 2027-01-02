import { sendNotification, setVapidDetails } from "web-push";
import { sql } from "@/lib/db";
import { sendNativePush } from "@/lib/nativePush";
import { isOneSignalPushConfigured, sendOneSignalPush } from "@/lib/oneSignalPush";

export type ContributorPushPayload = { title: string; body: string; url?: string; tag?: string; kind?: string };
export type ContributorPushSubscription = {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
};

export function getVapidPublicKey() {
  return process.env.VAPID_PUBLIC_KEY?.trim() || "";
}

export function isWebPushConfigured() {
  return Boolean(getVapidPublicKey() && process.env.VAPID_PRIVATE_KEY?.trim());
}

export async function ensureContributorPushSubscriptionsTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS contributor_push_subscriptions (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE contributor_push_subscriptions ALTER COLUMN user_id DROP NOT NULL`;
  await sql`ALTER TABLE contributor_push_subscriptions ADD COLUMN IF NOT EXISTS business_id INT REFERENCES businesses(id) ON DELETE CASCADE`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS contributor_push_subscriptions_user_endpoint_unique ON contributor_push_subscriptions(user_id, endpoint) WHERE user_id IS NOT NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS contributor_push_subscriptions_business_endpoint_unique ON contributor_push_subscriptions(business_id, endpoint) WHERE business_id IS NOT NULL`;
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contributor_push_subscriptions_actor_check' AND conrelid='contributor_push_subscriptions'::regclass) THEN ALTER TABLE contributor_push_subscriptions ADD CONSTRAINT contributor_push_subscriptions_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`;
  await sql`CREATE INDEX IF NOT EXISTS contributor_push_subscriptions_user_idx ON contributor_push_subscriptions(user_id)`;
}

export async function saveContributorPushSubscription(userId: number, subscription: ContributorPushSubscription) {
  await ensureContributorPushSubscriptionsTable();
  await sql`
    INSERT INTO contributor_push_subscriptions (user_id, endpoint, subscription)
    VALUES (${userId}, ${subscription.endpoint}, ${JSON.stringify(subscription)}::jsonb)
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, subscription = EXCLUDED.subscription, updated_at = NOW()
  `;
}

export async function removeContributorPushSubscription(userId: number, endpoint: string) {
  await ensureContributorPushSubscriptionsTable();
  await sql`DELETE FROM contributor_push_subscriptions WHERE user_id = ${userId} AND endpoint = ${endpoint}`;
}

export async function saveBusinessPushSubscription(businessId: number, subscription: ContributorPushSubscription) {
  await ensureContributorPushSubscriptionsTable();
  await sql`
    INSERT INTO contributor_push_subscriptions (user_id, business_id, endpoint, subscription)
    VALUES (NULL, ${businessId}, ${subscription.endpoint}, ${JSON.stringify(subscription)}::jsonb)
    ON CONFLICT (endpoint) DO UPDATE SET user_id = NULL, business_id = EXCLUDED.business_id, subscription = EXCLUDED.subscription, updated_at = NOW()
  `;
}

export async function removeBusinessPushSubscription(businessId: number, endpoint: string) {
  await ensureContributorPushSubscriptionsTable();
  await sql`DELETE FROM contributor_push_subscriptions WHERE business_id = ${businessId} AND endpoint = ${endpoint}`;
}

export async function sendContributorPush(userId: number, payload: ContributorPushPayload) {
  return sendCreatorPush("contributor", userId, payload);
}

export async function sendBusinessPush(businessId: number, payload: ContributorPushPayload) {
  return sendCreatorPush("business", businessId, payload);
}

export async function sendContributorPushFallback(userId: number, payload: ContributorPushPayload) {
  return sendCreatorPush("contributor", userId, payload, false);
}

export async function sendBusinessPushFallback(businessId: number, payload: ContributorPushPayload) {
  return sendCreatorPush("business", businessId, payload, false);
}

async function sendCreatorPush(actorType: "contributor" | "business", actorId: number, payload: ContributorPushPayload, tryOneSignal = true) {
  const oneSignalAccepted = tryOneSignal && isOneSignalPushConfigured()
    ? await sendOneSignalPush(actorType, actorId, payload)
    : false;
  if (!oneSignalAccepted) await sendNativePush(actorType, actorId, payload);
  if (!isWebPushConfigured()) return;
  try {
    await ensureContributorPushSubscriptionsTable();
    const rows = actorType === "business"
      ? await sql`SELECT endpoint, subscription FROM contributor_push_subscriptions WHERE business_id = ${actorId}`
      : await sql`SELECT endpoint, subscription FROM contributor_push_subscriptions WHERE user_id = ${actorId}`;
    if (!rows.length) return;
    setVapidDetails(process.env.VAPID_SUBJECT?.trim() || "mailto:support@qeixova.com", getVapidPublicKey(), process.env.VAPID_PRIVATE_KEY!.trim());
    await Promise.allSettled(rows.map(async (row) => {
      try {
        await sendNotification(row.subscription as ContributorPushSubscription, JSON.stringify(payload), { TTL: 60, urgency: "high" });
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          if (actorType === "business") await removeBusinessPushSubscription(actorId, String(row.endpoint));
          else await removeContributorPushSubscription(actorId, String(row.endpoint));
        }
        else console.error("Contributor push delivery failed:", error);
      }
    }));
  } catch (error) {
    console.error("Contributor push delivery failed:", error);
  }
}
