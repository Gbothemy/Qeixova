"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PROFILE_AVATAR_UPDATED } from "@/lib/profileAvatar";
import { clearAuthMeCache, getAuthMe, getCachedAuthMe } from "@/lib/clientAuth";

export interface AuthUser {
  id: number;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  isPremium: boolean;
  balance: number;
  streak: number;
  level: number;
  levelName: string;
  badgeColor: string;
  badgeEmoji: string;
  xp: number;
  trustScore: number;
  total_earned_qlt: number;
  bonus_earned_qlt: number;
  progressPct: number;
  qltToNextLevel: number;
  canWithdraw: boolean;
  creatorFollowerCount: number;
  creatorFollowingCount: number;
  nextLevel: { number: number; name: string; minQlt: number; emoji: string } | null;
}

type AuthUserData = NonNullable<NonNullable<ReturnType<typeof getCachedAuthMe>>["data"]>["user"];

function mapAuthUser(data: AuthUserData): AuthUser | null {
  if (!data) return null;
  return {
    id: data.id, email: data.email, fullName: data.full_name, avatarUrl: data.avatar_url ?? null,
    isPremium: Boolean(data.is_premium), balance: data.balance, streak: data.streak ?? 0,
    level: data.level ?? 1, levelName: data.levelName ?? "Starter", badgeColor: data.badgeColor ?? "#888888",
    badgeEmoji: data.badgeEmoji ?? "🟢", xp: data.xp ?? 0, trustScore: data.trust_score ?? 100,
    total_earned_qlt: data.total_earned_qlt ?? 0, bonus_earned_qlt: data.bonus_earned_qlt ?? 0,
    progressPct: data.progressPct ?? 0, qltToNextLevel: data.qltToNextLevel ?? 0,
    canWithdraw: data.canWithdraw ?? false,
    creatorFollowerCount: Number(data.creator_follower_count ?? 0), creatorFollowingCount: Number(data.creator_following_count ?? 0),
    nextLevel: data.nextLevel ?? null,
  };
}

export function useAuth(redirectIfUnauth = true, enabled = true) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const cachedUser = mapAuthUser(getCachedAuthMe()?.data?.user);
    if (cachedUser) {
      setUser(cachedUser);
      setLoading(false);
    }
    getAuthMe()
      .then(({ status, data }) => {
        // Session expired or unauthorized — redirect to login
        if (status === 401) {
          if (redirectIfUnauth) router.push("/login");
          return null;
        }
        return data;
      })
      .then((data) => {
        if (data?.user) {
          setUser(mapAuthUser(data.user));
        } else {
          setUser(null);
          clearAuthMeCache();
          if (redirectIfUnauth) router.push("/login");
        }
      })
      .catch(() => { if (redirectIfUnauth) router.push("/login"); })
      .finally(() => setLoading(false));
  }, [router, redirectIfUnauth, enabled]);

  useEffect(() => {
    const updateAvatar = (event: Event) => {
      const avatarUrl = (event as CustomEvent<{ avatarUrl: string | null }>).detail?.avatarUrl ?? null;
      setUser((current) => current ? { ...current, avatarUrl } : current);
    };
    window.addEventListener(PROFILE_AVATAR_UPDATED, updateAvatar);
    return () => window.removeEventListener(PROFILE_AVATAR_UPDATED, updateAvatar);
  }, []);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    clearAuthMeCache();
    router.push("/login");
  };

  return { user, loading, logout };
}
