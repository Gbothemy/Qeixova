"use client";
import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { warmAccountData } from "@/lib/accountApiCache";

export default function BusinessLoginPage() {
  const router = useRouter();
  const [form, setForm] = useState({ email: "", password: "", code: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [requiresTwoFactor,setRequiresTwoFactor]=useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setError("");
    try {
      const res = await fetch("/api/business/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.requiresTwoFactor) { setRequiresTwoFactor(true); setError(data.message || ""); }
      else if (res.ok) {
        if (!window.Nativine?.isApp) window.sessionStorage.setItem("qeixova:show-android-install", "1");
        try {
          window.sessionStorage.setItem("qeixova:business-login", JSON.stringify(data.business));
        } catch {}
        await warmAccountData("business");
        router.replace("/business/dashboard");
      } else setError(data.error || "Login failed");
    } catch {
      setError("Could not connect to Qeixova. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const inp: React.CSSProperties = {
    width: "100%", marginTop: 7, padding: "13px 14px",
    borderRadius: 11, border: "1.5px solid var(--qeixova-color-e1-e1-e1)",
    fontSize: 14, outline: "none", color: "var(--qeixova-color-0a-0a-0a)", background: "var(--qeixova-color-f2-f2-f2)",
    transition: "border-color 0.15s",
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--qeixova-color-fa-fa-fa)", display: "flex", flexDirection: "column" }}>
      {/* Nav */}
      <nav style={{ padding: "0 24px", height: 60, display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--qeixova-color-ee-ee-ee)" }}>
        <Link href="/" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none" }}>
          <Image src="/qeixova-icon.png" alt="Qeixova" width={30} height={30} style={{ borderRadius: 8, objectFit: "contain" }} />
          <span style={{ fontWeight: 800, fontSize: 15, color: "var(--qeixova-color-0a-0a-0a)" }}>Qeixova</span>
          <span style={{ fontSize: 10, color: "#F5A623", background: "rgba(245,166,35,0.1)", border: "1px solid rgba(245,166,35,0.2)", borderRadius: 6, padding: "2px 8px", fontWeight: 700, letterSpacing: 0.5 }}>BUSINESS</span>
        </Link>
        <Link href="/register" style={{ fontSize: 13, color: "#F5A623", fontWeight: 700, textDecoration: "none" }}>Create account →</Link>
      </nav>

      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "32px 20px" }}>
        <div style={{ width: "100%", maxWidth: 400 }}>

          {/* Header */}
          <div style={{ textAlign: "center", marginBottom: 36 }}>
            <div style={{ width: 64, height: 64, borderRadius: 20, background: "linear-gradient(135deg, #F5A623, #d89420)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px", boxShadow: "0 8px 28px rgba(245,166,35,0.3)" }}>
              <Image src="/qeixova-icon.png" alt="Qeixova" width={36} height={36} style={{ objectFit: "contain", filter: "brightness(0)" }} />
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 900, color: "var(--qeixova-color-0a-0a-0a)", marginBottom: 6, letterSpacing: -0.5 }}>Business Portal</h1>
            <p style={{ fontSize: 14, color: "var(--qeixova-color-44-44-44)" }}>Sign in to manage your campaigns</p>
          </div>

          {/* Card */}
          <div style={{ background: "linear-gradient(145deg, color-mix(in srgb, var(--qeixova-color-f3-f3-f3) 82%, transparent), color-mix(in srgb, var(--qeixova-color-fa-fa-fa) 72%, transparent))", borderRadius: 20, padding: "28px 24px", border: "1px solid rgba(245,166,35,0.22)", boxShadow: "0 24px 70px rgba(0,0,0,0.32), 0 0 0 1px rgba(255,255,255,0.035) inset", backdropFilter: "blur(22px)", WebkitBackdropFilter: "blur(22px)" }}>
            {error && (
              <div style={{ background: "rgba(229,62,62,0.07)", border: "1px solid rgba(229,62,62,0.2)", borderRadius: 10, padding: "11px 14px", marginBottom: 20, fontSize: 13, color: "#e53e3e", display: "flex", alignItems: "center", gap: 8 }}>
                <span>⚠️</span> {error}
              </div>
            )}
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: "var(--qeixova-color-55-55-55)", letterSpacing: 0.8, textTransform: "uppercase" }}>Email</label>
                <input type="email" placeholder="business@company.com" value={form.email}
                  onChange={e => setForm(p => ({ ...p, email: e.target.value }))} required style={inp}
                  onFocus={e => (e.target.style.borderColor = "#F5A623")} onBlur={e => (e.target.style.borderColor = "var(--qeixova-color-e1-e1-e1)")} />
              </div>
              {requiresTwoFactor&&<div><label style={{fontSize:11,fontWeight:700,color:'var(--qeixova-color-55-55-55)'}}>SECURITY CODE</label><input inputMode="numeric" maxLength={6} placeholder="6-digit email code" value={form.code} onChange={e=>setForm(p=>({...p,code:e.target.value.replace(/\D/g,'')}))} required style={inp}/></div>}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label style={{ fontSize: 11, fontWeight: 700, color: "var(--qeixova-color-55-55-55)", letterSpacing: 0.8, textTransform: "uppercase" }}>Password</label>
                </div>
                <div style={{ position: "relative", marginTop: 7 }}>
                  <input type={showPassword ? "text" : "password"} placeholder="Your password" value={form.password}
                    onChange={e => setForm(p => ({ ...p, password: e.target.value }))} required style={{ ...inp, marginTop: 0, paddingRight: 56, background: "color-mix(in srgb, var(--qeixova-color-f2-f2-f2) 78%, transparent)" }}
                    onFocus={e => (e.target.style.borderColor = "#F5A623")} onBlur={e => (e.target.style.borderColor = "var(--qeixova-color-e1-e1-e1)")} />
                  <PasswordVisibilityButton visible={showPassword} onClick={() => setShowPassword(value => !value)} label={showPassword ? "Hide password" : "Show password"} />
                </div>
              </div>
              <button type="submit" disabled={loading} style={{
                background: loading ? "var(--qeixova-color-ee-ee-ee)" : "linear-gradient(135deg, #F5A623, #d89420)",
                color: loading ? "var(--qeixova-color-55-55-55)" : "var(--qeixova-color-ff-ff-ff)", border: "none", borderRadius: 12,
                padding: "14px", fontWeight: 800, fontSize: 15,
                cursor: loading ? "not-allowed" : "pointer", marginTop: 4,
                boxShadow: loading ? "none" : "0 6px 20px rgba(245,166,35,0.28)",
                display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              }}>
                {loading ? (
                  <>
                    <span style={{ width: 16, height: 16, border: "2px solid var(--qeixova-color-bb-bb-bb)", borderTopColor: "var(--qeixova-color-33-33-33)", borderRadius: "50%", display: "inline-block", animation: "spin 0.8s linear infinite" }} />
                    Preparing business workspace...
                  </>
                ) : "Login →"}
              </button>
            </form>
            <p style={{ textAlign: "center", fontSize: 13, color: "var(--qeixova-color-66-66-66)", marginTop: 20 }}>
              <Link href="/forgot-password" style={{color:'#F5A623',fontWeight:700,textDecoration:'none'}}>Forgot password?</Link><br/><br/>
              No account?{" "}
              <Link href="/register" style={{ color: "#F5A623", fontWeight: 700, textDecoration: "none" }}>Create one</Link>
            </p>
          </div>

          {/* Account type switcher */}
          <div style={{ marginTop: 20, background: "var(--qeixova-color-f5-f5-f5)", border: "1px solid var(--qeixova-color-e5-e5-e5)", borderRadius: 14, padding: "14px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ width: 28, height: 28, borderRadius: 8, background: "rgba(245,166,35,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <img src="/icon-task.svg" width={14} height={14} style={{ filter: "invert(72%) sepia(60%) saturate(500%) hue-rotate(5deg)" }} alt="" />
              </div>
              <span style={{ fontSize: 12, color: "var(--qeixova-color-44-44-44)" }}>Business Login</span>
            </div>
            <Link href="/login" style={{ fontSize: 12, color: "#1AEF22", fontWeight: 700, textDecoration: "none", display: "flex", alignItems: "center", gap: 6 }}>
              <div style={{ width: 24, height: 24, borderRadius: 6, background: "rgba(26,239,34,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <img src="/icon-profile.svg" width={12} height={12} style={{ filter: "invert(58%) sepia(98%) saturate(400%) hue-rotate(83deg) brightness(110%)" }} alt="" />
              </div>
              Growth Partner Login →
            </Link>
          </div>
        </div>
      </div>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function PasswordVisibilityButton({ visible, onClick, label }: { visible: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      style={{ position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)", width: 36, height: 36, display: "grid", placeItems: "center", border: "1px solid rgba(245,166,35,.3)", borderRadius: 10, background: "rgba(245,166,35,.09)", color: "#F5A623", cursor: "pointer", padding: 0 }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.8" />
        {!visible && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
      </svg>
    </button>
  );
}
