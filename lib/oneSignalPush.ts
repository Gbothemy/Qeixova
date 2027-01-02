export type OneSignalPushPayload = { title: string; body: string; url?: string; tag?: string; kind?: string };

export function isOneSignalPushConfigured() {
  return Boolean(process.env.ONESIGNAL_APP_ID?.trim() && process.env.ONESIGNAL_REST_API_KEY?.trim());
}

export async function sendOneSignalPush(actorType: "contributor" | "business", actorId: number, payload: OneSignalPushPayload) {
  return sendOneSignalPushToExternalIds([`qeixova:${actorType}:${actorId}`], payload);
}

export async function sendOneSignalPushToExternalIds(externalIds: string[], payload: OneSignalPushPayload) {
  const appId = process.env.ONESIGNAL_APP_ID?.trim();
  const apiKey = process.env.ONESIGNAL_REST_API_KEY?.trim();
  const targets = [...new Set(externalIds.map((id) => id.trim()).filter(Boolean))];
  if (!appId || !apiKey || !targets.length) return false;

  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") || "https://www.qeixova.com";
  const targetUrl = new URL(payload.url || "/messages", appOrigin).toString();
  try {
    let acceptedAny = false;
    // OneSignal's include_aliases request is capped at 2,000 alias IDs.
    for (let index = 0; index < targets.length; index += 2_000) {
      const response = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          app_id: appId,
          include_aliases: { external_id: targets.slice(index, index + 2_000) },
          target_channel: "push",
          headings: { en: payload.title.slice(0, 100) },
          contents: { en: payload.body.slice(0, 240) },
          data: { url: targetUrl, target_url: targetUrl, tag: payload.tag || "qeixova-message", kind: payload.kind || "message" },
        }),
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({})) as { id?: string; recipients?: number; errors?: unknown };
      if (!response.ok || !result.id || result.recipients === 0) {
        console.error("OneSignal push delivery failed:", response.status, JSON.stringify(result).slice(0, 500));
        continue;
      }
      acceptedAny = true;
    }
    return acceptedAny;
  } catch (error) {
    console.error("OneSignal push delivery failed:", error);
    return false;
  }
}

export async function sendOneSignalBroadcast(payload: OneSignalPushPayload) {
  const appId = process.env.ONESIGNAL_APP_ID?.trim();
  const apiKey = process.env.ONESIGNAL_REST_API_KEY?.trim();
  if (!appId || !apiKey) return false;

  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") || "https://www.qeixova.com";
  const targetUrl = new URL(payload.url || "/creator", appOrigin).toString();
  try {
    const response = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        app_id: appId,
        included_segments: ["Subscribed Users"],
        target_channel: "push",
        headings: { en: payload.title.slice(0, 100) },
        contents: { en: payload.body.slice(0, 240) },
        data: { url: targetUrl, target_url: targetUrl, tag: payload.tag || "qeixova-creator-post", kind: payload.kind || "creator_post" },
      }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({})) as { id?: string; recipients?: number; errors?: unknown };
    if (!response.ok || !result.id || result.recipients === 0) {
      console.error("OneSignal broadcast failed:", response.status, JSON.stringify(result).slice(0, 500));
      return false;
    }
    return true;
  } catch (error) {
    console.error("OneSignal broadcast failed:", error);
    return false;
  }
}
