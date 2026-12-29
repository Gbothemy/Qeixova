import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getBusinessSession } from "@/lib/businessAuth";
import { removeNativePushDevice, saveNativePushDevice } from "@/lib/nativePush";

async function currentActor() {
  const business = await getBusinessSession();
  if (business) return { type: "business" as const, id: business.businessId };
  const contributor = await getSession();
  return contributor ? { type: "contributor" as const, id: contributor.userId } : null;
}

export async function POST(request: NextRequest) {
  const actor = await currentActor();
  if (!actor) return NextResponse.json({ error: "Sign in before registering this device." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (token.length < 100 || token.length > 4096) return NextResponse.json({ error: "Invalid native push token." }, { status: 400 });
  try {
    await saveNativePushDevice(actor.type, actor.id, token);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "This device could not be registered for notifications." }, { status: 503 });
  }
}

export async function DELETE(request: NextRequest) {
  const actor = await currentActor();
  if (!actor) return NextResponse.json({ ok: true });
  const body = await request.json().catch(() => ({}));
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) return NextResponse.json({ ok: true });
  try {
    await removeNativePushDevice(actor.type, actor.id, token);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "This device could not be removed from notifications." }, { status: 503 });
  }
}
