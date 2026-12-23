export type VideoCampaignActivity = "stream" | "download" | "download_upload" | "share_link";
export type VideoManualSizeBand = "under_20" | "20_50" | "51_100" | "101_200" | "201_500" | "over_500";

export const MANUAL_VIDEO_SIZE_BANDS: Record<VideoManualSizeBand, { label: string; estimatedBytes: number; upperBytes: number | null }> = {
  under_20: { label: "Under 20 MB", estimatedBytes: 10_000_000, upperBytes: 20_000_000 },
  "20_50": { label: "20–50 MB", estimatedBytes: 35_000_000, upperBytes: 50_000_000 },
  "51_100": { label: "51–100 MB", estimatedBytes: 75_500_000, upperBytes: 100_000_000 },
  "101_200": { label: "101–200 MB", estimatedBytes: 150_500_000, upperBytes: 200_000_000 },
  "201_500": { label: "201–500 MB", estimatedBytes: 350_500_000, upperBytes: 500_000_000 },
  over_500: { label: "Above 500 MB", estimatedBytes: 600_000_000, upperBytes: null },
};

export type CampaignDataConfig = {
  rateNairaPerMb: number;
  overheadPct: number;
  multipliers: Record<VideoCampaignActivity, number>;
};

export function estimateVideoDataAllowance(input: {
  fileSizeBytes: number;
  activity: VideoCampaignActivity;
  config: CampaignDataConfig;
  contributorCount: number;
  platformCount?: number;
}) {
  const fileSizeBytes = Math.max(0, Math.floor(input.fileSizeBytes));
  const platformCount = Math.max(0, Math.floor(input.platformCount ?? 0));
  const multiplier = input.activity === "download_upload" ? 1 + platformCount : input.config.multipliers[input.activity];
  const subtotalTransferBytes = Math.ceil(fileSizeBytes * multiplier);
  const overheadBytes = Math.ceil(subtotalTransferBytes * Math.max(0, input.config.overheadPct) / 100);
  const estimatedTransferBytes = subtotalTransferBytes + overheadBytes;
  const estimatedTransferMb = estimatedTransferBytes / 1_000_000;
  const subtotalTransferMb = subtotalTransferBytes / 1_000_000;
  const overheadMb = overheadBytes / 1_000_000;
  const allowanceNairaPerContributor = estimatedTransferMb * input.config.rateNairaPerMb;
  const allowanceQltPerContributor = Math.ceil(allowanceNairaPerContributor * QLT_PER_NAIRA);
  const contributorCount = Math.max(0, Math.floor(input.contributorCount));
  return {
    sourceFileSizeBytes: fileSizeBytes,
    subtotalTransferBytes,
    subtotalTransferMb: Math.round(subtotalTransferMb * 100) / 100,
    overheadBytes,
    overheadMb: Math.round(overheadMb * 100) / 100,
    estimatedTransferBytes,
    estimatedTransferMb: Math.round(estimatedTransferMb * 100) / 100,
    activity: input.activity,
    multiplier,
    platformCount,
    overheadPct: input.config.overheadPct,
    rateNairaPerMb: input.config.rateNairaPerMb,
    allowanceNairaPerContributor: Math.round(allowanceNairaPerContributor * 100) / 100,
    allowanceQltPerContributor,
    totalAllowanceQlt: allowanceQltPerContributor * contributorCount,
    contributorCount,
    isEstimate: true as const,
    rateConfigured: input.config.rateNairaPerMb > 0,
  };
}
import { QLT_PER_NAIRA } from "@/lib/currency";
