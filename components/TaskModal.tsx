"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import type { CampaignMetadata } from "./TaskCard";
import { getBusinessPlatformRewardQlt } from "@/lib/campaignPlatformPricing";

const MAX_PROOF_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PROOF_UPLOAD_BYTES = 2.4 * 1024 * 1024;

function canvasBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

function blobDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the screenshot."));
    reader.onerror = () => reject(new Error("Could not read the screenshot."));
    reader.readAsDataURL(blob);
  });
}

async function compressProofImage(file: File, targetBytes: number) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not process this screenshot.");

    let scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    let smallestBlob: Blob | null = null;
    for (let resizePass = 0; resizePass < 6; resizePass += 1) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (const quality of [0.88, 0.8, 0.72, 0.64, 0.56]) {
        const blob = await canvasBlob(canvas, quality);
        if (!blob) throw new Error("Your browser could not process this screenshot.");
        smallestBlob = blob;
        if (blob.size <= targetBytes) return await blobDataUrl(blob);
      }
      scale *= 0.82;
    }

    if (smallestBlob && smallestBlob.size <= targetBytes * 1.15) return await blobDataUrl(smallestBlob);
    throw new Error("This screenshot is too large to submit safely. Crop it or choose a smaller image.");
  } finally {
    bitmap.close();
  }
}

export interface FullTask {
  id: number;
  mission_key?: string;
  title: string;
  category: string;
  reward: number;
  qlt_bonus?: number;
  duration: string;
  icon: string;
  color: string;
  instructions: string;
  steps: string[];
  proof_type: "screenshot" | "url" | "text" | "none";
  proof_label: string;
  max_screenshots: number;
  total_budget: number;
  budget_used: number;
  target_completion_count?: number;
  task_link: string;
  completed: boolean;
  completion_status?: string;
  mission_type?: string;
  xp_reward?: number;
  difficulty?: string;
  min_level?: number;
  lockedByLevel?: boolean;
  lockedByType?: boolean;
  matchScore?: number;
  campaign_goal?: string;
  campaign_status?: string;
  campaign_metadata?: CampaignMetadata;
  campaign_pricing?: Record<string, unknown>;
  business_name?: string;
  target_interests?: string[];
  target_platforms?: string[];
  target_states?: string[];
}

interface Props {
  task: FullTask;
  onClose: () => void;
  onComplete: (id: number, proofValue: string) => Promise<{ ok: boolean; error?: string }>;
  startAtProof?: boolean;
  presentation?: "modal" | "page";
  isSelected?: boolean;
  onToggleSelection?: () => void;
}

function StepText({ text }: { text: string }) {
  const urlRe = /(https?:\/\/[^\s]+|(?:www\.|(?:youtube|facebook|tiktok|instagram|x|twitter)\.com)[^\s]*)/gi;
  const parts = text.split(urlRe);
  return (
    <span>
      {parts.map((part, i) => {
        const isUrl = urlRe.test(part) || /^(www\.|(?:youtube|facebook|tiktok|instagram|x|twitter)\.com)/.test(part);
        if (!isUrl) return <span key={i}>{part}</span>;
        const href = part.startsWith("http") ? part : `https://${part}`;
        return <a key={i} href={href} target="_blank" rel="noopener noreferrer">{part}</a>;
      })}
    </span>
  );
}

function list(values?: string[], fallback = "Not specified") {
  return values?.filter(Boolean).join(", ") || fallback;
}

function Detail({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <article
      className="detailCard"
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(112px, .42fr) minmax(0, 1fr)",
        gap: 12,
        alignItems: "start",
        border: "1px solid var(--border)",
        borderRadius: 10,
        background: "var(--card-bg)",
        padding: 12,
        minWidth: 0,
      }}
    >
      <span
        className="detailLabel"
        style={{
          color: "var(--muted)",
          fontSize: 10,
          fontWeight: 900,
          textTransform: "uppercase",
          lineHeight: 1.35,
        }}
      >
        {label}
      </span>
      <strong
        className="detailValue"
        style={{
          color: "var(--text)",
          fontSize: 13,
          lineHeight: 1.45,
          overflowWrap: "anywhere",
        }}
      >
        {value || "Not specified"}
      </strong>
    </article>
  );
}

function isFinalProofStep(step: string) {
  return /^submit\b/i.test(step.trim()) && /(proof|screenshot|response|feedback)/i.test(step);
}

