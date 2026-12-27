import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getBusinessSession } from "@/lib/businessAuth";
import { ensureCreatorSchema } from "@/lib/contributorFeatures";
import { sql } from "@/lib/db";
import { ensureBusinessPremiumSchema } from "@/lib/premium";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const businessId = Number((await context.params).id);
  if (!Number.isSafeInteger(businessId) || businessId <= 0) {
    return NextResponse.json({ error: "Business not found." }, { status: 404 });
  }

  try {
    await Promise.all([ensureCreatorSchema(), ensureBusinessPremiumSchema()]);
    const [businessSession, session] = await Promise.all([getBusinessSession(), getSession()]);
    const contributorId = businessSession ? 0 : session?.userId ?? 0;
    const [businesses, posts] = await Promise.all([
      sql`SELECT b.id, b.name, b.industry, b.website, b.profile, b.created_at,
          EXISTS(SELECT 1 FROM contributor_premium_subscriptions p WHERE p.business_id=b.id AND p.status='active' AND p.starts_at<=NOW() AND (p.is_permanent OR p.ends_at>NOW())) AS is_premium,
          (SELECT COUNT(*)::int FROM creator_business_followers f WHERE f.business_id=b.id) AS follower_count,
          EXISTS(SELECT 1 FROM creator_business_followers f WHERE f.business_id=b.id AND f.follower_id=${contributorId}) AS followed,
          EXISTS(SELECT 1 FROM creator_business_follows f WHERE f.business_id=b.id AND f.creator_id=${contributorId}) AS follows_contributor
        FROM businesses b WHERE b.id=${businessId} AND COALESCE(b.status,'active')<>'suspended' LIMIT 1`,
      sql`SELECT p.id, p.body, p.media_url, p.media_type, p.created_at,
          (SELECT COUNT(*)::int FROM creator_post_likes x WHERE x.post_id=p.id) AS like_count,
          (SELECT COUNT(*)::int FROM creator_post_views x WHERE x.post_id=p.id) AS view_count,
          (SELECT COUNT(*)::int FROM creator_post_comments x WHERE x.post_id=p.id) AS comment_count,
          (SELECT COUNT(*)::int FROM creator_post_reposts x WHERE x.post_id=p.id) AS repost_count
        FROM creator_posts p WHERE p.business_id=${businessId} ORDER BY p.created_at DESC LIMIT 50`,
    ]);
    if (!businesses.length) return NextResponse.json({ error: "Business not found." }, { status: 404 });
    const profile = businesses[0];
    const mutualFollow = Boolean(profile.followed && profile.follows_contributor);
    return NextResponse.json({
      profile: { ...profile, id: Number(profile.id), is_premium: Boolean(profile.is_premium), followed: Boolean(profile.followed), mutual_follow: mutualFollow, can_follow: Boolean(session && !businessSession), viewer_type: businessSession ? "business" : session ? "contributor" : "anonymous", follower_count: Number(profile.follower_count),
        bio: profile.profile?.description || "", location: [profile.profile?.location?.city, profile.profile?.location?.state, profile.profile?.location?.country].filter(Boolean).join(", ") },
      posts: posts.map((post) => ({ ...post, id: Number(post.id), like_count: Number(post.like_count), view_count: Number(post.view_count), comment_count: Number(post.comment_count), repost_count: Number(post.repost_count) })),
    });
  } catch (error) {
    console.error("Public business Creator profile error:", error);
    return NextResponse.json({ error: "Could not load this business profile." }, { status: 503 });
  }
}
