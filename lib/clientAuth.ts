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
  referral_code: string;
  nextLevel?: { number: number; name: string; minQlt: number; emoji: string } | null;
};

type AuthMeResult = {
  status: number;
  data: { user?: AuthMeUser } | null;
};

let cachedResult: { value: AuthMeResult; expiresAt: number } | null = null;
let pendingRequest: Promise<AuthMeResult> | null = null;
let cacheGeneration = 0;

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
      if (generation === cacheGeneration) cachedResult = { value, expiresAt: Date.now() + 3000 };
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
}
