"use client";

import { useEffect, useMemo, useState } from "react";
import {
  estimateVideoDataAllowance,
  MANUAL_VIDEO_SIZE_BANDS,
  type CampaignDataConfig,
  type VideoCampaignActivity,
  type VideoManualSizeBand,
} from "@/lib/campaignVideoPricing";

type Metadata = {
  contentType: "video" | null;
  fileSizeBytes: number | null;
  fileSizeMb: number | null;
  fileSizeDetected: boolean;
  fileExtension: string | null;
  mimeType: string | null;
  sourceProvider: string;
  detectionMethod: "metadata" | "range" | null;
  accessibilityStatus: "accessible" | "inaccessible" | "unknown";
  googleDriveMetadataConfigured?: boolean;
  status: "success" | "size_unavailable" | "inaccessible" | "unsupported" | "invalid_content";
};

export type VideoCampaignEstimate = {
  activity: VideoCampaignActivity;
  pricingConfig: CampaignDataConfig;
  metadata: Metadata;
  manualSizeBand: VideoManualSizeBand | null;
  estimatedSourceBytes: number;
  allowance: ReturnType<typeof estimateVideoDataAllowance>;
};

const activityLabels: Record<VideoCampaignActivity, string> = {
  stream: "Stream the video only",
  download: "Download the video only",
  download_upload: "Download once, then post to selected platforms",
  share_link: "Share an existing link only",
};

function messageFor(metadata: Metadata) {
  const { status } = metadata;
  if (status === "inaccessible") return "We couldn’t access this link to check its video size. The provider may block automated checks, require sign-in, or the link may be unavailable. Try a direct downloadable video link or check its sharing settings.";
  if (status === "invalid_content") return "The link does not appear to point to a supported video file.";
  if (status === "unsupported") return "We couldn’t inspect this link automatically. You can provide an approximate video size.";
  if (status === "size_unavailable" && metadata.sourceProvider === "google_drive" && !metadata.googleDriveMetadataConfigured) return "Google Drive returned a viewer page instead of the file size. Configure a Google Drive API key for automatic size lookup, or enter an approximate size below.";
  if (status === "size_unavailable") return "The link responded, but did not expose its video size. You can provide an approximate size or use a direct download link.";
  return "Video size detected.";
}

