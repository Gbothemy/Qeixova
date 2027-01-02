type AuthMeUser = {
  id: number;
  email: string;
  full_name: string;
  avatar_url?: string | null;
  is_premium?: boolean;
  balance: number;
  streak?: number;
  level?: number;
  levelName?: string;
  badgeColor?: string;
  badgeEmoji?: string;
  xp?: number;
  trust_score?: number;
  total_earned_qlt?: number;
  bonus_earned_qlt?: number;
  progressPct?: number;
  qltToNextLevel?: number;
  canWithdraw?: boolean;
  creator_follower_count?: number;
  creator_following_count?: number;
  nextLevel?: { number: number; name: string; minQlt: number; emoji: string } | null;
};

type AuthMeResult = {
  status: number;
  data: { user?: AuthMeUser } | null;
};

let cachedResult: { value: AuthMeResult; expiresAt: number } | null = null;
let pendingRequest: Promise<AuthMeResult> | null = null;
let cacheGeneration = 0;
const AUTH_ME_STORAGE_KEY = "qeixova-auth-summary-v1";

if (typeof window !== "undefined") {
  window.addEventListener("qeixova:api-cache-invalidated", () => {
    cachedResult = null;
    try { window.sessionStorage.removeItem(AUTH_ME_STORAGE_KEY); } catch { /* Storage can be unavailable. */ }
  });
}

export function getCachedAuthMe(): AuthMeResult | null {
  try {
    const stored = window.sessionStorage.getItem(AUTH_ME_STORAGE_KEY);
    if (!stored) return null;
    const value = JSON.parse(stored) as AuthMeResult;
    return value?.status === 200 && value.data?.user ? value : null;
  } catch {
    return null;
  }
}

export function getAuthMe(): Promise<AuthMeResult> {
  if (cachedResult && cachedResult.expiresAt > Date.now()) {
    return Promise.resolve(cachedResult.value);
  }
  if (pendingRequest) return pendingRequest;

  const generation = cacheGeneration;
  const request = fetch("/api/auth/me", { cache: "no-store" })
    .then(async (response) => ({
      status: response.status,
      data: response.ok ? await response.json() as { user?: AuthMeUser } : null,
    }))
    .then((value) => {
      if (generation === cacheGeneration) {
        cachedResult = { value, expiresAt: Date.now() + 3000 };
        try {
          if (value.status === 200 && value.data?.user) window.sessionStorage.setItem(AUTH_ME_STORAGE_KEY, JSON.stringify(value));
          else if (value.status === 401 || value.status === 404) window.sessionStorage.removeItem(AUTH_ME_STORAGE_KEY);
        } catch { /* Storage can be unavailable in private or restricted browser contexts. */ }
      }
      return value;
    })
    .finally(() => { if (pendingRequest === request) pendingRequest = null; });

  pendingRequest = request;
  return request;
}

export function clearAuthMeCache() {
  cacheGeneration += 1;
  cachedResult = null;
  pendingRequest = null;
  try { window.sessionStorage.removeItem(AUTH_ME_STORAGE_KEY); } catch { /* Storage can be unavailable. */ }
}
