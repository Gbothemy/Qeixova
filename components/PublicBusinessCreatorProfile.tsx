"use client";

import Link from "next/link";
import PostEngagementIcon from "@/components/PostEngagementIcon";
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
      {posts.length ? posts.map((post) => <article key={post.id}><span className="postAvatar">{initials(profile.name)}</span><div className="postBody"><header><strong>{profile.name}</strong>{profile.is_premium ? <span className="premiumMark" aria-label="Premium business">✓</span> : null}<span>·</span><time>{timeAgo(post.created_at)}</time></header>{post.body.trim() ? <p>{post.body}</p> : null}{post.media_url ? post.media_type === "video" ? <video src={post.media_url} controls playsInline preload="metadata" aria-label="Business post video" /> : <img className="postMedia" src={post.media_url} alt="Business post attachment" /> : null}<footer aria-label="Post engagement"><span className="engagementViews"><PostEngagementIcon name="views" />{post.view_count.toLocaleString()}</span><span className="engagementLikes"><PostEngagementIcon name="like" />{post.like_count.toLocaleString()}</span><span className="engagementReposts"><PostEngagementIcon name="repost" />{post.repost_count.toLocaleString()}</span><span className="engagementComments"><PostEngagementIcon name="reply" />{post.comment_count.toLocaleString()}</span><span className="engagementBookmark" aria-hidden="true"><PostEngagementIcon name="bookmark" /></span><span className="engagementShare" aria-hidden="true"><PostEngagementIcon name="share" /></span></footer></div></article>) : <div className="publicBusinessEmpty"><strong>No posts yet</strong><p>Posts shared by this business will appear here.</p></div>}
    </section>
    <style jsx>{styles}</style>
  </main>;
}

