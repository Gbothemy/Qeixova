type ApiCacheEntry = {
  status: number;
  statusText: string;
  contentType: string;
  body: ArrayBuffer;
};

const MAX_CACHED_API_RESPONSES = 120;
const excludedPaths = [
  /^\/api\/contributor\/messages(?:\/|$)/,
  /^\/api\/contributor\/notifications(?:\/|$)/,
  /^\/api\/contributor\/unread(?:\/|$)/,
  /^\/api\/business\/notifications(?:\/|$)/,
  /^\/api\/public(?:\/|$)/,
  /^\/api\/locations\/search(?:\/|$)/,
];

const responseCache = new Map<string, Promise<ApiCacheEntry | null>>();
let installed = false;

function restoreResponse(entry: ApiCacheEntry): Response {
  return new Response(entry.status === 204 ? null : entry.body.slice(0), {
    status: entry.status,
    statusText: entry.statusText,
    headers: entry.contentType ? { "content-type": entry.contentType } : undefined,
  });
}

export function clearClientApiCache() {
  responseCache.clear();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("qeixova:api-cache-invalidated"));
}

export function installClientApiCache() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const requestMethod = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let url: URL;
    try { url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url, window.location.href); }
    catch { return originalFetch(input, init); }

    const isApiRequest = url.origin === window.location.origin && url.pathname.startsWith("/api/");
    const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const isCacheableGet = isApiRequest && requestMethod === "GET" && !requestSignal && !excludedPaths.some((path) => path.test(url.pathname));

    if (!isCacheableGet) {
      const response = await originalFetch(input, init);
      if (isApiRequest && requestMethod !== "GET" && requestMethod !== "HEAD" && response.ok) clearClientApiCache();
      return response;
    }

    const key = url.toString();
    const cached = responseCache.get(key);
    if (cached) {
      try {
        const entry = await cached;
        if (entry) return restoreResponse(entry);
        responseCache.delete(key);
      }
      catch { responseCache.delete(key); }
    }

    const request = originalFetch(input, init);
    const cachedEntry = request.then(async (response): Promise<ApiCacheEntry | null> => {
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.includes("application/json")) {
        responseCache.delete(key);
        return null;
      }
      return {
        status: response.status,
        statusText: response.statusText,
        contentType,
        body: await response.clone().arrayBuffer(),
      };
    }).catch((error) => {
      responseCache.delete(key);
      throw error;
    });

    responseCache.set(key, cachedEntry);
    if (responseCache.size > MAX_CACHED_API_RESPONSES) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey) responseCache.delete(oldestKey);
    }

    const response = await request;
    return response;
  };
}

installClientApiCache();
