import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasActivePremium } from "@/lib/premium";
import { sql } from "@/lib/db";
import { verifyProof } from "@/lib/verifyProof";
import { checkDailyCap, updateStreak, QLT_PROGRESS_REWARDS } from "@/lib/missionEngine";
import { checkRateLimit, incrementRateLimit, getMissionAttemptState, checkTrustScore, MAX_MISSION_ATTEMPTS, ensureCompletionAttemptSchema } from "@/lib/antiFraud";
import { log } from "@/lib/auditLog";
import { syncCampaignSubmissionFromCompletion } from "@/lib/universalCampaignEngine";
import { createBusinessNotification } from "@/lib/businessNotifications";
import { createContributorNotification } from "@/lib/contributorNotifications";
import { displayLevel } from "@/lib/levels";
import { getBusinessPlatformRewardQlt } from "@/lib/campaignPlatformPricing";
import { expireElapsedMissions } from "@/lib/missionExpiry";
import { platformFeatureEnabled } from "@/lib/adminPlatform";
import { AWARENESS_MISSION_KEY, ensureAwarenessMission, hasApprovedAwarenessMission } from "@/lib/awarenessMission";

function getAllowedMissionTypes(features: unknown) {
  const unlocks = Array.isArray(features) ? features.filter((item): item is string => typeof item === "string") : [];
  const allowed = new Set<string>();

  if (unlocks.length === 0 || unlocks.includes("open_missions") || unlocks.includes("all_missions")) {
    allowed.add("engagement");
    allowed.add("participation");
    allowed.add("premium");
  }
  if (unlocks.includes("engagement_missions")) allowed.add("engagement");
  if (unlocks.includes("participation_missions")) allowed.add("participation");
  if (unlocks.includes("premium_missions")) allowed.add("premium");

  return allowed;
}

function sanitizeProofValue(proofValue: string) {
  const trimmed = proofValue.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("data:image/")) return trimmed;

  try {
    const parsed = JSON.parse(trimmed) as { type?: string; screenshots?: { name?: string; dataUrl?: string }[] };
    if (parsed.type === "screenshots" && Array.isArray(parsed.screenshots)) {
      const screenshots = parsed.screenshots
        .filter((shot) => typeof shot.dataUrl === "string" && shot.dataUrl.startsWith("data:image/"))
        .slice(0, 8)
        .map((shot, index) => ({
          name: typeof shot.name === "string" && shot.name.trim() ? shot.name.slice(0, 120) : `proof-${index + 1}`,
          dataUrl: shot.dataUrl,
        }));

      if (screenshots.length > 0) {
        return JSON.stringify({ type: "screenshots", screenshots });
      }
    }
  } catch {
    // Keep plain URL/text proof as submitted.
  }

  return trimmed;
}

type ProofSubmission = {
  proofForVerification: string;
  storedProof: string | null;
  selectedPlatforms: { id: string; label: string; platform: string; rewardQlt: number }[];
  screenshotCount: number;
};

function parseStoredProofJson(value: string | null) {
  if (!value) return null;
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return { type: "text", value };
  }
}

function parseProofSubmission(proofValue: string): ProofSubmission {
  const trimmed = proofValue.trim();
  if (!trimmed) return { proofForVerification: "", storedProof: null, selectedPlatforms: [], screenshotCount: 0 };

  try {
    const parsed = JSON.parse(trimmed) as {
      type?: string;
      value?: string;
      screenshots?: { name?: string; dataUrl?: string }[];
      selectedPlatforms?: { id?: string; label?: string; platform?: string; rewardQlt?: number }[];
    };
    const selectedPlatforms = Array.isArray(parsed.selectedPlatforms)
      ? parsed.selectedPlatforms
        .filter((option) => typeof option.id === "string" && typeof option.platform === "string")
        .map((option) => ({
          id: String(option.id),
          label: String(option.label || option.platform),
          platform: String(option.platform),
          rewardQlt: Number(option.rewardQlt) || 0,
        }))
      : [];

    if (parsed.type === "screenshots" && Array.isArray(parsed.screenshots)) {
      const screenshots = parsed.screenshots
        .filter((shot) => typeof shot.dataUrl === "string" && shot.dataUrl.startsWith("data:image/"))
        .slice(0, 8)
        .map((shot, index) => ({
          name: typeof shot.name === "string" && shot.name.trim() ? shot.name.slice(0, 120) : `proof-${index + 1}`,
          dataUrl: shot.dataUrl,
        }));
      return {
        proofForVerification: JSON.stringify({ type: "screenshots", screenshots }),
        storedProof: JSON.stringify({ type: "screenshots", screenshots, selectedPlatforms }),
        selectedPlatforms,
        screenshotCount: screenshots.length,
      };
    }

    const value = typeof parsed.value === "string" ? parsed.value.trim() : "";
    return {
      proofForVerification: value,
      storedProof: JSON.stringify({ type: parsed.type || "text", value, selectedPlatforms }),
      selectedPlatforms,
      screenshotCount: 0,
    };
  } catch {
    return { proofForVerification: trimmed, storedProof: sanitizeProofValue(trimmed), selectedPlatforms: [], screenshotCount: 0 };
  }
}

