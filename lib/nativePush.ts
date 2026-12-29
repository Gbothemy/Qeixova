import jwt from "jsonwebtoken";
import { sql } from "@/lib/db";

type NativePushPayload = { title: string; body: string; url?: string; tag?: string; kind?: string };
type FirebaseServiceAccount = { project_id?: string; client_email?: string; private_key?: string };

let accessToken: { value: string; expiresAt: number } | null = null;

function getServiceAccount(): FirebaseServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as FirebaseServiceAccount;
    return value.project_id && value.client_email && value.private_key ? value : null;
  } catch {
    return null;
  }
}

async function getAccessToken(account: FirebaseServiceAccount) {
  if (accessToken && accessToken.expiresAt > Date.now() + 60_000) return accessToken.value;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 },
    account.private_key!,
    { algorithm: "RS256" },
  );
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Firebase OAuth returned ${response.status}`);
  const result = await response.json() as { access_token: string; expires_in: number };
  accessToken = { value: result.access_token, expiresAt: Date.now() + result.expires_in * 1000 };
  return result.access_token;
}

export async function ensureNativePushDevicesTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS native_push_devices (
      id BIGSERIAL PRIMARY KEY,
      user_id INT REFERENCES users(id) ON DELETE CASCADE,
      business_id INT REFERENCES businesses(id) ON DELETE CASCADE,
      fcm_token TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT native_push_devices_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL))
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS native_push_devices_user_idx ON native_push_devices(user_id) WHERE user_id IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS native_push_devices_business_idx ON native_push_devices(business_id) WHERE business_id IS NOT NULL`;
}

export async function saveNativePushDevice(actorType: "contributor" | "business", actorId: number, token: string) {
  await ensureNativePushDevicesTable();
  if (actorType === "business") {
    await sql`INSERT INTO native_push_devices(user_id,business_id,fcm_token) VALUES(NULL,${actorId},${token}) ON CONFLICT(fcm_token) DO UPDATE SET user_id=NULL,business_id=EXCLUDED.business_id,updated_at=NOW()`;
  } else {
    await sql`INSERT INTO native_push_devices(user_id,business_id,fcm_token) VALUES(${actorId},NULL,${token}) ON CONFLICT(fcm_token) DO UPDATE SET user_id=EXCLUDED.user_id,business_id=NULL,updated_at=NOW()`;
  }
}

export async function removeNativePushDevice(actorType: "contributor" | "business", actorId: number, token: string) {
  await ensureNativePushDevicesTable();
  if (actorType === "business") await sql`DELETE FROM native_push_devices WHERE business_id=${actorId} AND fcm_token=${token}`;
  else await sql`DELETE FROM native_push_devices WHERE user_id=${actorId} AND fcm_token=${token}`;
}

export async function sendNativePush(actorType: "contributor" | "business", actorId: number, payload: NativePushPayload) {
  const account = getServiceAccount();
  if (!account) return;
  try {
    await ensureNativePushDevicesTable();
    const rows = actorType === "business"
      ? await sql`SELECT id,fcm_token FROM native_push_devices WHERE business_id=${actorId}`
      : await sql`SELECT id,fcm_token FROM native_push_devices WHERE user_id=${actorId}`;
    if (!rows.length) return;
    const bearer = await getAccessToken(account);
    const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") || "https://www.qeixova.com";
    const targetUrl = new URL(payload.url || "/messages", appOrigin).toString();
    await Promise.allSettled(rows.map(async (row) => {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: {
          token: String(row.fcm_token),
          notification: { title: payload.title, body: payload.body },
          data: { url: targetUrl, target_url: targetUrl, tag: payload.tag || "qeixova-message", kind: payload.kind || "message" },
          android: { priority: "HIGH", notification: { channel_id: "qeixova_messages", click_action: "FLUTTER_NOTIFICATION_CLICK" } },
        } }),
        cache: "no-store",
      });
      if (response.ok) return;
      const detail = await response.text();
      if (response.status === 404 || detail.includes("UNREGISTERED")) {
        await sql`DELETE FROM native_push_devices WHERE id=${Number(row.id)}`;
        return;
      }
      console.error("Native push delivery failed:", response.status, detail.slice(0, 500));
    }));
  } catch (error) {
    console.error("Native push delivery failed:", error);
  }
}
