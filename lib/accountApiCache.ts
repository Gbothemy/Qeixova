"use client";

type AccountType = "contributor" | "business";
type CachedResponse = { expiresAt: number; status: number; body: string };

const CACHE_PREFIX = "qeixova:account-api:v1:";
const TTL_MS = 2 * 60 * 1000;
const MAX_BODY_CHARS = 420_000;
const memoryCache = new Map<string, CachedResponse>();
let originalFetch: typeof window.fetch | null = null;

const ACCOUNT_REQUESTS: Record<AccountType, string[]> = {
  contributor: [
    "/api/auth/me",
    "/api/contributor/creator?tab=for-you",
    "/api/wallet",
    "/api/tasks",
    "/api/onboarding",
    "/api/contributor/unread",
    "/api/contributor/notifications?limit=6",
    "/api/contributor/notifications?filter=all&category=all&limit=100",
    "/api/contributor/messages",
    "/api/creator-chat",
    "/api/profile",
    "/api/leaderboard",
    "/api/bank-accounts",
    "/api/premium",
  ],
  business: [
    "/api/business/me",
    "/api/business/dashboard",
    "/api/business/creator?tab=for-you",
    "/api/business/tasks?search=&status=all&page=1&pageSize=10",
    "/api/business/campaign-tools",
    "/api/business/wallet",
    "/api/business/notifications",
    "/api/creator-chat",
    "/api/business/premium",
    "/api/business/analytics",
  ],
};

const CACHEABLE_API_PATHS = new Set(
  Object.values(ACCOUNT_REQUESTS).flat().map((path) => new URL(path, "http://qeixova.local").pathname),
);

const REQUIRED_BEFORE_ENTRY: Record<AccountType, string[]> = {
  contributor: ["/api/auth/me", "/api/contributor/creator?tab=for-you", "/api/wallet", "/api/tasks"],
  business: ["/api/business/me", "/api/business/dashboard", "/api/business/creator?tab=for-you"],
};

function requestKey(input: RequestInfo | URL, init?: RequestInit) {
  try {
    const request = input instanceof Request ? input : null;
    const method = (init?.method || request?.method || "GET").toUpperCase();
    const rawUrl = request?.url || String(input);
    const url = new URL(rawUrl, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return null;
    return { method, key: `${url.pathname}${url.search}` };
  } catch {
    return null;
  }
}

function readCached(key: string): CachedResponse | null {
  const memory = memoryCache.get(key);
  if (memory && memory.expiresAt > Date.now()) return memory;
  if (memory) memoryCache.delete(key);
  try {
    const raw = window.sessionStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const value = JSON.parse(raw) as CachedResponse;
    if (value.expiresAt <= Date.now() || typeof value.body !== "string") {
      window.sessionStorage.removeItem(`${CACHE_PREFIX}${key}`);
      return null;
    }
    memoryCache.set(key, value);
    return value;
  } catch {
    return null;
  }
}

function writeCached(key: string, value: CachedResponse) {
  // Keep larger feed responses in memory for fast navigation during this session.
  // Only persist smaller payloads because media may be embedded as base64 and
  // would quickly exhaust sessionStorage quota.
  memoryCache.set(key, value);
  if (value.body.length > MAX_BODY_CHARS) return;
  try {
    window.sessionStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Keep the in-memory copy if browser storage is unavailable or full.
  }
}

export function clearAccountApiCache() {
  memoryCache.clear();
  if (typeof window === "undefined") return;
  try {
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index);
      if (key?.startsWith(CACHE_PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {}
}

export function installAccountApiCache() {
  if (typeof window === "undefined" || originalFetch) return;
  originalFetch = window.fetch.bind(window);
  const networkFetch = originalFetch;
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = requestKey(input, init);
    if (request && request.method !== "GET") {
      const isCreatorView = request.method === "POST"
        && (request.key === "/api/contributor/creator" || request.key === "/api/business/creator")
        && typeof init?.body === "string"
        && (() => { try { return JSON.parse(init.body as string)?.action === "view"; } catch { return false; } })();
      if (!isCreatorView) clearAccountApiCache();
    }
    if (request?.method === "GET") {
      const cached = readCached(request.key);
      if (cached) return new Response(cached.body, { status: cached.status, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    const response = await networkFetch(input, init);
    if (request?.method === "GET" && response.ok && response.headers.get("content-type")?.includes("application/json")) {
      const pathname = request.key.split("?", 1)[0];
      if (CACHEABLE_API_PATHS.has(pathname)) {
        void response.clone().text().then((body) => {
          writeCached(request.key, { expiresAt: Date.now() + TTL_MS, status: response.status, body });
        }).catch(() => {});
      }
    }
    return response;
  };
}

export async function warmAccountData(accountType: AccountType) {
  if (typeof window === "undefined") return;
  installAccountApiCache();
  const fetchFromNetwork = originalFetch || window.fetch.bind(window);
  const warm = async (path: string) => {
    try {
      const response = await fetchFromNetwork(path, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(10000) });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
      const body = await response.text();
      writeCached(path, { expiresAt: Date.now() + TTL_MS, status: response.status, body });
    } catch {}
  };
  const required = REQUIRED_BEFORE_ENTRY[accountType];
  const remaining = ACCOUNT_REQUESTS[accountType].filter((path) => !required.includes(path));
  const requiredWarmup = Promise.allSettled(required.map(warm));
  const deadline = new Promise<void>((resolve) => window.setTimeout(resolve, 9000));
  await Promise.race([requiredWarmup.then(() => undefined), deadline]);
  // Warm menu data after the first screen's essentials so slower secondary endpoints
  // don't hold the user on the login form.
  void Promise.allSettled(remaining.map(warm));
}

installAccountApiCache();