function splitRewardAcrossPlatforms(totalReward: number, platformCount: number) {
  const total = Math.max(0, Math.round(Number(totalReward) || 0));
  const count = Math.max(1, platformCount);
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

function getCampaignPlatformOptions(task: Record<string, unknown>) {
  const metadata = (task.campaign_metadata ?? {}) as {
    selectedPricingOptions?: { id?: string; label?: string; platform?: string; rewardQlt?: number }[];
    selectedPricingPlatforms?: string[];
  };
  if (Array.isArray(metadata.selectedPricingOptions) && metadata.selectedPricingOptions.length > 0) {
    return metadata.selectedPricingOptions
      .filter((option) => option.id && option.platform)
      .map((option) => ({
        id: String(option.id),
        label: String(option.label || option.platform),
        platform: String(option.platform),
        rewardQlt: Math.max(0, Math.round(Number(option.rewardQlt) || 0)),
      }));
  }
  const platforms = Array.isArray(metadata.selectedPricingPlatforms)
    ? metadata.selectedPricingPlatforms.filter((platform): platform is string => typeof platform === "string" && platform.trim().length > 0)
    : [];
  const splitRewards = splitRewardAcrossPlatforms(Number(task.reward ?? 0), platforms.length);
  return platforms.map((platform, index) => ({
    id: `platform-${index}`,
    label: platform,
    platform,
    rewardQlt: getBusinessPlatformRewardQlt(platform) ?? splitRewards[index] ?? 0,
  }));
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const { taskId } = body;
    const proofValue = typeof body.proofValue === "string" ? body.proofValue : "";
    if (!taskId) return NextResponse.json({ error: "taskId required" }, { status: 400 });

    // Ensure columns used by the retry lookup exist before querying them. This
    // is also run by ensureAwarenessMission, but the retry lookup must happen
    // first so that already-saved submissions remain idempotent.
    await ensureCompletionAttemptSchema();

    // A previous request may have saved successfully even if its response was
    // lost. Recognize that retry before active-task and rate-limit checks.
    const attemptState = await getMissionAttemptState(session.userId, Number(taskId));
    if (attemptState.status === "pending") {
      return NextResponse.json({
        ok: true,
        pending: true,
        alreadySubmitted: true,
        message: "Your submission is already received and awaiting review.",
      });
    }

    await ensureAwarenessMission();
    await expireElapsedMissions();
    await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS qlt_bonus INTEGER NOT NULL DEFAULT 0`;

    // ── Anti-fraud: rate limit ────────────────────────────────────────────
    const { allowed: rateOk, remaining } = await checkRateLimit(session.userId);
    if (!rateOk) {
      await log(session.userId, "rate_limit_hit", { taskId, remaining }, "task", taskId);
      return NextResponse.json({
        error: `You've submitted too many missions this hour. Please wait before trying again.`,
      }, { status: 429 });
    }

    const taskRows = await sql`
      SELECT *
      FROM tasks
      WHERE id = ${taskId}
        AND is_active = true
        AND COALESCE(task_status, 'active') = 'active'
        AND (expires_at IS NULL OR expires_at > NOW())
    `;
    if (taskRows.length === 0) return NextResponse.json({ error: "Mission not found or no longer active." }, { status: 404 });

    const task = taskRows[0];
    if (!await platformFeatureEnabled("community") && `${task.category ?? ""} ${task.campaign_goal ?? ""} ${task.campaign_metadata?.bundleId ?? ""}`.toLowerCase().includes("community")) {
      return NextResponse.json({ error: "Community missions are temporarily unavailable." }, { status: 503 });
    }
    const isWelcomeMission = task.mission_key === AWARENESS_MISSION_KEY;

    // ── Anti-fraud: trust score ───────────────────────────────────────────
    // Rejections still lower trust, but a low score must not permanently trap a
    // member outside the compulsory onboarding mission.
    if (!isWelcomeMission) {
      const { allowed: trustOk, trustScore } = await checkTrustScore(session.userId);
      if (!trustOk) {
        await log(session.userId, "fraud_flagged", { taskId, trustScore }, "task", taskId);
        return NextResponse.json({
          error: `Your account has been flagged due to a high rejection rate (trust score: ${trustScore}%). Please contact support.`,
        }, { status: 403 });
      }
    }

    if (!attemptState.canSubmit) {
      const message = attemptState.status === "rejected"
        ? "You have used both attempts for this mission."
        : "This mission already has a pending or approved submission.";
      return NextResponse.json({ error: message }, { status: 409 });
    }

    if (task.mission_key !== AWARENESS_MISSION_KEY && !await hasApprovedAwarenessMission(session.userId)) {
      return NextResponse.json({ error: "Complete and receive approval for the Qeixova Awareness & Verification mission before submitting other missions." }, { status: 403 });
    }
    const proofType = task.proof_type ?? "none";
    const parsedProof = parseProofSubmission(proofValue);
    const platformOptions = getCampaignPlatformOptions(task);
    const selectedIds = new Set(parsedProof.selectedPlatforms.map((option) => option.id));
    const selectedPlatformOptions = platformOptions.filter((option) => selectedIds.has(option.id));
    const fixedRewardRegardlessOfPlatforms = (task.campaign_metadata as { fixedRewardRegardlessOfPlatforms?: boolean } | null)?.fixedRewardRegardlessOfPlatforms === true;
    const requireScreenshotPerPlatform = fixedRewardRegardlessOfPlatforms || isWelcomeMission;
    if (requireScreenshotPerPlatform && (proofType !== "screenshot" || parsedProof.screenshotCount !== selectedPlatformOptions.length)) {
      return NextResponse.json({ error: `Upload one screenshot for each selected platform (${selectedPlatformOptions.length}).` }, { status: 400 });
    }
    if (platformOptions.length > 0 && selectedPlatformOptions.length === 0) {
      return NextResponse.json({ error: "Select at least one platform completed for this mission." }, { status: 400 });
    }
    const baseSelectedReward = fixedRewardRegardlessOfPlatforms
      ? Number(task.reward)
      : platformOptions.length > 0
      ? selectedPlatformOptions.reduce((total, option) => total + option.rewardQlt, 0)
      : Number(task.reward);
    const selectedReward = baseSelectedReward + Math.max(0, Number(task.qlt_bonus) || 0);
    const storedProofBase = parseStoredProofJson(parsedProof.storedProof);
    const storedProof = storedProofBase
      ? JSON.stringify({
        ...storedProofBase,
        selectedPlatforms: selectedPlatformOptions,
        rewardQlt: selectedReward,
      })
      : null;

    if (proofType !== "none" && !proofValue) {
      return NextResponse.json({ error: "Proof of completion is required." }, { status: 400 });
    }

    // ── Verify proof ──────────────────────────────────────────────────────
    const verification = await verifyProof(proofType, parsedProof.proofForVerification, task.title);
    if (!verification.valid) {
      return NextResponse.json({ error: verification.reason }, { status: 422 });
    }

    // ── Budget check ──────────────────────────────────────────────────────
    const budget = Number(task.total_budget ?? 0);
    const budgetUsed = Number(task.budget_used ?? 0);
    if (budget > 0 && budgetUsed + selectedReward > budget) {
      return NextResponse.json({ error: "This mission has reached its completion limit." }, { status: 410 });
    }

    // ── Daily cap check ───────────────────────────────────────────────────
    const { allowed: capOk } = await checkDailyCap(session.userId, selectedReward);
    if (!capOk) {
      return NextResponse.json({
        error: `Daily earning limit reached. Complete more missions tomorrow or level up to increase your cap.`,
      }, { status: 429 });
    }

    // ── Min level check ───────────────────────────────────────────────────
    const minLevel = Number(task.min_level ?? 1);
    const userLevelRows = await sql`
      SELECT l.level_number, l.unlock_features
      FROM users u
      LEFT JOIN levels l ON l.id = u.level_id
      WHERE u.id = ${session.userId}
    `;
    const userLevel = Math.max(1, displayLevel(userLevelRows[0]?.level_number));
    if (task.mission_key !== AWARENESS_MISSION_KEY && userLevel < minLevel) {
      return NextResponse.json({ error: `This mission requires Level ${minLevel}.` }, { status: 403 });
    }

    const allowedTypes = getAllowedMissionTypes(userLevelRows[0]?.unlock_features);
    if (await hasActivePremium(session.userId)) allowedTypes.add("premium");
    const missionType = task.mission_type ?? "engagement";
    if (task.mission_key !== AWARENESS_MISSION_KEY && !allowedTypes.has(missionType)) {
      return NextResponse.json({ error: "This mission type is not unlocked for your level yet." }, { status: 403 });
    }

    const qltProgressReward = Number(task.xp_reward ?? QLT_PROGRESS_REWARDS[missionType] ?? 0);

    // ── Insert completion (DB UNIQUE constraint is final guard) ───────────
    let completionId: number;
    let attemptNumber: number;
    try {
      const completionRows = attemptState.isRetry
        ? await sql`
            UPDATE completions
            SET proof_value = ${storedProof}, status = 'pending', rejection_reason = NULL,
                completed_at = NOW(), xp_awarded = ${qltProgressReward},
                qlt_awarded = ${selectedReward}, attempt_count = attempt_count + 1
            WHERE id = ${attemptState.completionId}
              AND status = 'rejected'
              AND (${isWelcomeMission} OR attempt_count < ${MAX_MISSION_ATTEMPTS})
            RETURNING id, attempt_count
          `
        : await sql`
            INSERT INTO completions (user_id, task_id, proof_value, status, xp_awarded, qlt_awarded, attempt_count)
            VALUES (${session.userId}, ${taskId}, ${storedProof}, 'pending', ${qltProgressReward}, ${selectedReward}, 1)
            RETURNING id, attempt_count
          `;
      if (completionRows.length === 0) {
        return NextResponse.json({ error: "This mission can no longer be resubmitted." }, { status: 409 });
      }
      completionId = Number(completionRows[0].id);
      attemptNumber = Number(completionRows[0].attempt_count ?? 1);
    } catch (err: unknown) {
      // Catch DB unique violation
      if (err && typeof err === "object" && "code" in err && (err as { code: string }).code === "23505") {
        return NextResponse.json({ error: "You have already completed this mission." }, { status: 409 });
      }
      throw err;
    }

    const runFollowUp = async (name: string, action: () => Promise<unknown>) => {
      try {
        return await action();
      } catch (err) {
        console.error(`Mission submission saved, but ${name} failed:`, err);
        return undefined;
      }
    };

    await runFollowUp("contributor notification", () => createContributorNotification({
      userId: session.userId,
      type: "submission_received",
      title: "Submission received",
      message: `Your proof for ${task.title} is now pending review.`,
      href: "/tasks",
      dedupeKey: `submission:${completionId}:attempt:${attemptNumber}:received`,
      metadata: { taskId: Number(taskId), completionId, attemptNumber },
    }));
    await runFollowUp("campaign sync", () => syncCampaignSubmissionFromCompletion({
      taskId: Number(taskId),
      completionId,
      contributorId: session.userId,
      proofValue: storedProof,
      rewardAmount: selectedReward,
    }));
    if (task.business_id) {
      await runFollowUp("business notification", async () => {
        const userRows = await sql`SELECT full_name FROM users WHERE id = ${session.userId}`;
        await createBusinessNotification({
          businessId: Number(task.business_id),
          type: "participation",
          tone: "gold",
          title: "New proof submitted",
          body: `${userRows[0]?.full_name || "A growth partner"} submitted proof for ${task.title}.`,
          status: "Needs review",
          href: `/business/tasks/${taskId}`,
          metadata: { taskId: Number(taskId), completionId, contributorId: session.userId, attemptNumber },
        });
      });
    }
    // ── Increment rate limit counter ──────────────────────────────────────
    await runFollowUp("submission rate counter", () => incrementRateLimit(session.userId));

    // ── Budget tracking ───────────────────────────────────────────────────
    if (budget > 0) {
      await runFollowUp("mission budget counter", async () => {
        await sql`UPDATE tasks SET budget_used = LEAST(total_budget, budget_used + ${selectedReward}) WHERE id = ${taskId}`;
        await sql`UPDATE tasks SET is_active = FALSE WHERE id = ${taskId} AND total_budget > 0 AND budget_used >= total_budget`;
      });
    }

    // ── Streak update ─────────────────────────────────────────────────────
    const streak = await runFollowUp("streak update", () => updateStreak(session.userId));
    const newStreak = streak && typeof streak === "object" && "newStreak" in streak
      ? Number(streak.newStreak)
      : 0;

    // ── Audit log ─────────────────────────────────────────────────────────
    await runFollowUp("audit log", () => log(session.userId, "mission_submitted", {
      taskId, missionType, qltProgressReward, reward: selectedReward, selectedPlatforms: selectedPlatformOptions, newStreak,
      attemptNumber,
    }, "task", taskId));

    return NextResponse.json({
      ok: true,
      pending: true,
      reward: selectedReward,
      xpReward: qltProgressReward,
      qltProgressReward,
      missionType,
      newStreak,
      message: "Submission received. Your QLT will be credited after review.",
      attemptNumber,
      attemptsRemaining: Math.max(0, 1 - attemptState.attemptCount),
    });

  } catch (err) {
    console.error("Mission complete error:", err);
    return NextResponse.json({ error: "Server error. Please try again." }, { status: 500 });
  }
}