const styles = `
  .publicBusinessProfile{--business-accent:#28764f;--business-ink:#17251e;min-height:100vh;max-width:820px;margin:0 auto;background:var(--bg);color:var(--text);border-inline:1px solid var(--border)}
  .publicBusinessProfile>header{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:14px;min-height:68px;padding:10px 24px;border-bottom:1px solid color-mix(in srgb,var(--border) 82%,transparent);background:color-mix(in srgb,var(--bg) 96%,transparent);backdrop-filter:blur(14px)}
  .publicBusinessProfile>header>a{display:grid;place-items:center;width:40px;height:40px;border:1px solid var(--border);border-radius:12px;color:var(--text);font-size:22px;text-decoration:none;transition:background .18s,border-color .18s}.publicBusinessProfile>header>a:hover{background:var(--surface);border-color:color-mix(in srgb,var(--business-accent) 30%,var(--border))}.publicBusinessProfile>header>div{display:grid;gap:3px}.publicBusinessProfile>header>div>strong{font-size:15px;letter-spacing:-.01em}.publicBusinessProfile>header>div>span,.businessHandle,.businessMeta,.businessCounts{color:var(--muted);font-size:13px}
  .businessIdentity{position:relative;isolation:isolate;overflow:hidden;padding:0 30px 25px;border-bottom:1px solid var(--border)}.businessIdentity:before{position:absolute;z-index:-1;inset:0 0 auto;height:96px;background:linear-gradient(112deg,color-mix(in srgb,var(--business-accent) 14%,var(--bg)),color-mix(in srgb,var(--business-accent) 5%,var(--bg)) 65%,color-mix(in srgb,#c4a66a 12%,var(--bg)));content:""}.businessIdentityTop{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;min-height:132px;padding-bottom:15px}.businessAvatar,.postAvatar{display:grid;place-items:center;border-radius:50%;background:color-mix(in srgb,var(--business-accent) 12%,var(--bg));color:var(--business-accent);font-weight:800;letter-spacing:-.04em}.businessAvatar{width:82px;height:82px;border:5px solid var(--bg);box-shadow:0 3px 12px #16291c1a;font-size:23px}.businessActions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}.businessActions button,.businessActions a{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 19px;border:1px solid var(--business-accent);border-radius:10px;background:var(--business-accent);color:#fff;font:inherit;font-size:13px;font-weight:700;text-decoration:none;cursor:pointer;transition:background .18s,border-color .18s,transform .18s}.businessActions button:hover,.businessActions a:hover{background:color-mix(in srgb,var(--business-accent) 88%,#000);border-color:color-mix(in srgb,var(--business-accent) 88%,#000)}.businessActions button:active,.businessActions a:active{transform:translateY(1px)}.businessActions .following{background:var(--bg);color:var(--business-accent)}.businessActions .following:hover{background:color-mix(in srgb,var(--business-accent) 7%,var(--bg))}.businessActions button:disabled{opacity:.65;cursor:wait}.businessIdentity h1{display:flex;align-items:center;gap:9px;margin:0;font-size:27px;line-height:1.2;letter-spacing:-.035em}.businessHandle{display:inline-block;margin-top:7px;font-size:13px;letter-spacing:.015em}.premiumMark{display:inline-grid;place-items:center;flex:none;width:19px;height:19px;border-radius:50%;background:var(--business-accent);color:#fff;font-size:12px}.businessBio{max-width:680px;margin:15px 0 0;font-size:15px;line-height:1.65;white-space:pre-wrap}.businessMeta{display:flex;flex-wrap:wrap;gap:8px;margin-top:17px}.businessMeta span,.businessMeta a{display:inline-flex;align-items:center;min-height:30px;padding:0 11px;border:1px solid var(--border);border-radius:7px;background:color-mix(in srgb,var(--surface) 65%,var(--bg));font-size:12px}.businessMeta a{color:var(--business-accent);text-decoration:none}.businessMeta a:hover{text-decoration:underline;text-underline-offset:3px}.businessCounts{display:flex;align-items:baseline;gap:6px;width:max-content;margin:18px 0 0;padding:10px 13px;border:1px solid var(--border);border-radius:9px;background:var(--surface);font-size:12px}.businessCounts b{color:var(--text);font-size:17px;letter-spacing:-.02em}.businessError{margin:12px 0 0;color:#b42318;font-size:13px}.postsHeading{position:sticky;top:68px;z-index:2;margin:0;padding:17px 30px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--bg) 96%,transparent);backdrop-filter:blur(12px);font-size:12px;font-weight:750;letter-spacing:.09em;text-transform:uppercase}.businessPosts{display:grid;gap:12px;padding:18px 20px 30px}.businessPosts article{display:flex;gap:14px;padding:20px;border:1px solid var(--border);border-radius:13px;background:var(--surface);box-shadow:0 2px 8px #16291c08}.postAvatar{flex:0 0 44px;width:44px;height:44px;border:1px solid color-mix(in srgb,var(--business-accent) 12%,var(--border));font-size:13px}.postBody{min-width:0;flex:1}.postBody header{position:static;display:flex;flex-wrap:wrap;align-items:baseline;gap:7px;min-height:unset;padding:2px 0 0;border:0;background:none;backdrop-filter:none;font-size:13px;color:var(--muted)}.postBody header strong{color:var(--text);font-weight:700}.postBody p{margin:10px 0 0;font-size:15px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}.postMedia,.postBody video{display:block;width:100%;max-height:520px;margin-top:14px;border:1px solid var(--border);border-radius:10px;object-fit:contain;background:#111}.postBody footer{display:flex;align-items:center;gap:19px;margin-top:17px;color:var(--muted);font-size:12px}.postBody footer span{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:28px;color:#587365;line-height:1}.postBody footer svg{width:18px;height:18px;flex:none}.postBody footer .engagementLikes{color:#e83d55}.postBody footer .engagementReposts{color:#218653}.postBody footer .engagementBookmark,.postBody footer .engagementShare{color:#3478c8}.publicBusinessEmpty{display:grid;justify-items:center;gap:8px;padding:52px 20px;text-align:center}.publicBusinessEmpty h1,.publicBusinessEmpty p{margin:0}.publicBusinessEmpty p{color:var(--muted);font-size:14px}.publicBusinessEmpty>a{color:var(--business-accent)}
  @media(max-width:700px){.publicBusinessProfile{border:0;padding-bottom:env(safe-area-inset-bottom)}.publicBusinessProfile>header{min-height:62px;padding-inline:16px}.businessIdentity{padding:0 17px 21px}.businessIdentity:before{height:82px}.businessIdentityTop{min-height:112px;padding-bottom:12px}.businessAvatar{width:72px;height:72px;font-size:20px}.businessActions{gap:6px}.businessActions button,.businessActions a{min-height:39px;padding-inline:13px;font-size:12px}.businessIdentity h1{font-size:24px}.businessMeta{gap:7px}.businessMeta span,.businessMeta a{padding-inline:9px;font-size:11px}.postsHeading{top:62px;padding:15px 17px}.businessPosts{gap:10px;padding:12px 10px 22px}.businessPosts article{gap:10px;padding:15px 13px;border-radius:11px}.postAvatar{flex-basis:39px;width:39px;height:39px}.postBody p{font-size:14px}.postBody footer{gap:15px;margin-top:13px}}
  @media(max-width:380px){.businessIdentity{padding-inline:14px}.businessIdentityTop{gap:8px}.businessActions button,.businessActions a{padding-inline:10px}.businessMeta{gap:6px}.businessMeta span,.businessMeta a{font-size:10px}.businessPosts article{padding:13px 10px}}
`;
