"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import BusinessLoading from "@/components/BusinessLoading";
import BusinessSidebar from "@/components/BusinessSidebar";
import PremiumBadge from "@/components/PremiumBadge";

interface Completion {
  id: number;
  full_name: string;
  is_premium?: boolean;
  email: string;
  status: string;
  completed_at: string;
  rejection_reason: string | null;
  proof_summary?: {
    hasProof?: boolean;
    hasScreenshots?: boolean;
    selectedPlatforms?: ProofPlatform[];
  };
  qlt_awarded?: number;
}

interface Task {
  id: number;
  title: string;
  category: string;
  reward: number;
  mission_type: string;
  is_active: boolean;
  status: string;
  total_completions: number;
  approved_completions: number;
  pending_completions: number;
  rejected_completions: number;
  target_completion_count: number;
  created_at: string;
  campaign_metadata?: { rejectionReason?: string };
  instructions?: string;
  steps?: string[];
  task_link?: string;
  duration?: string;
  campaign_goal?: string;
  target_platforms?: string[];
  target_professions?: string[];
  target_interests?: string[];
  target_states?: string[];
  total_budget?: number;
  budget_used?: number;
  participant_count?: number;
  campaign_pricing?: Record<string, number | string>;
  updated_at?: string;
  approved_at?: string;
  expires_at?: string;
}

interface CampaignTransaction {
  id: number;
  type: string;
  amount: number;
  label: string;
  status: string;
  provider?: string;
  reference?: string;
  created_at: string;
}

interface CampaignEvent {
  id: number;
  event_type: string;
  description: string;
  details?: Record<string, unknown>;
  created_at: string;
}

const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  pending: { bg: "rgba(245,166,35,0.08)", color: "#F5A623" },
  approved: { bg: "rgba(26,239,34,0.08)", color: "#1AEF22" },
  rejected: { bg: "rgba(229,62,62,0.08)", color: "#e53e3e" },
};

type ProofPlatform = { id: string; label: string; platform: string; rewardQlt: number };

function PlatformChips({ platforms }: { platforms: ProofPlatform[] }) {
  if (platforms.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 7 }}>
      {platforms.map((platform) => (
        <span key={platform.id} style={{ border: "1px solid rgba(245,166,35,0.18)", background: "rgba(245,166,35,0.08)", color: "#F5A623", borderRadius: 999, padding: "3px 7px", fontSize: 10, fontWeight: 900 }}>
          {platform.platform} - {platform.rewardQlt.toLocaleString()} QLT
        </span>
      ))}
    </div>
  );
}

function ProofSummary({ summary }: { summary?: Completion["proof_summary"] }) {
  if (!summary?.hasProof) return null;
  const platforms = summary.selectedPlatforms || [];

  return (
    <div style={{ marginTop: 6 }}>
      <p style={{ fontSize: 11, color: "var(--qeixova-color-55-55-55)", lineHeight: 1.45 }}>
        Proof submitted. Screenshot evidence is private and available only to admin reviewers.
      </p>
      <PlatformChips platforms={platforms} />
    </div>
  );
}

