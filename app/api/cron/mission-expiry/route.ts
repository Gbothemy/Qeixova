import { NextRequest, NextResponse } from "next/server";
import { expireElapsedMissions } from "@/lib/missionExpiry";

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const expired = await expireElapsedMissions();
    return NextResponse.json({ ok: true, expired });
  } catch (error) {
    console.error("[cron/mission-expiry] maintenance failed", error);
    return NextResponse.json({ error: "Mission expiry processing failed" }, { status: 503 });
  }
}
