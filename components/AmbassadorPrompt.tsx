"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export default function AmbassadorPrompt() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/ambassador", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active && data?.eligible && !data?.application) setVisible(true); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  if (!visible) return null;
  return (
    <div className="ambassadorPromptBackdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setVisible(false); }}>
      <section className="ambassadorPrompt" role="dialog" aria-modal="true" aria-labelledby="ambassador-prompt-title">
        <button className="ambassadorPromptClose" type="button" aria-label="Close" onClick={() => setVisible(false)}>×</button>
        <span className="ambassadorPromptIcon" aria-hidden="true">✦</span>
        <p className="ambassadorEyebrow">WELCOME MISSION APPROVED</p>
        <h2 id="ambassador-prompt-title">Ready to earn more with Qeixova?</h2>
        <p>You’ve completed your welcome mission. Become a Qeixova Ambassador and earn referral commissions as your community and business partners grow.</p>
        <Link href="/ambassador" className="ambassadorPrimaryButton" onClick={() => setVisible(false)}>Yes, I’m interested <span aria-hidden="true">→</span></Link>
        <button className="ambassadorLaterButton" type="button" onClick={() => setVisible(false)}>Maybe later</button>
      </section>
    </div>
  );
}
