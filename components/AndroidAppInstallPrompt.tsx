"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import styles from "./AndroidAppInstallPrompt.module.css";

const PROMPT_KEY = "qeixova:show-android-install";

export default function AndroidAppInstallPrompt() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    try {
      if (window.Nativine?.isApp) {
        window.sessionStorage.removeItem(PROMPT_KEY);
        return;
      }
      if (window.sessionStorage.getItem(PROMPT_KEY) !== "1") return;
      window.sessionStorage.removeItem(PROMPT_KEY);
      setOpen(true);
    } catch {
      // The install prompt is optional when browser storage is unavailable.
    }
  }, [pathname]);

  if (!open) return null;

  return (
    <div className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="android-install-title" aria-describedby="android-install-description">
        <button className={styles.close} type="button" aria-label="Close" onClick={() => setOpen(false)}>×</button>
        <div className={styles.icon} aria-hidden="true">
          <svg viewBox="0 0 40 40" fill="none"><rect x="7" y="3.5" width="26" height="33" rx="6" stroke="currentColor" strokeWidth="2.5"/><path d="M16 7h8M18 31h4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/><path d="m15 18 5 5 6-7" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </div>
        <span className={styles.eyebrow}>NOW AVAILABLE ON ANDROID</span>
        <h2 id="android-install-title">Take Qeixova with you</h2>
        <p id="android-install-description">The Qeixova Android app is ready. Install it for a convenient mobile experience with your community, messages, and account.</p>
        <div className={styles.platformNote}><span className={styles.androidDot} /> Android is available <span className={styles.separator}>·</span> iOS is not ready yet</div>
        <button className={styles.primary} type="button" onClick={() => { setOpen(false); router.push("/download-app"); }}>
          Install Android app <span aria-hidden="true">→</span>
        </button>
        <button className={styles.secondary} type="button" onClick={() => setOpen(false)}>Continue on the website</button>
      </section>
    </div>
  );
}
