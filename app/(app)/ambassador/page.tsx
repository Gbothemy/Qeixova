"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { AMBASSADOR_ACTIVATED_EVENT } from "@/lib/useAmbassadorActive";

type Application = { qeixova_name: string; qeixova_username: string; full_name: string; whatsapp_phone: string; status: string };
type Dashboard = { referralCode: string; referralCount: number; businessReferralCount: number; referralEarnings: number };

export default function AmbassadorPage() {
  const [application, setApplication] = useState<Application | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [fields, setFields] = useState({ qeixovaName: "", qeixovaUsername: "", whatsappPhone: "" });

  async function load() {
    const response = await fetch("/api/ambassador", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || (response.status === 401 ? "Sign in to view this page." : "Your ambassador details could not load. Please try again."));
    setApplication(data.application);
    setDashboard(data.dashboard);
    if (data.application) setFields({ qeixovaName: data.application.qeixova_name, qeixovaUsername: data.application.qeixova_username, whatsappPhone: data.application.whatsapp_phone });
    else if (!data.eligible) setError("Complete and get approval for your welcome mission to unlock ambassador registration.");
  }

  useEffect(() => {
    load().catch((reason: Error) => setError(reason.message)).finally(() => setLoading(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch("/api/ambassador", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, fullName: fields.qeixovaName }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not register.");
      window.dispatchEvent(new Event(AMBASSADOR_ACTIVATED_EVENT));
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not register."); }
    finally { setSaving(false); }
  }

  async function copyReferralLink() {
    if (!dashboard?.referralCode) return;
    const url = `${window.location.origin}/register?ref=${encodeURIComponent(dashboard.referralCode)}`;
    try { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { setError("Could not copy the link. You can copy the referral code instead."); }
  }

  return <main className="ambassadorPage ambassadorDashboardPage">
    <Link href="/creator" className="ambassadorBack">← Home</Link>
    {loading ? <section className="ambassadorFormCard"><p>Loading your ambassador dashboard…</p></section> : application ? <>
      <section className="ambassadorDashHero">
        <div><span className="ambassadorEyebrow">THE QEIXOVA AMBASSADOR PROGRAM</span><h1>Your community.<br /><em>Your impact.</em></h1><p>Welcome, {application.full_name}. Your ambassador account is active. Share your link and see your referrals grow.</p></div>
        <span className="ambassadorActiveBadge"><i /> Ambassador active</span>
      </section>
      <section className="ambassadorShareCard">
        <div><span className="ambassadorEyebrow">YOUR PERSONAL REFERRAL LINK</span><h2>Invite your community</h2><p>Friends who register with your link will be connected to your account.</p></div>
        <div className="ambassadorReferralBox"><code>{dashboard?.referralCode ? `${typeof window !== "undefined" ? window.location.origin : ""}/register?ref=${dashboard.referralCode}` : "Your referral link is being prepared…"}</code><button type="button" onClick={copyReferralLink} disabled={!dashboard?.referralCode}>{copied ? "Copied ✓" : "Copy link"}</button></div>
      </section>
      <section className="ambassadorStatsGrid" aria-label="Ambassador performance">
        <article><span className="ambassadorStatIcon">↗</span><span className="ambassadorStatLabel">Partners referred</span><strong>{(dashboard?.referralCount ?? 0).toLocaleString()}</strong><small>Partners linked to your code</small></article>
        <article><span className="ambassadorStatIcon">⌂</span><span className="ambassadorStatLabel">Businesses referred</span><strong>{(dashboard?.businessReferralCount ?? 0).toLocaleString()}</strong><small>Businesses linked to your code</small></article>
        <article><span className="ambassadorStatIcon">✦</span><span className="ambassadorStatLabel">Referral earnings</span><strong>{(dashboard?.referralEarnings ?? 0).toLocaleString()} <small>QLT</small></strong><small>Credited from eligible activity</small></article>
        <article><span className="ambassadorStatIcon">◎</span><span className="ambassadorStatLabel">Program status</span><strong className="ambassadorStatActive">Active</strong><small>You can invite partners and businesses</small></article>
      </section>
      <section className="ambassadorRatesPanel"><div><span className="ambassadorEyebrow">HOW YOU EARN</span><h2>Commission on successful activity</h2><p>Rewards are tied to completed eligible missions, not just signups.</p></div><div className="ambassadorRateRows"><div><b>10%</b><span><strong>Partner referrals</strong><small>Share of eligible mission earnings</small></span></div><div><b>15%</b><span><strong>Business referrals</strong><small>Share of eligible commission per successful mission</small></span></div></div></section>
      <p className="ambassadorTerms">Referral totals and earnings reflect activity currently recorded by Qeixova. Commissions are credited after eligible missions are successfully completed.</p>
    </> : <>
      <section className="ambassadorHero"><span className="ambassadorEyebrow">THE QEIXOVA AMBASSADOR PROGRAM</span><h1>Grow your community.<br /><em>Earn as it grows.</em></h1><p>Share Qeixova with people and businesses you believe in. As they complete eligible missions and campaigns, you can earn a share of the resulting activity.</p></section>
      <section className="ambassadorCommissionGrid" aria-label="Commission rates"><article><span className="ambassadorRate">10%</span><h2>Partner referrals</h2><p>Earn 10% of eligible mission earnings generated by partners who join through your referral.</p></article><article><span className="ambassadorRate">15%</span><h2>Business referrals</h2><p>Earn 15% of the eligible commission on each successful mission completed through a business you refer.</p></article></section>
      <section className="ambassadorDetails"><div><span className="ambassadorEyebrow">WHAT YOU’LL DO</span><h2>Make good connections count.</h2></div><ul><li>Invite genuine partners and businesses to join Qeixova.</li><li>Help new members understand how missions and campaigns work.</li><li>Build trust by sharing clear, honest information about the platform.</li><li>Get recognition as an early community ambassador and receive program updates.</li></ul></section>
      <p className="ambassadorTerms">Commissions are based on eligible, successfully completed activity. A signup alone does not earn a commission.</p>
      <section className="ambassadorFormCard" id="register"><span className="ambassadorEyebrow">TAKE THE NEXT STEP</span><h2>Register as an Ambassador</h2><p className="ambassadorFormMessage">Register once to activate your ambassador account and get your personal referral link.</p>
        {error && <p className="ambassadorFormError" role="alert">{error}</p>}
        {!error.includes("welcome mission") && <form onSubmit={submit} className="ambassadorForm">
          <label>Full Name<input required maxLength={120} value={fields.qeixovaName} onChange={(e) => setFields({ ...fields, qeixovaName: e.target.value })} /></label>
          <label>Qeixova username<input required maxLength={120} placeholder="@username" value={fields.qeixovaUsername} onChange={(e) => setFields({ ...fields, qeixovaUsername: e.target.value })} /></label>
          <label>WhatsApp phone number<input required maxLength={120} type="tel" autoComplete="tel" placeholder="Include your country code" value={fields.whatsappPhone} onChange={(e) => setFields({ ...fields, whatsappPhone: e.target.value })} /></label>
          <button className="ambassadorPrimaryButton" disabled={saving}>{saving ? "Activating…" : "Register and activate"} <span aria-hidden="true">→</span></button>
        </form>}
      </section>
    </>}
  </main>;
}