export default function VideoLinkInspector({
  url,
  contributorCount,
  platformCount,
  onEstimateChange,
}: {
  url: string;
  contributorCount: number;
  platformCount: number;
  onEstimateChange: (estimate: VideoCampaignEstimate | null) => void;
}) {
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [pricingConfig, setPricingConfig] = useState<CampaignDataConfig | null>(null);
  const [activity, setActivity] = useState<VideoCampaignActivity>("download_upload");
  const [manualSizeBand, setManualSizeBand] = useState<VideoManualSizeBand | "">("");
  const [manualOver500Mb, setManualOver500Mb] = useState("");
  const [checking, setChecking] = useState(false);
  const [requestError, setRequestError] = useState("");

  useEffect(() => {
    setMetadata(null);
    setPricingConfig(null);
    setManualSizeBand("");
    setManualOver500Mb("");
    setRequestError("");
  }, [url]);

  const estimatedSourceBytes = useMemo(() => {
    if (metadata?.status === "success" && metadata.fileSizeBytes) return metadata.fileSizeBytes;
    if (!manualSizeBand) return 0;
    if (manualSizeBand === "over_500") {
      const mb = Number(manualOver500Mb);
      return Number.isFinite(mb) && mb > 500 && mb <= 10_000 ? Math.round(mb * 1_000_000) : 0;
    }
    return MANUAL_VIDEO_SIZE_BANDS[manualSizeBand].estimatedBytes;
  }, [manualOver500Mb, manualSizeBand, metadata]);

  const allowance = useMemo(() => {
    if (!pricingConfig || estimatedSourceBytes <= 0) return null;
    return estimateVideoDataAllowance({ fileSizeBytes: estimatedSourceBytes, activity, config: pricingConfig, contributorCount, platformCount });
  }, [activity, contributorCount, estimatedSourceBytes, platformCount, pricingConfig]);

  useEffect(() => {
    if (!metadata || !allowance || estimatedSourceBytes <= 0 || metadata.status === "inaccessible" || metadata.status === "invalid_content") {
      onEstimateChange(null);
      return;
    }
    onEstimateChange({ activity, pricingConfig: pricingConfig!, metadata, manualSizeBand: metadata.status === "success" ? null : manualSizeBand || null, estimatedSourceBytes, allowance });
  }, [activity, allowance, estimatedSourceBytes, manualSizeBand, metadata, onEstimateChange, pricingConfig]);

  async function inspect() {
    if (!url.trim()) return;
    setChecking(true);
    setRequestError("");
    setManualSizeBand("");
    try {
      const response = await fetch("/api/business/video-metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Video metadata could not be checked.");
      setPricingConfig(data.pricingConfig as CampaignDataConfig);
      setMetadata({ ...(data.metadata as Metadata), googleDriveMetadataConfigured: data.googleDriveMetadataConfigured === true });
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Video metadata could not be checked.");
    } finally {
      setChecking(false);
    }
  }

  const manualFallbackAllowed = metadata?.status === "unsupported" || metadata?.status === "size_unavailable";
  const providerLabel = metadata?.sourceProvider.replaceAll("_", " ") ?? "";

  return (
    <div className="videoLinkInspector">
      <div className="videoInspectIntro">
        <div><strong>Video size and data estimate</strong><small>Qeixova checks public video metadata without downloading the full video.</small></div>
        <button type="button" onClick={() => void inspect()} disabled={!url.trim() || checking}>{checking ? "Checking…" : metadata ? "Check again" : "Check video link"}</button>
      </div>
      {requestError && <p className="videoInspectError" role="alert">{requestError}</p>}
      {metadata && <p className={`videoInspectStatus ${metadata.status === "success" ? "success" : metadata.status === "inaccessible" || metadata.status === "invalid_content" ? "error" : "notice"}`} role="status">
        {messageFor(metadata)}{metadata.status === "success" && metadata.fileSizeMb !== null ? ` ${metadata.fileSizeMb.toLocaleString()} MB · ${providerLabel} · ${metadata.detectionMethod === "range" ? "range metadata" : "file metadata"}.` : ""}
      </p>}
      {manualFallbackAllowed && <label className="videoManualSize">
        Approximate file size (manual)
        <select value={manualSizeBand} onChange={(event) => setManualSizeBand(event.target.value as VideoManualSizeBand | "")}>
          <option value="">Choose a size range</option>
          {Object.entries(MANUAL_VIDEO_SIZE_BANDS).map(([value, band]) => <option key={value} value={value}>{band.label}</option>)}
        </select>
        {manualSizeBand === "over_500" && <input type="number" min={501} max={10_000} value={manualOver500Mb} onChange={(event) => setManualOver500Mb(event.target.value)} placeholder="Approximate MB (501–10,000)" />}
        <small>Manual values are estimates. A range midpoint is used for pricing and is stored separately from detected file size.</small>
      </label>}
      {(metadata?.status === "success" || (manualFallbackAllowed && estimatedSourceBytes > 0)) && <>
        <label className="videoActivitySelect">Required video action
          <select value={activity} onChange={(event) => setActivity(event.target.value as VideoCampaignActivity)}>
            {Object.entries(activityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {allowance && <div className="videoEstimateSummary">
          <span><strong>{(estimatedSourceBytes / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB</strong> source {metadata.status === "success" ? "size detected" : "estimated manually"}</span>
          {activity === "download_upload" && <span><strong>{allowance.subtotalTransferMb.toLocaleString(undefined, { maximumFractionDigits: 1 })} MB</strong> subtotal · one download + {allowance.platformCount} platform upload{allowance.platformCount === 1 ? "" : "s"}</span>}
          <span><strong>{allowance.overheadMb.toLocaleString(undefined, { maximumFractionDigits: 1 })} MB</strong> {allowance.overheadPct}% overhead · <strong>{allowance.estimatedTransferMb.toLocaleString(undefined, { maximumFractionDigits: 1 })} MB</strong> total per Growth Partner</span>
          {allowance.rateConfigured
            ? <span><strong>₦{allowance.allowanceNairaPerContributor.toLocaleString()} · {allowance.allowanceQltPerContributor.toLocaleString()} QLT</strong> estimated allowance per Growth Partner</span>
            : <small>Data allowance pricing is currently disabled. An administrator must set the rate in Economy Config before an allowance is added.</small>}
        </div>}
      </>}
      <small className="videoEstimateDisclaimer">Data use varies by platform, quality, and caching. This is a planning estimate, not measured network usage.</small>
    </div>
  );
}