export default function TaskDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const [business, setBusiness] = useState<{ name: string } | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [completions, setCompletions] = useState<Completion[]>([]);
  const [transactions, setTransactions] = useState<CampaignTransaction[]>([]);
  const [events, setEvents] = useState<CampaignEvent[]>([]);
  const [actionLoading, setActionLoading] = useState(false);
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<Completion | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const load = useCallback(() => {
    fetch(`/api/business/tasks/${id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setTask(data.task);
          setCompletions(data.completions);
          setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
          setEvents(Array.isArray(data.events) ? data.events : []);
        }
      });
  }, [id]);

  useEffect(() => {
    fetch("/api/business/me")
      .then((res) => {
        if (res.status === 401) {
          router.replace("/business/login");
          return null;
        }
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (data?.business) setBusiness(data.business);
      });
    load();
  }, [load, router]);

  const handleAction = async (action: string) => {
    setActionLoading(true);
    await fetch(`/api/business/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setActionLoading(false);
    load();
  };

  const handleReview = async (completionId: number, action: "approve" | "reject", rejectionReason?: string) => {
    setReviewingId(completionId);
    await fetch(`/api/business/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, completionId, rejectionReason }),
    });
    setReviewingId(null);
    setRejecting(null);
    setRejectReason("");
    load();
  };

  if (!business || !task) {
    return (
      <BusinessLoading
        title="Loading campaign details"
        detail="Opening performance, submissions, and review controls."
      />
    );
  }

  const progress = task.target_completion_count > 0 ? Math.min((task.approved_completions / task.target_completion_count) * 100, 100) : 0;
  const successfulTransactions = transactions.filter((transaction) => transaction.status === "completed");
  const totalChargedQlt = successfulTransactions.filter((transaction) => transaction.type === "debit").reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
  const totalRefundedQlt = successfulTransactions.filter((transaction) => transaction.type === "credit").reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
  const recordedUpdates = events.filter((event) => event.event_type !== "created");
  const metadata = task.campaign_metadata as (Task["campaign_metadata"] & { objective?: string; targetLocation?: { summary?: string }; selectedPricingLabel?: string; contentType?: string; contentCaption?: string; assetName?: string; pricing?: Record<string, number | string> }) | undefined;
  const pricing = task.campaign_pricing ?? metadata?.pricing;
  const formatDateTime = (value?: string | null) => value ? new Date(value).toLocaleString() : "Not recorded";
  const taskStatus = task.status === "pending_review"
    ? { label: "Under Review", color: "#F5A623", bg: "rgba(245,166,35,0.08)", dot: "#F5A623" }
    : task.status === "rejected"
      ? { label: "Rejected", color: "#e53e3e", bg: "rgba(229,62,62,0.08)", dot: "#e53e3e" }
    : task.is_active
      ? { label: "Active", color: "#1AEF22", bg: "rgba(26,239,34,0.08)", dot: "#1AEF22" }
      : { label: "Paused", color: "var(--qeixova-color-44-44-44)", bg: "rgba(255,255,255,0.04)", dot: "var(--qeixova-color-44-44-44)" };

  return (
    <>
      <BusinessSidebar name={business.name} />
      <main className="page-body business-page-pro">
        <Link href="/business/tasks" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--qeixova-color-55-55-55)", textDecoration: "none", marginBottom: 20, padding: "6px 12px", background: "var(--qeixova-color-f5-f5-f5)", borderRadius: 8, border: "1px solid var(--qeixova-color-e9-e9-e9)" }}>
          <Image src="/icon-home.svg" alt="Back" width={12} height={12} style={{ objectFit: "contain", opacity: 0.4 }} />
          Back to Campaigns
        </Link>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24, flexWrap: "wrap", gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
              <h1 style={{ fontSize: 20, fontWeight: 800, color: "var(--qeixova-color-0a-0a-0a)" }}>{task.title}</h1>
              <div style={{ display: "flex", alignItems: "center", gap: 5, background: taskStatus.bg, borderRadius: 20, padding: "4px 10px" }}>
                <div style={{ width: 5, height: 5, borderRadius: "50%", background: taskStatus.dot }} />
                <span style={{ fontSize: 11, fontWeight: 700, color: taskStatus.color }}>{taskStatus.label}</span>
              </div>
            </div>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--qeixova-color-55-55-55)" }}>{task.category}</span>
              <span style={{ fontSize: 12, color: "#F5A623", fontWeight: 600 }}>{task.reward.toLocaleString()} QLT / completion</span>
              <span style={{ fontSize: 11, color: "var(--qeixova-color-44-44-44)" }}>Created {new Date(task.created_at).toLocaleDateString()}</span>
            </div>
          </div>
          {!["pending_review", "rejected"].includes(task.status) && (
            <button type="button" onClick={() => handleAction(task.is_active ? "pause" : "resume")} disabled={actionLoading} style={{ padding: "9px 18px", borderRadius: 10, border: `1px solid ${task.is_active ? "rgba(229,62,62,0.15)" : "rgba(26,239,34,0.15)"}`, background: task.is_active ? "rgba(229,62,62,0.08)" : "rgba(26,239,34,0.08)", color: task.is_active ? "#e53e3e" : "#1AEF22", fontWeight: 700, fontSize: 13, cursor: "pointer", flexShrink: 0 }}>
              {task.is_active ? "Pause" : "Resume"}
            </button>
          )}
        </div>

        {task.status === "rejected" && task.campaign_metadata?.rejectionReason && (
          <div style={{ background: "rgba(229,62,62,0.08)", border: "1px solid rgba(229,62,62,0.22)", borderRadius: 14, padding: "13px 16px", marginBottom: 20 }}>
            <p style={{ color: "#e53e3e", fontSize: 12, fontWeight: 800, marginBottom: 4 }}>Admin rejection reason</p>
            <p style={{ color: "var(--qeixova-color-22-22-22)", fontSize: 13, lineHeight: 1.5 }}>{task.campaign_metadata.rejectionReason}</p>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 10, marginBottom: 20 }}>
          {[
            { label: "Submissions", value: task.total_completions, color: "#4a9eff", icon: "/icon-task.svg" },
            { label: "People participated", value: Number(task.participant_count ?? task.total_completions), color: "#7c65d1", icon: "/icon-profile.svg" },
            { label: "Approved", value: task.approved_completions, color: "#1AEF22", icon: "/icon-wallet.svg" },
            { label: "Pending", value: task.pending_completions, color: "#F5A623", icon: "/icon-survey.svg" },
            { label: "Rejected", value: task.rejected_completions, color: "#e53e3e", icon: "/icon-app-testing.svg" },
            { label: "Total charges", value: `${totalChargedQlt.toLocaleString()} QLT`, color: "#F5A623", icon: "/icon-wallet.svg" },
          ].map((item) => (
            <div key={item.label} style={{ background: "var(--qeixova-color-f5-f5-f5)", borderRadius: 14, padding: "14px", border: "1px solid var(--qeixova-color-e9-e9-e9)", position: "relative", overflow: "hidden" }}>
              <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: item.color }} />
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <Image src={item.icon} alt={item.label} width={12} height={12} style={{ objectFit: "contain", opacity: 0.35 }} />
                <p style={{ fontSize: 10, color: "var(--qeixova-color-44-44-44)", textTransform: "uppercase", letterSpacing: 0.4, fontWeight: 600 }}>{item.label}</p>
              </div>
              <p style={{ fontSize: 24, fontWeight: 900, color: "var(--qeixova-color-0a-0a-0a)", letterSpacing: 0 }}>{item.value}</p>
            </div>
          ))}
        </div>

        {task.target_completion_count > 0 && (
          <div style={{ background: "var(--qeixova-color-f5-f5-f5)", borderRadius: 14, padding: "16px 18px", border: "1px solid var(--qeixova-color-e9-e9-e9)", marginBottom: 20 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
              <p style={{ fontSize: 13, fontWeight: 600, color: "var(--qeixova-color-0a-0a-0a)" }}>Campaign Progress</p>
              <p style={{ fontSize: 13, fontWeight: 700, color: "#F5A623" }}>{task.approved_completions} / {task.target_completion_count}</p>
            </div>
            <div style={{ height: 6, background: "var(--qeixova-color-ee-ee-ee)", borderRadius: 10, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${progress}%`, background: "linear-gradient(90deg, #F5A623, #1AEF22)", borderRadius: 10, transition: "width 0.4s" }} />
            </div>
            <p style={{ fontSize: 11, color: "var(--qeixova-color-44-44-44)", marginTop: 6 }}>{Math.round(progress)}% of target reached</p>
          </div>
        )}

        <section aria-labelledby="mission-record-title" style={{ background: "var(--qeixova-color-f5-f5-f5)", border: "1px solid var(--qeixova-color-e9-e9-e9)", borderRadius: 16, padding: 18, marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
            <div>
              <p style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: "#F5A623", fontWeight: 800, marginBottom: 5 }}>Mission record</p>
              <h2 id="mission-record-title" style={{ fontSize: 17, color: "var(--qeixova-color-0a-0a-0a)", margin: 0 }}>Full mission details</h2>
            </div>
            <span style={{ fontSize: 12, color: "var(--qeixova-color-55-55-55)" }}>{recordedUpdates.length} recorded update{recordedUpdates.length === 1 ? "" : "s"}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, marginBottom: 16 }}>
            {[
              ["Mission ID", `#${task.id}`],
              ["Campaign goal", task.campaign_goal || task.category],
              ["Mission type", task.mission_type || "engagement"],
              ["Target participants", Number(task.target_completion_count || 0).toLocaleString()],
              ["People participated", Number(task.participant_count ?? task.total_completions).toLocaleString()],
              ["Created", formatDateTime(task.created_at)],
              ["Last mission update", formatDateTime(task.updated_at)],
              ["Approved / launched", formatDateTime(task.approved_at)],
              ["Campaign end date", formatDateTime(task.expires_at)],
              ["Target location", metadata?.targetLocation?.summary || (task.target_states?.length ? task.target_states.join(", ") : "Nationwide")],
            ].map(([label, value]) => (
              <div key={label} style={{ padding: "11px 12px", borderRadius: 11, background: "var(--qeixova-color-ee-ee-ee)", border: "1px solid var(--qeixova-color-e9-e9-e9)" }}>
                <span style={{ display: "block", fontSize: 10, color: "var(--qeixova-color-55-55-55)", marginBottom: 4 }}>{label}</span>
                <strong style={{ fontSize: 12, color: "var(--qeixova-color-11-11-11)" }}>{value}</strong>
              </div>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 16 }}>
            <div>
              <h3 style={{ fontSize: 13, color: "var(--qeixova-color-11-11-11)", margin: "0 0 8px" }}>Mission brief</h3>
              <p style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "var(--qeixova-color-44-44-44)", lineHeight: 1.6, margin: 0 }}>{metadata?.objective || task.instructions || "No mission brief was recorded."}</p>
              {(metadata?.contentType || metadata?.assetName || metadata?.selectedPricingLabel) && <p style={{ fontSize: 11, color: "var(--qeixova-color-55-55-55)", lineHeight: 1.6, margin: "8px 0 0" }}><strong>Content:</strong> {[metadata.contentType, metadata.assetName, metadata.selectedPricingLabel].filter(Boolean).join(" · ")}</p>}
              {metadata?.contentCaption && <p style={{ whiteSpace: "pre-wrap", fontSize: 11, color: "var(--qeixova-color-44-44-44)", lineHeight: 1.55, margin: "8px 0 0" }}><strong>Campaign caption:</strong> {metadata.contentCaption}</p>}
              {task.task_link && <a href={task.task_link} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 9, color: "#b77900", fontSize: 12, overflowWrap: "anywhere" }}>Open campaign content</a>}
            </div>
            <div>
              <h3 style={{ fontSize: 13, color: "var(--qeixova-color-11-11-11)", margin: "0 0 8px" }}>Required mission steps</h3>
              {task.steps?.length ? <ol style={{ margin: 0, paddingLeft: 20, color: "var(--qeixova-color-44-44-44)", fontSize: 12, lineHeight: 1.65 }}>{task.steps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol> : <p style={{ fontSize: 12, color: "var(--qeixova-color-44-44-44)" }}>No steps were recorded.</p>}
            </div>
            <div>
              <h3 style={{ fontSize: 13, color: "var(--qeixova-color-11-11-11)", margin: "0 0 8px" }}>Platforms and audience</h3>
              <p style={{ fontSize: 12, color: "var(--qeixova-color-44-44-44)", lineHeight: 1.6, margin: 0 }}><strong>Platforms:</strong> {task.target_platforms?.join(", ") || "Not specified"}<br /><strong>Audience:</strong> {task.target_professions?.join(", ") || "Broad audience"}<br /><strong>Interests:</strong> {task.target_interests?.join(", ") || "Broad audience"}</p>
            </div>
            <div>
              <h3 style={{ fontSize: 13, color: "var(--qeixova-color-11-11-11)", margin: "0 0 8px" }}>Budget and charges</h3>
              <p style={{ fontSize: 12, color: "var(--qeixova-color-44-44-44)", lineHeight: 1.75, margin: 0 }}>
                <strong>Total charged:</strong> {totalChargedQlt.toLocaleString()} QLT (≈ ₦{Math.round(totalChargedQlt / 10).toLocaleString()})<br />
                <strong>Refunded:</strong> {totalRefundedQlt.toLocaleString()} QLT (≈ ₦{Math.round(totalRefundedQlt / 10).toLocaleString()})<br />
                <strong>Net paid:</strong> {Math.max(0, totalChargedQlt - totalRefundedQlt).toLocaleString()} QLT (≈ ₦{Math.round(Math.max(0, totalChargedQlt - totalRefundedQlt) / 10).toLocaleString()})<br />
                <strong>Budget used:</strong> {Number(task.budget_used || 0).toLocaleString()} QLT<br />
                <strong>Reserved budget:</strong> {Number(task.total_budget || 0).toLocaleString()} QLT<br />
                {pricing?.contributorRewardsQlt !== undefined && <><strong>Participant rewards:</strong> {Number(pricing.contributorRewardsQlt).toLocaleString()} QLT<br /></>}
                {pricing?.commissionAmountQlt !== undefined && <><strong>Platform commission:</strong> {Number(pricing.commissionAmountQlt).toLocaleString()} QLT<br /></>}
                {pricing?.verificationAmountQlt !== undefined && <><strong>Verification charge:</strong> {Number(pricing.verificationAmountQlt).toLocaleString()} QLT</>}
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="transaction-history-title" style={{ background: "var(--qeixova-color-f5-f5-f5)", border: "1px solid var(--qeixova-color-e9-e9-e9)", borderRadius: 16, padding: 18, marginBottom: 20 }}>
          <h2 id="transaction-history-title" style={{ fontSize: 15, color: "var(--qeixova-color-0a-0a-0a)", margin: "0 0 12px" }}>Payment history</h2>
          {transactions.length === 0 ? <p style={{ fontSize: 12, color: "var(--qeixova-color-55-55-55)" }}>No campaign wallet transactions were found for this mission.</p> : transactions.map((transaction) => (
            <div key={transaction.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 8, padding: "10px 0", borderTop: "1px solid var(--qeixova-color-e9-e9-e9)" }}>
              <div><strong style={{ display: "block", fontSize: 12, color: "var(--qeixova-color-11-11-11)" }}>{transaction.label}</strong><span style={{ fontSize: 10, color: "var(--qeixova-color-55-55-55)" }}>{formatDateTime(transaction.created_at)} · {transaction.status} · {transaction.reference || "No reference"}</span></div>
              <strong style={{ fontSize: 12, color: transaction.type === "credit" ? "#188448" : "#b77900" }}>{transaction.type === "credit" ? "+" : "−"}{Number(transaction.amount).toLocaleString()} QLT</strong>
            </div>
          ))}
        </section>

        <section aria-labelledby="mission-activity-title" style={{ background: "var(--qeixova-color-f5-f5-f5)", border: "1px solid var(--qeixova-color-e9-e9-e9)", borderRadius: 16, padding: 18, marginBottom: 20 }}>
          <h2 id="mission-activity-title" style={{ fontSize: 15, color: "var(--qeixova-color-0a-0a-0a)", margin: "0 0 12px" }}>Mission activity and updates</h2>
          {events.length === 0 ? <p style={{ fontSize: 12, color: "var(--qeixova-color-55-55-55)" }}>Earlier activity was not recorded. The mission creation date is shown above.</p> : events.map((event) => (
            <div key={event.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderTop: "1px solid var(--qeixova-color-e9-e9-e9)" }}>
              <strong style={{ fontSize: 12, color: "var(--qeixova-color-11-11-11)" }}>{event.description}</strong>
              <span style={{ fontSize: 10, color: "var(--qeixova-color-55-55-55)", whiteSpace: "nowrap" }}>{formatDateTime(event.created_at)}</span>
            </div>
          ))}
        </section>

        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <p style={{ fontSize: 15, fontWeight: 700, color: "var(--qeixova-color-0a-0a-0a)" }}>Submissions</p>
            <span style={{ fontSize: 12, color: "var(--qeixova-color-55-55-55)", background: "var(--qeixova-color-f5-f5-f5)", border: "1px solid var(--qeixova-color-e9-e9-e9)", borderRadius: 20, padding: "3px 10px" }}>{completions.length} total</span>
          </div>
          {task.pending_completions > 0 && (
            <div style={{ background: "rgba(245,166,35,0.07)", border: "1px solid rgba(245,166,35,0.2)", borderRadius: 14, padding: "12px 14px", marginBottom: 12 }}>
              <p style={{ color: "#F5A623", fontSize: 12, fontWeight: 800, marginBottom: 3 }}>Verification queue</p>
              <p style={{ color: "var(--qeixova-color-55-55-55)", fontSize: 12, lineHeight: 1.5 }}>Proof screenshots are private to admin reviewers. Use admin proof approval for evidence inspection.</p>
            </div>
          )}
          {completions.length === 0 ? (
            <div style={{ background: "var(--qeixova-color-f5-f5-f5)", borderRadius: 14, padding: "36px", textAlign: "center", border: "1px solid var(--qeixova-color-e9-e9-e9)" }}>
              <Image src="/icon-survey.svg" alt="" width={36} height={36} style={{ objectFit: "contain", opacity: 0.15, marginBottom: 12 }} />
              <p style={{ color: "var(--qeixova-color-44-44-44)", fontSize: 13 }}>No submissions yet. Share your campaign to get started.</p>
            </div>
          ) : (
            <div style={{ background: "var(--qeixova-color-f5-f5-f5)", borderRadius: 14, border: "1px solid var(--qeixova-color-e9-e9-e9)", overflow: "hidden" }}>
              {completions.map((completion, index) => {
                const statusColor = STATUS_COLORS[completion.status] ?? STATUS_COLORS.pending;
                return (
                  <div key={completion.id} style={{ padding: "13px 16px", borderBottom: index < completions.length - 1 ? "1px solid var(--qeixova-color-ee-ee-ee)" : "none", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                      <div style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--qeixova-color-ee-ee-ee)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                        <Image src="/icon-profile.svg" alt="" width={16} height={16} style={{ objectFit: "contain", opacity: 0.3 }} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <p style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, fontWeight: 600, color: "var(--qeixova-color-0a-0a-0a)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{completion.full_name}{completion.is_premium ? <PremiumBadge /> : null}</p>
                        <p style={{ fontSize: 11, color: "var(--qeixova-color-44-44-44)", marginTop: 1 }}>{completion.email} - {new Date(completion.completed_at).toLocaleDateString()}</p>
                        <ProofSummary summary={completion.proof_summary} />
                        {typeof completion.qlt_awarded === "number" && (
                          <p style={{ fontSize: 11, color: "#1AEF22", marginTop: 4, fontWeight: 800 }}>
                            Selected reward: {completion.qlt_awarded.toLocaleString()} QLT
                          </p>
                        )}
                        {completion.rejection_reason && <p style={{ fontSize: 11, color: "#e53e3e", marginTop: 2 }}>Reason: {completion.rejection_reason}</p>}
                      </div>
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 8, background: statusColor.bg, color: statusColor.color, flexShrink: 0 }}>
                        {completion.status}
                      </span>
                      {completion.status === "pending" && (
                        <>
                          <button type="button" disabled={reviewingId === completion.id} onClick={() => handleReview(completion.id, "approve")} style={{ border: "1px solid rgba(26,239,34,0.22)", background: "rgba(26,239,34,0.08)", color: "#1AEF22", borderRadius: 8, padding: "6px 10px", fontSize: 11, fontWeight: 800, cursor: "pointer" }}>Approve</button>
                          <button type="button" disabled={reviewingId === completion.id} onClick={() => setRejecting(completion)} style={{ border: "1px solid rgba(229,62,62,0.2)", background: "rgba(229,62,62,0.08)", color: "#e53e3e", borderRadius: 8, padding: "6px 10px", fontSize: 11, fontWeight: 800, cursor: "pointer" }}>Reject</button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {rejecting && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", display: "grid", placeItems: "center", padding: 18, zIndex: 100 }}>
          <div style={{ width: "min(100%, 430px)", background: "var(--qeixova-color-f5-f5-f5)", border: "1px solid var(--qeixova-color-dd-dd-dd)", borderRadius: 18, padding: 18 }}>
            <p style={{ fontSize: 16, fontWeight: 800, color: "var(--qeixova-color-0a-0a-0a)", marginBottom: 6 }}>Reject submission</p>
            <p style={{ fontSize: 12, color: "var(--qeixova-color-55-55-55)", lineHeight: 1.5, marginBottom: 12 }}>Give {rejecting.full_name} a clear reason so they can improve future proof quality.</p>
            <textarea value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} rows={4} placeholder="Example: Screenshot does not show the required repost or timestamp." style={{ width: "100%", border: "1px solid var(--qeixova-color-cc-cc-cc)", borderRadius: 12, background: "var(--qeixova-color-ee-ee-ee)", color: "var(--qeixova-color-0a-0a-0a)", padding: 12, fontSize: 13, resize: "vertical" }} />
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 14 }}>
              <button type="button" onClick={() => setRejecting(null)} style={{ border: "1px solid var(--qeixova-color-d5-d5-d5)", background: "var(--qeixova-color-ee-ee-ee)", color: "var(--qeixova-color-33-33-33)", borderRadius: 10, padding: "10px 14px", fontWeight: 800, cursor: "pointer" }}>Cancel</button>
              <button type="button" onClick={() => handleReview(rejecting.id, "reject", rejectReason)} disabled={reviewingId === rejecting.id} style={{ border: "none", background: "#e53e3e", color: "var(--qeixova-color-00-00-00)", borderRadius: 10, padding: "10px 14px", fontWeight: 800, cursor: "pointer" }}>Reject</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
