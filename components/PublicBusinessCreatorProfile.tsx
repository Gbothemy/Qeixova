"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type PublicBusiness = { id: number; name: string; industry?: string | null; website?: string | null; bio?: string; location?: string; created_at: string; is_premium: boolean; followed: boolean; follows_contributor: boolean; mutual_follow: boolean; can_follow: boolean; viewer_type: "business" | "contributor" | "anonymous"; follower_count: number };
type PublicPost = { id: number; body: string; media_url: string | null; media_type: string | null; created_at: string; like_count: number; view_count: number; comment_count: number; repost_count: number };

function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "Q"; }
function timeAgo(value: string) {
  const days = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000));
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "1 month ago" : `${months} months ago`;
}

export default function PublicBusinessCreatorProfile({ id }: { id: string }) {
  const [profile, setProfile] = useState<PublicBusiness | null>(null);
  const [posts, setPosts] = useState<PublicPost[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch(`/api/public/businesses/${encodeURIComponent(id)}/creator`, { cache: "no-store" }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not load this business profile.");
      if (active) { setProfile(data.profile); setPosts(Array.isArray(data.posts) ? data.posts : []); }
    }).catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load this business profile."); });
    return () => { active = false; };
  }, [id]);

  const toggleFollow = async () => {
    if (!profile || busy) return;
    setBusy(true);
    setError("");
    const response = await fetch("/api/contributor/creator", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle_follow_business", businessId: profile.id }) }).catch(() => null);
    const data = response ? await response.json().catch(() => ({})) : {};
    if (!response?.ok) setError(data.error || "Sign in as a contributor to follow this business.");
    else setProfile((current) => current ? { ...current, followed: Boolean(data.followed), mutual_follow: Boolean(data.followed && current.follows_contributor), follower_count: Math.max(0, current.follower_count + (data.followed ? 1 : -1)) } : current);
    setBusy(false);
  };

  const backHref = profile?.viewer_type === "business" ? "/business/creator" : "/creator";
  if (!profile) return <main className="publicBusinessProfile"><header><Link href="/creator" aria-label="Back to Creator">←</Link><strong>Business Creator</strong></header><section className="publicBusinessEmpty"><h1>{error ? "Profile unavailable" : "Loading business"}</h1><p>{error || "Opening the public Creator profile."}</p><Link href="/creator">Back to Creator</Link></section><style jsx>{styles}</style></main>;

  const website = profile.website?.trim();
  return <main className="publicBusinessProfile">
    <header><Link href={backHref} aria-label="Back to Creator">←</Link><div><strong>{profile.name}</strong><span>{posts.length} {posts.length === 1 ? "post" : "posts"}</span></div></header>
    <section className="businessIdentity">
      <div className="businessIdentityTop"><span className="businessAvatar">{initials(profile.name)}</span>{profile.can_follow ? <div className="businessActions"><button type="button" className={profile.followed ? "following" : ""} disabled={busy} onClick={() => void toggleFollow()}>{busy ? "Saving…" : profile.followed ? "Unfollow" : "Follow business"}</button>{profile.mutual_follow ? <Link href={`/messages?businessId=${profile.id}`}>Message</Link> : null}</div> : null}</div>
      <h1>{profile.name}{profile.is_premium ? <span className="premiumMark" aria-label="Premium business">✓</span> : null}</h1>
      <span className="businessHandle">Business Creator</span>
      {profile.bio ? <p className="businessBio">{profile.bio}</p> : null}
      <div className="businessMeta">{profile.industry ? <span>{profile.industry}</span> : null}{profile.location ? <span>{profile.location}</span> : null}{website ? <a href={/^https?:\/\//i.test(website) ? website : `https://${website}`} target="_blank" rel="noreferrer">{website}</a> : null}<span>Joined {new Date(profile.created_at).toLocaleDateString([], { month: "long", year: "numeric" })}</span></div>
      <div className="businessCounts"><b>{profile.follower_count.toLocaleString()}</b> Followers</div>
      {error ? <p className="businessError" role="alert">{error}</p> : null}
    </section>
    <h2 className="postsHeading">Posts</h2>
    <section className="businessPosts" aria-label={`${profile.name}'s posts`}>
      {posts.length ? posts.map((post) => <article key={post.id}><span className="postAvatar">{initials(profile.name)}</span><div className="postBody"><header><strong>{profile.name}</strong>{profile.is_premium ? <span className="premiumMark" aria-label="Premium business">✓</span> : null}<span>·</span><time>{timeAgo(post.created_at)}</time></header>{post.body.trim() ? <p>{post.body}</p> : null}{post.media_url ? post.media_type === "video" ? <video src={post.media_url} controls playsInline preload="metadata" aria-label="Business post video" /> : <img className="postMedia" src={post.media_url} alt="Business post attachment" /> : null}<footer><span>◉ {post.view_count.toLocaleString()}</span><span>♡ {post.like_count.toLocaleString()}</span><span>↻ {post.repost_count.toLocaleString()}</span><span>▢ {post.comment_count.toLocaleString()}</span></footer></div></article>) : <div className="publicBusinessEmpty"><strong>No posts yet</strong><p>Posts shared by this business will appear here.</p></div>}
    </section>
    <style jsx>{styles}</style>
  </main>;
}

const styles = `
  .publicBusinessProfile{min-height:100vh;max-width:760px;margin:0 auto;background:var(--bg);color:var(--text);border-inline:1px solid var(--border)}
  header{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:14px;min-height:62px;padding:10px 18px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--bg) 94%,transparent);backdrop-filter:blur(12px)}
  header>a{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;color:var(--text);font-size:23px;text-decoration:none}header>a:hover{background:var(--surface)}header>div{display:grid;gap:3px}header>div>span,.businessHandle,.businessMeta,.businessCounts{color:var(--muted);font-size:13px}
  .businessIdentity{padding:22px 24px;border-bottom:1px solid var(--border)}.businessIdentityTop{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;min-height:78px}.businessAvatar,.postAvatar{display:grid;place-items:center;border-radius:50%;background:#e2f1e6;color:#27784a;font-weight:850}.businessAvatar{width:76px;height:76px;font-size:22px}.businessActions{display:flex;gap:8px}.businessActions button,.businessActions a{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 17px;border:1px solid #328456;border-radius:999px;background:#328456;color:#fff;font:inherit;font-size:13px;font-weight:750;text-decoration:none;cursor:pointer}.businessActions .following{background:var(--bg);color:#328456}.businessActions button:disabled{opacity:.65;cursor:wait}.businessIdentity h1{display:flex;align-items:center;gap:8px;margin:8px 0 3px;font-size:24px;line-height:1.25}.premiumMark{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;background:#328456;color:#fff;font-size:13px}.businessBio{margin:12px 0 0;font-size:14px;line-height:1.55;white-space:pre-wrap}.businessMeta{display:flex;flex-wrap:wrap;gap:8px 14px;margin-top:13px}.businessMeta a{color:#328456;text-decoration:none}.businessCounts{margin-top:14px}.businessCounts b{color:var(--text)}.businessError{margin:12px 0 0;color:#b42318;font-size:13px}.postsHeading{position:sticky;top:62px;z-index:2;margin:0;padding:14px 24px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--bg) 94%,transparent);font-size:14px}.businessPosts article{display:flex;gap:12px;padding:17px 18px;border-bottom:1px solid var(--border)}.postAvatar{flex:0 0 44px;width:44px;height:44px;font-size:13px}.postBody{min-width:0;flex:1}.postBody header{position:static;display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;min-height:unset;padding:0;border:0;background:none;backdrop-filter:none;font-size:13px;color:var(--muted)}.postBody header strong{color:var(--text)}.postBody p{margin:8px 0 0;font-size:15px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}.postMedia,.postBody video{display:block;width:100%;max-height:520px;margin-top:12px;border-radius:13px;object-fit:contain;background:#111}.postBody footer{display:flex;justify-content:space-between;gap:10px;margin-top:14px;color:var(--muted);font-size:12px}.publicBusinessEmpty{display:grid;justify-items:center;gap:8px;padding:52px 20px;text-align:center}.publicBusinessEmpty h1,.publicBusinessEmpty p{margin:0}.publicBusinessEmpty p{color:var(--muted);font-size:14px}.publicBusinessEmpty>a{color:#328456}
  @media(max-width:700px){.publicBusinessProfile{border:0;padding-bottom:env(safe-area-inset-bottom)}.businessIdentity{padding:17px 16px}.businessIdentityTop{min-height:70px}.businessAvatar{width:68px;height:68px;font-size:20px}.businessIdentity h1{font-size:22px}.businessMeta{font-size:12px}.postsHeading{padding:13px 16px}.businessPosts article{gap:10px;padding:15px 13px}.postAvatar{flex-basis:39px;width:39px;height:39px}.postBody footer{justify-content:flex-start;flex-wrap:wrap}}
`;
