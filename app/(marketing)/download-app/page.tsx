import Link from "next/link";
import type { Metadata } from "next";
import styles from "./download-app.module.css";

const apkUrl = process.env.NEXT_PUBLIC_ANDROID_APK_URL?.trim() || "/downloads/qeixova-android.apk";

export const metadata: Metadata = {
  title: "Download Qeixova for Android",
  description: "Get the Qeixova Android app and continue with your existing account.",
};

export default function DownloadAppPage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/" aria-label="Qeixova home">
          <span className={styles.brandMark}>Q</span><span>qeixova</span>
        </Link>
        <Link className={styles.back} href="/">Back to Qeixova</Link>
      </header>

      <section className={styles.hero}>
        <div className={styles.copy}>
          <span className={styles.kicker}><span /> THE QEIXOVA APP</span>
          <h1>Your community,<br /><em>wherever you go.</em></h1>
          <p>Stay close to your Qeixova community from your Android phone. Sign in with your existing account to pick up right where you left off.</p>
          <div className={styles.availability}><span className={styles.androidIcon} aria-hidden="true">▣</span><span><strong>Android app</strong><small>Available for Android devices</small></span></div>
          {apkUrl ? (
            <a className={styles.download} href={apkUrl} download>Download Android APK <span aria-hidden="true">↓</span></a>
          ) : (
            <button className={styles.download} type="button" disabled>Android APK coming soon <span aria-hidden="true">↓</span></button>
          )}
          <small className={styles.downloadHint}>{apkUrl ? "Download the APK and open it on your Android device to install." : "The APK download will be enabled as soon as the release file is added."}</small>
        </div>
        <div className={styles.visual} aria-label="Qeixova Android app preview">
          <div className={styles.glow} />
          <div className={styles.phone}>
            <div className={styles.speaker} />
            <div className={styles.screen}>
              <div className={styles.status}><span>9:41</span><span>● ▮ ▰</span></div>
              <div className={styles.appHead}><div className={styles.appLogo}>Q</div><div><strong>Qeixova</strong><small>Your growth community</small></div><span className={styles.bell}>♧</span></div>
              <div className={styles.welcome}>Good morning<span>Keep building your momentum.</span></div>
              <div className={styles.statRow}><div><small>Community</small><strong>Connect</strong></div><div><small>Messages</small><strong>Stay close</strong></div></div>
              <div className={styles.feedCard}><div className={styles.feedTop}><span className={styles.avatar}>QT</span><div><strong>Qeixova Tasks</strong><small>Community update</small></div><span className={styles.more}>···</span></div><div className={styles.feedLine} /><div className={styles.feedLineShort} /><div className={styles.reactions}><span>♡ 12</span><span>↗ 4</span><span>▢ 3</span></div></div>
              <div className={styles.nav}><span>⌂</span><span>◉</span><span className={styles.navActive}>✦</span><span>▤</span><span>◯</span></div>
            </div>
            <div className={styles.homeBar} />
          </div>
          <div className={styles.floatBadge}><span>✓</span> Made for your everyday</div>
        </div>
      </section>

      <section className={styles.features}>
        <article><span>01</span><strong>Your account, ready to go</strong><p>Sign in with the Qeixova account you already use.</p></article>
        <article><span>02</span><strong>Community in your pocket</strong><p>Get to your feed, conversations, and workspace from Android.</p></article>
        <article><span>03</span><strong>iOS is coming later</strong><p>The iPhone app is not available yet. We’ll share an update when it’s ready.</p></article>
      </section>
      <footer className={styles.footer}>Qeixova <span>·</span> Built for people growing together</footer>
    </main>
  );
}