function orderContributorSteps(steps: string[]) {
  const seen = new Set<string>();
  const uniqueSteps = steps
    .map((step) => step.trim())
    .filter((step) => {
      if (!step) return false;
      const key = step.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const finalProofSteps = uniqueSteps.filter(isFinalProofStep);
  const actionSteps = uniqueSteps.filter((step) => !isFinalProofStep(step));
  return [...actionSteps, ...finalProofSteps];
}

function splitRewardAcrossPlatforms(totalReward: number, platformCount: number) {
  const total = Math.max(0, Math.round(Number(totalReward) || 0));
  const count = Math.max(1, platformCount);
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

export default function TaskModal({ task, onClose, onComplete, startAtProof = false, presentation = "modal", isSelected = false, onToggleSelection }: Props) {
  const [phase, setPhase] = useState<"details" | "proof" | "success">(startAtProof ? "proof" : "details");
  const [proofValue, setProofValue] = useState("");
  const [screenshots, setScreenshots] = useState<{ dataUrl: string; name: string }[]>([]);
  const [selectedPlatformIds, setSelectedPlatformIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [processingScreenshots, setProcessingScreenshots] = useState(false);
  const [error, setError] = useState("");
  const [copiedCaption, setCopiedCaption] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const metadata = task.campaign_metadata ?? {};
  const missionCategoryId = metadata.missionCategoryId;
  const missionActionIntro = missionCategoryId === "community"
    ? "Complete these steps in order. Join the selected community, follow its rules, and submit the requested join proof."
    : missionCategoryId === "apps"
      ? "Complete these steps in order. Open the app, follow the test instructions, then submit screenshots and honest feedback."
      : missionCategoryId === "feedback"
        ? "Complete these steps in order. Review the campaign information, answer the questions honestly, and submit your written response."
        : missionCategoryId === "music"
          ? "Complete these steps in order. Open the music campaign, promote it on the selected platform, and submit proof of your post."
          : "Complete these steps in order. Use the campaign content and matching platform caption when you make your post, then submit the requested proof.";
  const isAwarenessMission = task.mission_key === "qeixova-awareness-verification";
  const maxShots = task.max_screenshots ?? 1;
  const platforms = metadata.selectedPricingPlatforms?.length ? metadata.selectedPricingPlatforms : task.target_platforms;
  const platformOptions = metadata.selectedPricingOptions?.length
    ? metadata.selectedPricingOptions.map((option) => ({
      id: option.id,
      label: option.label || option.platform,
      platform: option.platform || option.label,
      rewardQlt: Math.max(0, Math.round(Number(option.rewardQlt) || 0)),
    }))
    : (platforms ?? []).filter(Boolean).map((platform, index, arr) => ({
      id: `platform-${index}`,
      label: platform,
      platform,
      rewardQlt: getBusinessPlatformRewardQlt(platform) ?? splitRewardAcrossPlatforms(Number(task.reward), arr.length)[index],
    }));
  const fixedRewardRegardlessOfPlatforms = metadata.fixedRewardRegardlessOfPlatforms === true;
  const qltBonus = Math.max(0, Number(task.qlt_bonus) || 0);
  const activePlatformIds = selectedPlatformIds.filter((id) => platformOptions.some((option) => option.id === id));
  const selectedPlatformOptions = platformOptions.filter((option) => activePlatformIds.includes(option.id));
  const selectedReward = selectedPlatformOptions.length > 0
    ? selectedPlatformOptions.reduce((total, option) => total + option.rewardQlt, 0)
    : 0;
  const displayedSubmitReward = fixedRewardRegardlessOfPlatforms
    ? task.reward
    : platformOptions.length > 0 ? selectedReward : task.reward;
  const displayedTotalReward = displayedSubmitReward + qltBonus;
  const awarenessMinReward = platformOptions.length > 0
    ? Math.min(...platformOptions.map((option) => option.rewardQlt))
    : task.reward;
  const awarenessMaxReward = platformOptions.length > 0
    ? platformOptions.reduce((total, option) => total + option.rewardQlt, 0)
    : task.reward;
  const rewardBannerLabel = isAwarenessMission
    ? selectedPlatformOptions.length > 0 ? "Selected reward" : "Possible reward range"
    : "Approved reward";
  const rewardBannerValue = isAwarenessMission
    ? selectedPlatformOptions.length > 0
      ? `${selectedReward.toLocaleString()} QLT`
      : `${awarenessMinReward.toLocaleString()}–${awarenessMaxReward.toLocaleString()} QLT`
    : `${displayedTotalReward.toLocaleString()} QLT`;
  const requiredScreenshotCount = platformOptions.length > 0 ? Math.max(1, activePlatformIds.length) : maxShots;
  const visibleScreenshots = screenshots.slice(0, requiredScreenshotCount);
  const location = metadata.targetLocation?.summary || list(task.target_states, "Nationwide");
  const rawCampaignLink = metadata.contentLink || task.task_link;
  const campaignLink = /^https?:\/\//i.test(rawCampaignLink || "") ? rawCampaignLink : "";
  const campaignText = typeof metadata.campaignText === "string" ? metadata.campaignText.trim() : "";
  const contentCaption = typeof metadata.contentCaption === "string" ? metadata.contentCaption.trim() : "";
  const assetDataUrl = typeof metadata.assetDataUrl === "string" ? metadata.assetDataUrl : "";
  const assetMimeType = typeof metadata.assetMimeType === "string" ? metadata.assetMimeType : "";
  const isImageAsset = assetDataUrl.startsWith("data:image/") || assetMimeType.startsWith("image/");
  const actionSteps = orderContributorSteps(task.steps?.length ? task.steps : task.instructions.split("\n").filter(Boolean));
  const matchScore = typeof task.matchScore === "number" ? Math.max(0, Math.min(100, task.matchScore)) : 100;
  const remainingSlots = task.target_completion_count
    ? Math.max(0, task.target_completion_count - Math.floor((task.budget_used ?? 0) / Math.max(1, task.reward + qltBonus)))
    : null;
  const compactDetailStyle = `
    @media (max-width: 520px) {
      .detailCard {
        grid-template-columns: 1fr !important;
        gap: 5px !important;
      }
    }
  `;

  const copyCaption = async (platform: string, caption: string) => {
    try {
      await navigator.clipboard.writeText(caption);
      setCopiedCaption(platform);
      window.setTimeout(() => setCopiedCaption(""), 1800);
    } catch {
      setError("Copy was unavailable. Select and copy the caption text instead.");
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    const availableSlots = Math.max(0, requiredScreenshotCount - screenshots.length);
    const filesToProcess = files.slice(0, availableSlots);
    if (files.length > availableSlots) {
      setError(`This mission needs ${requiredScreenshotCount} screenshot${requiredScreenshotCount === 1 ? "" : "s"}. Extra images were ignored.`);
    } else {
      setError("");
    }
    if (filesToProcess.length === 0) return;

    setProcessingScreenshots(true);
    try {
      const targetBytesPerImage = Math.floor(MAX_PROOF_UPLOAD_BYTES / requiredScreenshotCount);
      const processed: { dataUrl: string; name: string }[] = [];
      for (const file of filesToProcess) {
        if (file.size > MAX_PROOF_IMAGE_BYTES) {
          throw new Error("Each source screenshot must be 10 MB or smaller.");
        }
        processed.push({ dataUrl: await compressProofImage(file, targetBytesPerImage), name: file.name });
      }
      setScreenshots((previous) => [...previous, ...processed].slice(0, requiredScreenshotCount));
      if (isAwarenessMission) window.dispatchEvent(new Event("qeixova-welcome-guide-refresh"));
    } catch (processingError) {
      setError(processingError instanceof Error ? processingError.message : "Could not prepare the screenshots. Please try again.");
    } finally {
      setProcessingScreenshots(false);
    }
  };

  const handlePlatformToggle = (optionId: string, checked: boolean) => {
    const next = checked ? selectedPlatformIds.filter((id) => id !== optionId) : [...selectedPlatformIds, optionId];
    setSelectedPlatformIds(next);
    if (next.length > 0 && error === "Select at least one platform you completed this mission on.") {
      setError("");
    }
    if (isAwarenessMission) window.dispatchEvent(new Event("qeixova-welcome-guide-refresh"));
  };

  const handleSubmit = async () => {
    if (processingScreenshots) {
      setError("Wait for your screenshots to finish preparing before submitting.");
      return;
    }
    let finalProof = proofValue.trim();
    if (platformOptions.length > 0 && activePlatformIds.length < 1) {
      setError("Select at least one platform you completed this mission on.");
      return;
    }
    const selectedPlatformPayload = selectedPlatformOptions.map((option) => ({
      id: option.id,
      label: option.label,
      platform: option.platform,
      rewardQlt: option.rewardQlt,
    }));
    if (task.proof_type === "screenshot") {
      if (screenshots.length < requiredScreenshotCount) {
        setError(`Please upload ${requiredScreenshotCount} screenshot${requiredScreenshotCount > 1 ? "s" : ""} before submitting.`);
        return;
      }
      finalProof = JSON.stringify({
        type: "screenshots",
        selectedPlatforms: selectedPlatformPayload,
        rewardQlt: displayedSubmitReward,
        screenshots: screenshots.slice(0, requiredScreenshotCount).map((shot) => ({
          name: shot.name,
          dataUrl: shot.dataUrl,
        })),
      });
    } else if (task.proof_type !== "none" && !finalProof) {
      setError("Please provide proof of completion before submitting.");
      return;
    } else {
      finalProof = JSON.stringify({
        type: task.proof_type,
        value: finalProof,
        selectedPlatforms: selectedPlatformPayload,
        rewardQlt: displayedSubmitReward,
      });
    }

    setError("");
    setSubmitting(true);
    const result = await onComplete(task.id, finalProof);
    setSubmitting(false);
    if (result.ok) {
      setPhase("success");
      if (isAwarenessMission) window.dispatchEvent(new Event("qeixova-welcome-mission-submitted"));
    }
    else setError(result.error || "Submission failed. Please try again.");
  };

  return (
    <div
      className={presentation === "page" ? "missionSubmissionPage" : "missionModalBackdrop"}
      onClick={presentation === "page" ? undefined : onClose}
      style={{
        position: presentation === "page" ? "relative" : "fixed",
        inset: presentation === "page" ? undefined : 0,
        zIndex: presentation === "page" ? undefined : 10000,
        display: "flex",
        alignItems: presentation === "page" ? "start" : "center",
        justifyContent: presentation === "page" ? "stretch" : "center",
        padding: presentation === "page" ? "0 0 24px" : 24,
        background: presentation === "page" ? "transparent" : "rgba(0,0,0,.72)",
        backdropFilter: presentation === "page" ? undefined : "blur(6px)",
      }}
    >
      <section
        className="missionModalSheet"
        onClick={(event) => event.stopPropagation()}
        style={{
          width: presentation === "page" ? "100%" : "min(100%, 860px)",
          maxHeight: presentation === "page" ? "none" : "92vh",
          overflowY: presentation === "page" ? "visible" : "auto",
          border: "1px solid var(--border)",
          borderRadius: 18,
          background: "var(--card-bg)",
          color: "var(--text)",
          boxShadow: presentation === "page" ? "none" : "0 30px 90px rgba(0,0,0,.45)",
        }}
      >
        <div className="modalHandle" />

        {phase === "success" && (
          <div className="modalSuccess">
            <div className="successMark">OK</div>
            <span>Submission received</span>
            <h2>Proof sent for review</h2>
            <p>Your completion for <strong>{task.title}</strong> is now pending verification. Approved work will release {(isAwarenessMission ? displayedSubmitReward : displayedTotalReward).toLocaleString()} QLT to your wallet.</p>
            <div className="pendingReward">
              <span>Pending reward</span>
              <strong>+{(isAwarenessMission ? displayedSubmitReward : displayedTotalReward).toLocaleString()} QLT</strong>
            </div>
            <button type="button" onClick={onClose}>{presentation === "page" ? "Back to My Missions" : "Back to missions"}</button>
          </div>
        )}

        {phase === "details" && (
          <div className="modalContent">
            <header className="missionBriefHeader missionBriefHeader--campaign" data-tour={isAwarenessMission ? "welcome-mission-overview" : undefined}>
              <div>
                <span>{task.business_name || "Qeixova business campaign"}</span>
                <h2>{task.title}</h2>
                <p>{metadata.objective || task.instructions || "Complete the mission exactly as described by the business owner."}</p>
              </div>
              <button type="button" onClick={onClose}>Close</button>
            </header>

            <div className="rewardBanner">
              <div>
                <span>{rewardBannerLabel}</span>
                <strong>{rewardBannerValue}</strong>
              </div>
              <div>
                <span>Estimated time</span>
                <strong>{task.duration}</strong>
              </div>
              <div>
                <span>Profile match</span>
                <strong>{matchScore}%</strong>
              </div>
            </div>

            <section className="missionSection">
              <div className="sectionHead">
                <span>Business mission details</span>
                <strong>{task.campaign_goal || task.category}</strong>
              </div>
              <div className="detailGrid">
                <Detail label="Campaign type" value={metadata.contentType || task.category} />
                <Detail label="Package / platform" value={metadata.selectedPricingLabel || list(platforms)} />
                <Detail label="Target location" value={location} />
                <Detail label="Target interests" value={list(metadata.selectedInterests || task.target_interests, "Broad audience")} />
                <Detail label="Participation slots" value={remainingSlots === null ? "Open campaign" : `${remainingSlots.toLocaleString()} remaining`} />
                <Detail label="Proof required" value={task.proof_label || task.proof_type} />
              </div>
            </section>

            <section className="missionSection missionStepsSection" data-tour={isAwarenessMission ? "welcome-mission-steps" : undefined}>
              <div className="sectionHead">
                <span>How to complete this mission</span>
                <strong>{actionSteps.length} step{actionSteps.length === 1 ? "" : "s"}</strong>
              </div>
              <p className="missionActionIntro">{missionActionIntro}</p>
              <ol className="stepList">
                {actionSteps.map((step, index) => (
                  <li key={`${step}-${index}`}>
                    <span>{index + 1}</span>
                    <p><StepText text={step} /></p>
                  </li>
                ))}
              </ol>
            </section>

            {(campaignLink || metadata.assetName || campaignText || contentCaption || metadata.captionOptions?.length) && (
              <section className="missionSection missionCampaignSection" data-tour={isAwarenessMission ? "welcome-mission-content" : undefined}>
                <div className="sectionHead">
                  <span>Campaign content</span>
                  <strong>{campaignText ? "Text post" : metadata.assetName ? "Uploaded campaign asset" : "Campaign link"}</strong>
                </div>
                {campaignText ? (
                  <div className="campaignCaptionBlock">
                    <span>Exact text to post</span>
                    <p>{campaignText}</p>
                    <button className="campaignCaptionCopy" type="button" onClick={() => void copyCaption("campaign-text", campaignText)}>
                      {copiedCaption === "campaign-text" ? "Copied" : "Copy text to post"}
                    </button>
                  </div>
                ) : null}
                {campaignLink && (
                  <div className="campaignLinkBlock">
                    <span>Submitted link</span>
                    <a className="campaignLink" href={campaignLink} target="_blank" rel="noopener noreferrer">{campaignLink}</a>
                  </div>
                )}
                {assetDataUrl ? (
                  <div className="downloadAssetNote">
                    {isImageAsset && <img className="assetPreviewImage" src={assetDataUrl} alt="Campaign asset" />}
                    <p>{isImageAsset ? "Use this uploaded campaign image for the mission. Download it if your platform cannot import it directly from the preview." : "Download the uploaded campaign file, then use it on the required platform for this mission."}</p>
                    <a className="assetDownloadButton" href={assetDataUrl} download={metadata.assetName || "campaign-asset"}>{assetMimeType.startsWith("image/") ? "Download image" : "Download file"}</a>
                  </div>
                ) : metadata.assetName ? (
                  <div className="downloadAssetNote">
                    <p>This campaign was created before stored asset previews were enabled. Ask the business to re-upload the campaign content if the file is required.</p>
                  </div>
                ) : null}
                {contentCaption ? (
                  <div className="campaignCaptionBlock">
                    <span>{metadata.useGeneralCaptionForPlatforms ? "Caption for all selected platforms" : "General campaign caption"}</span>
                    <p>{contentCaption}</p>
                    <button className="campaignCaptionCopy" type="button" onClick={() => void copyCaption("campaign", contentCaption)}>
                      {copiedCaption === "campaign" ? "Copied" : metadata.useGeneralCaptionForPlatforms ? "Copy caption for all platforms" : "Copy general caption"}
                    </button>
                  </div>
                ) : null}
                {metadata.captionOptions?.length ? (
                  <div className="campaignCaptionBlock">
                    <span>Captions for each platform</span>
                    {metadata.captionOptions.map(({ platform, caption }) => (
                      <article key={platform} className="platformCaptionItem">
                        <strong>{platform}</strong>
                        <p>{caption}</p>
                        <button className="campaignCaptionCopy" type="button" onClick={() => void copyCaption(platform, caption)}>
                          {copiedCaption === platform ? "Copied" : `Copy ${platform} caption`}
                        </button>
                      </article>
                    ))}
                  </div>
                ) : null}
              </section>
            )}

            {isSelected ? (
              <div className="missionDetailActions">
                <button type="button" className="primaryAction" data-tour={isAwarenessMission ? "welcome-start-proof" : undefined} onClick={() => { setPhase("proof"); if (isAwarenessMission) { window.dispatchEvent(new Event("qeixova-welcome-guide-finished")); window.dispatchEvent(new Event("qeixova-welcome-guide-refresh")); } }}>Continue to submit proof</button>
                <Link
                  href="/tasks/submit"
                  data-tour="my-missions-link"
                  className="myMissionsLink"
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 9, width: "100%", minHeight: 44, boxSizing: "border-box", border: "1px solid rgba(255,255,255,.12)", borderRadius: 12, background: "rgba(255,255,255,.035)", color: "var(--qeixova-color-3c-36-3b)", padding: "0 14px", fontSize: 12, fontWeight: 850, textDecoration: "none" }}
                >
                  <span aria-hidden="true" style={{ color: "#1aef22", fontSize: 15, lineHeight: 1 }}>←</span>
                  <span>Back to My Missions</span>
                </Link>
                {onToggleSelection && <button type="button" className="removeSelectionAction" onClick={onToggleSelection}>Remove from My Missions</button>}
              </div>
            ) : (
              <button type="button" className="primaryAction" data-tour={isAwarenessMission ? "welcome-select" : undefined} onClick={onToggleSelection}>Select mission to complete</button>
            )}
          </div>
        )}

        {phase === "proof" && (
          <div className="modalContent">
            <header className="proofHeader">
              <button type="button" onClick={presentation === "page" ? onClose : () => setPhase("details")}>{presentation === "page" ? "Back to My Missions" : "Back"}</button>
              <div>
                <span>Submit proof</span>
                <h2>{task.title}</h2>
              </div>
            </header>

            <section className="missionSection">
              <div className="sectionHead">
                <span>Proof rule</span>
                <strong>{task.proof_label}</strong>
              </div>

              {platformOptions.length > 0 && (
                <div className="platformChoicePanel" data-tour={isAwarenessMission ? "welcome-platform-choice" : undefined} data-selected={activePlatformIds.length > 0 ? "true" : "false"}>
                  <div className="platformChoiceHead">
                    <div>
                      <span>Choose platform</span>
                      <strong>{activePlatformIds.length}/{platformOptions.length} selected</strong>
                    </div>
                    <em>{displayedSubmitReward.toLocaleString()} QLT</em>
                  </div>
                  <div className="platformChoiceGrid">
                    {platformOptions.map((option) => {
                      const checked = activePlatformIds.includes(option.id);
                      return (
                        <label key={option.id} className={checked ? "platformChoice active" : "platformChoice"}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handlePlatformToggle(option.id, checked)}
                          />
                          <span>{option.platform}</span>
                          {!fixedRewardRegardlessOfPlatforms && <strong>{option.rewardQlt.toLocaleString()} QLT</strong>}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {task.proof_type === "screenshot" && (
                <div className="proofUpload" data-tour={isAwarenessMission ? "welcome-proof-upload" : undefined} data-ready={screenshots.length >= requiredScreenshotCount && (platformOptions.length === 0 || activePlatformIds.length > 0) ? "true" : "false"}>
                  <input ref={fileRef} type="file" accept="image/*" multiple={requiredScreenshotCount > 1} onChange={handleFileChange} />
                  <button type="button" disabled={processingScreenshots || submitting} onClick={() => fileRef.current?.click()}>
                    {processingScreenshots ? "Preparing screenshots..." : `Upload screenshot${requiredScreenshotCount > 1 ? "s" : ""}`}
                  </button>
                  <small>{processingScreenshots ? "Optimizing images for upload" : `${Math.min(screenshots.length, requiredScreenshotCount)}/${requiredScreenshotCount} uploaded`}</small>
                  {visibleScreenshots.length > 0 && (
                    <div className="screenshotGrid">
                      {visibleScreenshots.map((shot, index) => (
                        <div key={`${shot.name}-${index}`}>
                          <img src={shot.dataUrl} alt={`Proof ${index + 1}`} />
                          <button type="button" onClick={() => setScreenshots((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {task.proof_type === "url" && (
                <input className="proofInput" type="url" value={proofValue} onChange={(event) => setProofValue(event.target.value)} placeholder="Paste proof link" />
              )}

              {task.proof_type === "text" && (
                <textarea className="proofInput" value={proofValue} onChange={(event) => setProofValue(event.target.value)} placeholder="Write your proof or feedback" rows={5} />
              )}

              {task.proof_type === "none" && <p className="contentNote">No additional proof is required for this mission.</p>}
            </section>

            {error && <p className="errorBox">{error}</p>}

            <button type="button" className="primaryAction" data-tour={isAwarenessMission ? "welcome-proof-submit" : undefined} onClick={handleSubmit} disabled={submitting || processingScreenshots}>
              {processingScreenshots ? "Preparing screenshots..." : submitting ? "Submitting..." : `Submit for ${displayedSubmitReward.toLocaleString()} QLT`}
            </button>
          </div>
        )}
      </section>

      <style jsx>{`
        ${compactDetailStyle}
        .missionModalBackdrop {
          position: fixed;
          inset: 0;
          z-index: 10000;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          background: rgba(0,0,0,.72);
          backdrop-filter: blur(6px);
        }
        .missionModalSheet {
          width: min(100%, 860px);
          max-height: 92vh;
          overflow-y: auto;
          border: 1px solid var(--border);
          border-radius: 18px;
          background: var(--card-bg);
          color: var(--text);
          box-shadow: 0 30px 90px rgba(0,0,0,.45);
        }
        .modalHandle {
          width: 46px;
          height: 4px;
          border-radius: 999px;
          background: var(--border);
          margin: 12px auto 0;
        }
        .modalContent,
        .modalSuccess {
          display: grid;
          gap: 16px;
          padding: 24px;
        }
        .missionBriefHeader {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 14px;
          align-items: start;
        }
        .missionBriefHeader--campaign {
          position: relative;
          isolation: isolate;
          overflow: hidden;
          padding: 22px 22px 20px;
          border: 1px solid rgba(168,245,66,.2);
          border-radius: 17px;
          background: radial-gradient(ellipse at 100% 0%, rgba(168,245,66,.15), transparent 42%), linear-gradient(135deg, #171b15, #0e100d 72%);
          box-shadow: 0 16px 35px rgba(0,0,0,.16);
        }
        .missionBriefHeader--campaign > div,
        .missionBriefHeader--campaign > button { position: relative; z-index: 1; }
        .missionBriefHeader.missionBriefHeader--campaign span { color: #b1f65e; }
        .missionBriefHeader--campaign h2 { color: #f7f9f3; font-size: 27px; letter-spacing: -.45px; }
        .missionBriefHeader--campaign p { max-width: 640px; color: #c4cabe; font-size: 13px; }
        .missionBriefHeader.missionBriefHeader--campaign button {
          border-color: rgba(255,255,255,.16);
          background: rgba(255,255,255,.06);
          color: #f4f6ef;
        }
        .missionBriefHeader span,
        .proofHeader span,
        .sectionHead span,
        .modalSuccess span,
        .rewardBanner span,
        .pendingReward span {
          color: var(--accent-2);
          font-size: 11px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: .06em;
        }
        h2 {
          margin: 5px 0 0;
          color: var(--text);
          font-size: 26px;
          line-height: 1.12;
          letter-spacing: 0;
        }
        p {
          color: var(--muted);
          line-height: 1.6;
        }
        .missionBriefHeader p {
          margin-top: 8px;
        }
        .missionBriefHeader button,
        .proofHeader button {
          border: 1px solid var(--border);
          border-radius: 10px;
          background: var(--card-bg);
          color: var(--text);
          padding: 9px 12px;
          font-weight: 850;
          cursor: pointer;
        }
        .rewardBanner,
        .pendingReward {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 10px;
          border: 1px solid rgba(26,239,34,.18);
          border-radius: 14px;
          background: rgba(26,239,34,.06);
          padding: 14px;
        }
        .rewardBanner { border-color: rgba(168,245,66,.24); background: linear-gradient(110deg, rgba(168,245,66,.1), rgba(168,245,66,.035)); }
        .rewardBanner strong,
        .pendingReward strong {
          display: block;
          margin-top: 5px;
          color: var(--accent);
          font-size: 22px;
        }
        .missionSection {
          display: grid;
          gap: 12px;
          border: 1px solid var(--border);
          border-radius: 12px;
          background: var(--card-bg);
          padding: 15px;
        }
        .missionStepsSection {
          border-color: rgba(168,245,66,.28);
          background: linear-gradient(145deg, rgba(168,245,66,.055), var(--card-bg) 42%);
          box-shadow: 0 12px 28px rgba(0,0,0,.08);
        }
        .missionCampaignSection { border-color: rgba(168,245,66,.2); }
        .sectionHead {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          align-items: center;
        }
        .sectionHead strong {
          color: var(--text);
          font-size: 13px;
          text-align: right;
        }
        .detailGrid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
        }
        .detailCard {
          display: grid;
          grid-template-columns: minmax(112px, .42fr) minmax(0, 1fr);
          gap: 12px;
          align-items: start;
          border: 1px solid var(--border);
          border-radius: 10px;
          background: var(--card-bg);
          padding: 12px;
          min-width: 0;
        }
        .detailLabel {
          color: var(--muted);
          font-size: 10px;
          font-weight: 900;
          text-transform: uppercase;
          line-height: 1.35;
        }
        .detailValue {
          color: var(--text);
          font-size: 13px;
          line-height: 1.45;
          overflow-wrap: anywhere;
        }
        .campaignLink {
          color: var(--accent);
          font-weight: 850;
          overflow-wrap: anywhere;
        }
        .campaignLinkBlock {
          display: grid;
          gap: 5px;
          border: 1px solid rgba(26,239,34,.18);
          border-radius: 12px;
          background: rgba(26,239,34,.06);
          padding: 12px;
        }
        .campaignLinkBlock span {
          color: var(--muted);
          font-size: 10px;
          font-weight: 900;
          text-transform: uppercase;
        }
        .campaignCaptionBlock {
          display: grid;
          gap: 7px;
          border: 1px solid rgba(168,245,66,.22);
          border-radius: 12px;
          background: rgba(168,245,66,.045);
          padding: 12px;
        }
        .campaignCaptionBlock span {
          color: var(--accent);
          font-size: 10px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: .04em;
        }
        .campaignCaptionBlock p {
          margin: 0;
          color: var(--text);
          font-size: 13px;
          line-height: 1.55;
          white-space: pre-wrap;
        }
        .campaignCaptionCopy {
          justify-self: start;
          border: 0;
          border-radius: 8px;
          background: #a8f542;
          color: #17200c;
          padding: 8px 11px;
          font-size: 12px;
          font-weight: 850;
          cursor: pointer;
        }
        .platformCaptionItem {
          display: grid;
          gap: 8px;
          margin-top: 12px;
          padding: 12px;
          border: 1px solid var(--border);
          border-radius: 10px;
          background: var(--card-bg);
        }
        .platformCaptionItem > strong { color: var(--text); font-size: 13px; }
        .contentNote {
          margin: 0;
          color: var(--muted);
          font-size: 13px;
        }
        .downloadAssetNote {
          display: grid;
          gap: 6px;
          border: 1px solid rgba(168,245,66,.2);
          border-radius: 12px;
          background: rgba(168,245,66,.035);
          padding: 12px;
        }
        .downloadAssetNote strong {
          color: var(--text);
          font-size: 13px;
          overflow-wrap: anywhere;
        }
        .downloadAssetNote p {
          margin: 0;
          color: var(--muted);
          font-size: 13px;
        }
        .assetPreviewImage {
          width: 100%;
          max-height: 320px;
          object-fit: contain;
          border: 1px solid var(--border);
          border-radius: 12px;
          background: var(--card-bg);
        }
        .assetDownloadButton {
          display: inline-flex;
          width: fit-content;
          border-radius: 10px;
          background: #a8f542;
          color: #17200c;
          padding: 9px 12px;
          font-size: 12px;
          font-weight: 800;
          text-decoration: none;
        }
        .stepList {
          display: grid;
          gap: 10px;
          margin: 0;
          padding: 0;
          list-style: none;
        }
        .missionActionIntro {
          margin: 0 0 12px;
          color: var(--muted);
          font-size: 13px;
          line-height: 1.5;
        }
        .stepList li {
          display: grid;
          grid-template-columns: 28px minmax(0, 1fr);
          gap: 10px;
          align-items: start;
          padding: 11px;
          border: 1px solid rgba(168,245,66,.13);
          border-radius: 12px;
          background: rgba(168,245,66,.035);
        }
        .stepList li > span {
          width: 28px;
          height: 28px;
          display: grid;
          place-items: center;
          border-radius: 9px;
          background: #a8f542;
          color: #17200c;
          font-size: 12px;
          font-weight: 800;
        }
        .stepList p {
          margin: 2px 0 0;
          color: var(--muted);
          font-size: 13px;
        }
        .stepList a {
          color: var(--accent);
          font-weight: 850;
          word-break: break-all;
        }
        .primaryAction {
          width: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          border: 0;
          border-radius: 13px;
          background: linear-gradient(135deg, var(--accent-2), var(--accent-2));
          color: var(--button-text, var(--qeixova-color-ff-ff-ff));
          padding: 15px;
          font-size: 15px;
          font-weight: 800;
          cursor: pointer;
          box-shadow: 0 14px 30px rgba(245,166,35,.18);
        }
        .primaryAction:disabled {
          opacity: .6;
          cursor: not-allowed;
        }
        .proofHeader {
          display: flex;
          gap: 12px;
          align-items: center;
        }
        .platformChoicePanel {
          display: grid;
          gap: 10px;
          border: 1px solid rgba(26,239,34,.12);
          border-radius: 12px;
          background: rgba(26,239,34,.06);
          padding: 12px;
        }
        .platformChoiceHead {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
        }
        .platformChoiceHead div {
          display: grid;
          gap: 3px;
        }
        .platformChoiceHead span {
          color: var(--accent-2);
          font-size: 10px;
          font-weight: 800;
          text-transform: uppercase;
        }
        .platformChoiceHead strong {
          color: var(--text);
          font-size: 13px;
        }
        .platformChoiceHead em {
          color: var(--accent);
          font-size: 13px;
          font-style: normal;
          font-weight: 800;
          white-space: nowrap;
          /* no-op refresh - header vars */
        }
        .platformChoiceGrid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
        }
        .platformChoice {
          display: grid;
          grid-template-columns: auto minmax(0, 1fr);
          gap: 4px 8px;
          align-items: center;
          border: 1px solid var(--border);
          border-radius: 10px;
          background: var(--card-bg);
          padding: 10px;
          cursor: pointer;
          text-decoration: none;
        }
        .missionDetailActions { display: grid; gap: 9px; }
        .myMissionsLink { transition: border-color .16s ease, background .16s ease, color .16s ease; }
        .myMissionsLink:hover { border-color: rgba(26,239,34,.48) !important; background: rgba(26,239,34,.07) !important; color: var(--qeixova-color-0a-0a-0a) !important; }
        .removeSelectionAction { width: 100%; border: 1px solid var(--border); border-radius: 11px; background: transparent; color: var(--muted); padding: 11px; font-size: 12px; font-weight: 850; cursor: pointer; }
        .platformChoice.active {
          border-color: rgba(26,239,34,.45);
          background: rgba(26,239,34,.1);
        }
        .platformChoice input {
          width: 16px;
          height: 16px;
          accent-color: var(--accent);
        }
        .platformChoice span {
          color: var(--qeixova-color-0a-0a-0a);
          font-size: 12px;
          font-weight: 850;
          overflow-wrap: anywhere;
        }
        .platformChoice strong {
          grid-column: 2;
          color: var(--accent);
          font-size: 11px;
        }
        .proofUpload {
          display: grid;
          gap: 10px;
        }
        .proofUpload input {
          display: none;
        }
        .proofUpload > button {
          border: 1px dashed rgba(245,166,35,.42);
          border-radius: 12px;
          background: rgba(245,166,35,.08);
          color: var(--accent-2);
          padding: 18px;
          font-weight: 800;
          cursor: pointer;
        }
        .proofUpload small {
          color: var(--muted);
          font-size: 12px;
        }
        .screenshotGrid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
        }
        .screenshotGrid div {
          display: grid;
          gap: 6px;
        }
        .screenshotGrid img {
          width: 100%;
          height: 130px;
          object-fit: cover;
          border: 1px solid var(--border);
          border-radius: 12px;
        }
        .screenshotGrid button {
          border: 0;
          border-radius: 9px;
          background: var(--danger-light);
          color: var(--danger);
          padding: 8px;
          font-weight: 850;
          cursor: pointer;
        }
        .proofInput {
          width: 100%;
          border: 1px solid var(--border);
          border-radius: 12px;
          background: var(--card-bg);
          color: var(--text);
          padding: 13px 14px;
          font: inherit;
          outline: none;
        }
        textarea.proofInput {
          resize: vertical;
        }
        .errorBox {
          margin: 0;
          border: 1px solid var(--danger-light-border);
          border-radius: 12px;
          background: var(--danger-light);
          color: var(--danger);
          padding: 12px;
          font-weight: 850;
        }
        .modalSuccess {
          justify-items: center;
          text-align: center;
          padding: 34px 22px;
        }
        .successMark {
          width: 64px;
          height: 64px;
          display: grid;
          place-items: center;
          border: 1px solid rgba(26,239,34,.3);
          border-radius: 18px;
          background: rgba(26,239,34,.1);
          color: var(--accent);
          font-weight: 800;
        }
        .pendingReward {
          width: 100%;
          grid-template-columns: 1fr;
        }
        .modalSuccess button {
          border: 0;
          border-radius: 13px;
          background: linear-gradient(135deg, var(--accent-2), #d89420);
          color: var(--qeixova-color-ff-ff-ff);
          padding: 14px 18px;
          font-weight: 800;
          cursor: pointer;
        }
        @media (max-width: 640px) {
          .missionModalBackdrop {
            align-items: flex-end;
            padding: 0;
          }
          .missionModalSheet {
            border-radius: 20px 20px 0 0;
          }
          .modalContent,
          .modalSuccess {
            padding: 20px 16px 28px;
          }
          .missionBriefHeader,
          .rewardBanner,
          .platformChoiceGrid,
          .screenshotGrid {
            grid-template-columns: 1fr;
          }
          .detailCard {
            grid-template-columns: 1fr;
            gap: 5px;
          }
          .detailGrid { grid-template-columns: 1fr; }
          .missionBriefHeader button {
            justify-self: start;
          }
          .sectionHead {
            display: grid;
          }
          .sectionHead strong {
            text-align: left;
          }
        }
      `}</style>
    </div>
  );
}
