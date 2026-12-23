import { NextRequest, NextResponse } from "next/server";
import { getBusinessSession } from "@/lib/businessAuth";
import { getCampaignDataConfig } from "@/lib/campaignDataAllowance";
import { inspectVideoUrl } from "@/lib/videoMetadata";

export const runtime = "nodejs";

export async function GET() {
  if (!await getBusinessSession()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ pricingConfig: await getCampaignDataConfig() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!await getBusinessSession()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { url?: unknown } | null;
  if (typeof body?.url !== "string" || !body.url.trim()) return NextResponse.json({ error: "Enter a video link to inspect." }, { status: 400 });
  const metadata = await inspectVideoUrl(body.url);
  return NextResponse.json({
    metadata,
    pricingConfig: await getCampaignDataConfig(),
    googleDriveMetadataConfigured: Boolean(process.env.GOOGLE_DRIVE_API_KEY?.trim()),
  }, { headers: { "Cache-Control": "no-store" } });
}
