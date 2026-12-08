"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PROFILE_AVATAR_UPDATED } from "@/lib/profileAvatar";
import { clearAuthMeCache, getAuthMe } from "@/lib/clientAuth";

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
  referralCode: string;
  nextLevel: { number: number; name: string; minQlt: number; emoji: string } | null;
}

export function useAuth(redirectIfUnauth = true) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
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
          setUser({
            id: data.user.id,
            email: data.user.email,
            fullName: data.user.full_name,
            avatarUrl: data.user.avatar_url ?? null,
            isPremium: Boolean(data.user.is_premium),
            balance: data.user.balance,
            streak: data.user.streak ?? 0,
            level: data.user.level ?? 1,
            levelName: data.user.levelName ?? "Starter",
            badgeColor: data.user.badgeColor ?? "#888888",
            badgeEmoji: data.user.badgeEmoji ?? "🟢",
            xp: data.user.xp ?? 0,
            trustScore: data.user.trust_score ?? 100,
            total_earned_qlt: data.user.total_earned_qlt ?? 0,
            bonus_earned_qlt: data.user.bonus_earned_qlt ?? 0,
            progressPct: data.user.progressPct ?? 0,
            qltToNextLevel: data.user.qltToNextLevel ?? 0,
            canWithdraw: data.user.canWithdraw ?? false,
            referralCode: data.user.referral_code,
            nextLevel: data.user.nextLevel ?? null,
          });
        } else if (redirectIfUnauth) {
          router.push("/login");
        }
      })
      .catch(() => { if (redirectIfUnauth) router.push("/login"); })
      .finally(() => setLoading(false));
  }, [router, redirectIfUnauth]);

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
