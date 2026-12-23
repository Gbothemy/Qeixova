import { sql } from "@/lib/db";
import type { CampaignDataConfig, VideoCampaignActivity } from "@/lib/campaignVideoPricing";
export { estimateVideoDataAllowance, MANUAL_VIDEO_SIZE_BANDS } from "@/lib/campaignVideoPricing";

export const CAMPAIGN_VIDEO_DATA_CONFIG = [
  ["campaign_video_rate_naira_per_mb", "0.5", "NGN per estimated decimal MB transferred. Video posting estimates include one source download, one upload per selected platform, and 15% overhead."],
  ["campaign_video_stream_multiplier", "1", "Estimated video streaming/download transfer multiplier."],
  ["campaign_video_download_multiplier", "1", "Estimated download-only transfer multiplier."],
  ["campaign_video_share_link_multiplier", "0", "Estimated transfer multiplier when a Growth Partner only shares an existing video link."],
] as const;

export async function ensureCampaignVideoConfig() {
  await sql`
    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  for (const [key, value, description] of CAMPAIGN_VIDEO_DATA_CONFIG) {
    await sql`
      INSERT INTO system_config (key, value, description)
      VALUES (${key}, ${value}, ${description})
      ON CONFLICT (key) DO NOTHING
    `;
  }
  await sql`DELETE FROM system_config WHERE key = 'campaign_video_download_upload_multiplier'`;
  const currentRate = await sql`SELECT value FROM system_config WHERE key = 'campaign_video_rate_naira_per_mb'`;
  if (Number(currentRate[0]?.value) === 0) {
    const historyTable = await sql`SELECT to_regclass('public.admin_config_history') AS table_name`;
    const hasExplicitRateChange = historyTable[0]?.table_name
      ? (await sql`SELECT EXISTS(SELECT 1 FROM admin_config_history WHERE config_key = 'campaign_video_rate_naira_per_mb') AS changed`)[0]?.changed === true
      : false;
    if (!hasExplicitRateChange) await sql`UPDATE system_config SET value = '0.5', updated_at = NOW() WHERE key = 'campaign_video_rate_naira_per_mb' AND value = '0'`;
  }
  await sql`UPDATE system_config SET description = 'NGN per estimated decimal MB transferred. Video posting estimates include one source download, one upload per selected platform, and 15% overhead.' WHERE key = 'campaign_video_rate_naira_per_mb'`;
}

export async function getCampaignDataConfig(): Promise<CampaignDataConfig> {
  await ensureCampaignVideoConfig();
  const rows = await sql`SELECT key, value FROM system_config WHERE key LIKE 'campaign_video_%'`;
  const values = Object.fromEntries(rows.map((row) => [String(row.key), Number(row.value)]));
  const read = (key: string, fallback: number) => {
    const value = values[key];
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  return {
    rateNairaPerMb: read("campaign_video_rate_naira_per_mb", 0.5),
    overheadPct: 15,
    multipliers: {
      stream: read("campaign_video_stream_multiplier", 1),
      download: read("campaign_video_download_multiplier", 1),
      download_upload: read("campaign_video_download_upload_multiplier", 2),
      share_link: read("campaign_video_share_link_multiplier", 0),
    },
  };
}
