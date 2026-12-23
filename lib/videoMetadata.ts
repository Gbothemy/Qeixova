import { lookup } from "node:dns/promises";
import https, { type RequestOptions } from "node:https";
import { isIP } from "node:net";

export type VideoProvider = "google_drive" | "dropbox" | "cloudinary" | "amazon_s3" | "direct_http";
export type VideoMetadataStatus = "success" | "size_unavailable" | "inaccessible" | "unsupported" | "invalid_content";

export type VideoMetadata = {
  contentType: "video" | null;
  fileSizeBytes: number | null;
  fileSizeMb: number | null;
  fileSizeDetected: boolean;
  fileExtension: string | null;
  mimeType: string | null;
  sourceProvider: VideoProvider;
  detectionMethod: "metadata" | "range" | null;
  accessibilityStatus: "accessible" | "inaccessible" | "unknown";
  status: VideoMetadataStatus;
};

type ResponseHeaders = {
  statusCode: number;
  headers: import("node:http").IncomingHttpHeaders;
};

const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "webm", "ogv", "mkv", "avi", "mpeg", "mpg", "3gp"]);
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 4500;

function providerFor(hostname: string): VideoProvider {
  const host = hostname.toLowerCase();
  if (host === "drive.google.com" || host === "docs.google.com") return "google_drive";
  if (host === "dropbox.com" || host.endsWith(".dropbox.com") || host.endsWith(".dropboxusercontent.com")) return "dropbox";
  if (host === "res.cloudinary.com" || host.endsWith(".cloudinary.com")) return "cloudinary";
  if (host.endsWith(".amazonaws.com") || host.endsWith(".amazonaws.com.cn") || host.endsWith(".cloudfront.net")) return "amazon_s3";
  return "direct_http";
}

function normalizeProviderUrl(input: URL, provider: VideoProvider): URL {
  const url = new URL(input.toString());
  if (provider === "dropbox" && url.hostname.toLowerCase().endsWith("dropbox.com")) {
    url.searchParams.set("dl", "1");
  }
  if (provider === "google_drive") {
    const id = url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] || url.searchParams.get("id");
    if (id && /^[a-zA-Z0-9_-]{8,200}$/.test(id)) {
      const downloadUrl = new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`);
      const resourceKey = url.searchParams.get("resourcekey") || url.searchParams.get("resourceKey");
      if (resourceKey && resourceKey.length <= 256) downloadUrl.searchParams.set("resourcekey", resourceKey);
      return downloadUrl;
    }
  }
  return url;
}

function googleDriveFileId(url: URL): string | null {
  const id = url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] || url.searchParams.get("id");
  return id && /^[a-zA-Z0-9_-]{8,200}$/.test(id) ? id : null;
}

async function inspectGoogleDriveApi(url: URL, fileId: string): Promise<VideoMetadata | null> {
  const apiKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
  if (!apiKey) return null;

  const endpoint = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  endpoint.searchParams.set("fields", "id,name,mimeType,size,resourceKey");
  endpoint.searchParams.set("supportsAllDrives", "true");
  const resourceKey = url.searchParams.get("resourcekey") || url.searchParams.get("resourceKey");
  const headers: Record<string, string> = { Accept: "application/json", "x-goog-api-key": apiKey };
  if (resourceKey && resourceKey.length <= 256) headers["X-Goog-Drive-Resource-Keys"] = `${fileId}/${resourceKey}`;

  try {
    const response = await fetch(endpoint, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const file = await response.json() as { name?: unknown; mimeType?: unknown; size?: unknown };
    const mimeType = typeof file.mimeType === "string" ? file.mimeType.toLowerCase() : null;
    const name = typeof file.name === "string" ? file.name : "";
    const extension = name.match(/\.([a-z0-9]{2,8})$/i)?.[1]?.toLowerCase() ?? null;
    const isVideo = Boolean(mimeType?.startsWith("video/") || (extension && VIDEO_EXTENSIONS.has(extension)));
    if (!isVideo) {
      return { contentType: null, fileSizeBytes: null, fileSizeMb: null, fileSizeDetected: false, fileExtension: extension, mimeType, sourceProvider: "google_drive", detectionMethod: "metadata", accessibilityStatus: "accessible", status: "invalid_content" };
    }

    const parsedSize = typeof file.size === "string" || typeof file.size === "number" ? Number(file.size) : NaN;
    if (!Number.isSafeInteger(parsedSize) || parsedSize <= 0) return null;
    return {
      contentType: "video",
      fileSizeBytes: parsedSize,
      fileSizeMb: Math.round((parsedSize / 1_000_000) * 100) / 100,
      fileSizeDetected: true,
      fileExtension: extension,
      mimeType,
      sourceProvider: "google_drive",
      detectionMethod: "metadata",
      accessibilityStatus: "accessible",
      status: "success",
    };
  } catch {
    return null;
  }
}

function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const octets = address.split(".").map(Number);
  const [a, b, c] = octets;
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function validateUrl(value: string): URL {
  if (value.length > 2048) throw new Error("unsupported");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("unsupported"); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) throw new Error("unsupported");
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) throw new Error("unsupported");
  if (isIP(hostname) !== 0) throw new Error("unsupported");
  url.hash = "";
  return url;
}

async function requestHeaders(url: URL, method: "HEAD" | "GET"): Promise<ResponseHeaders> {
  const address = await lookup(url.hostname, { family: 4, verbatim: true }).then((result) => result.address).catch(() => "");
  if (!isPublicIpv4(address)) throw new Error("unsafe_host");
  return new Promise((resolve, reject) => {
    const requestOptions: RequestOptions = {
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname || "/"}${url.search}`,
      method,
      servername: url.hostname,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      headers: method === "GET" ? { Range: "bytes=0-0", "User-Agent": "QeixovaVideoMetadata/1.0" } : { "User-Agent": "QeixovaVideoMetadata/1.0" },
      timeout: REQUEST_TIMEOUT_MS,
    };
    const request = https.request(requestOptions, (response) => {
      const result = { statusCode: response.statusCode ?? 0, headers: response.headers };
      response.destroy();
      resolve(result);
    });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
    request.end();
  });
}

async function requestFollowingRedirects(start: URL, method: "HEAD" | "GET"): Promise<ResponseHeaders> {
  let current = start;
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const validated = validateUrl(current.toString());
    const response = await requestHeaders(validated, method);
    if (response.statusCode >= 300 && response.statusCode < 400) {
      const location = response.headers.location;
      if (!location || redirectCount === MAX_REDIRECTS) throw new Error("inaccessible");
      current = new URL(location, validated);
      continue;
    }
    return response;
  }
  throw new Error("inaccessible");
}

function getExtension(url: URL, disposition?: string): string | null {
  const name = disposition?.match(/filename\*?=(?:UTF-8''|\")?([^;\"]+)/i)?.[1] || url.pathname.split("/").pop() || "";
  const extension = name.match(/\.([a-z0-9]{2,8})$/i)?.[1]?.toLowerCase() ?? null;
  return extension && VIDEO_EXTENSIONS.has(extension) ? extension : null;
}

function parseContentLength(headers: import("node:http").IncomingHttpHeaders): number | null {
  const raw = headers["content-length"];
  const value = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export async function inspectVideoUrl(input: string): Promise<VideoMetadata> {
  let url: URL;
  try { url = validateUrl(input.trim()); } catch {
    return { contentType: null, fileSizeBytes: null, fileSizeMb: null, fileSizeDetected: false, fileExtension: null, mimeType: null, sourceProvider: "direct_http", detectionMethod: null, accessibilityStatus: "unknown", status: "unsupported" };
  }
  const provider = providerFor(url.hostname);
  if (provider === "google_drive") {
    const fileId = googleDriveFileId(url);
    if (fileId) {
      const driveMetadata = await inspectGoogleDriveApi(url, fileId);
      if (driveMetadata) return driveMetadata;
    }
  }
  url = normalizeProviderUrl(url, provider);
  try {
    let response = await requestFollowingRedirects(url, "HEAD");
    let method: VideoMetadata["detectionMethod"] = "metadata";
    // Some file hosts reject HEAD requests while allowing a byte-range GET.
    // Retry those responses before classifying the link as inaccessible.
    if ([0, 403, 405, 501].includes(response.statusCode)) {
      response = await requestFollowingRedirects(url, "GET");
      method = "range";
    }
    // Google Drive may answer HEAD with an HTML interstitial even for a
    // publicly shared file. A range GET can reach the underlying file and
    // expose its Content-Range metadata without downloading the full video.
    if (
      provider === "google_drive" &&
      method === "metadata" &&
      ["text/html", "application/xhtml+xml"].includes(String(response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase())
    ) {
      response = await requestFollowingRedirects(url, "GET");
      method = "range";
    }
    if (response.statusCode === 401 || response.statusCode === 403 || response.statusCode === 404 || response.statusCode === 410) {
      return { contentType: null, fileSizeBytes: null, fileSizeMb: null, fileSizeDetected: false, fileExtension: null, mimeType: null, sourceProvider: provider, detectionMethod: null, accessibilityStatus: "inaccessible", status: "inaccessible" };
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      return { contentType: null, fileSizeBytes: null, fileSizeMb: null, fileSizeDetected: false, fileExtension: null, mimeType: null, sourceProvider: provider, detectionMethod: null, accessibilityStatus: "unknown", status: "unsupported" };
    }

    const mimeType = String(response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase() || null;
    if (mimeType === "text/html" || mimeType === "application/xhtml+xml") {
      const drivePageWithoutMetadata = provider === "google_drive";
      return { contentType: null, fileSizeBytes: null, fileSizeMb: null, fileSizeDetected: false, fileExtension: null, mimeType, sourceProvider: provider, detectionMethod: null, accessibilityStatus: drivePageWithoutMetadata ? "unknown" : "inaccessible", status: drivePageWithoutMetadata ? "size_unavailable" : "inaccessible" };
    }
    const extension = getExtension(url, String(response.headers["content-disposition"] ?? ""));
    const isVideo = Boolean(mimeType?.startsWith("video/") || (extension && (!mimeType || mimeType === "application/octet-stream")));
    if (!isVideo) {
      return { contentType: null, fileSizeBytes: null, fileSizeMb: null, fileSizeDetected: false, fileExtension: extension, mimeType, sourceProvider: provider, detectionMethod: null, accessibilityStatus: "accessible", status: "invalid_content" };
    }

    let fileSizeBytes = parseContentLength(response.headers);
    if (!fileSizeBytes && method === "metadata") {
      const ranged = await requestFollowingRedirects(url, "GET");
      if (ranged.statusCode === 206) {
        const range = String(ranged.headers["content-range"] ?? "").match(/^bytes\s+\d+-\d+\/(\d+)$/i);
        fileSizeBytes = range ? Number(range[1]) : null;
        if (fileSizeBytes && !Number.isSafeInteger(fileSizeBytes)) fileSizeBytes = null;
        if (fileSizeBytes) method = "range";
      }
    }
    return {
      contentType: "video",
      fileSizeBytes,
      fileSizeMb: fileSizeBytes ? Math.round((fileSizeBytes / 1_000_000) * 100) / 100 : null,
      fileSizeDetected: fileSizeBytes !== null,
      fileExtension: extension,
      mimeType,
      sourceProvider: provider,
      detectionMethod: fileSizeBytes ? method : null,
      accessibilityStatus: "accessible",
      status: fileSizeBytes ? "success" : "size_unavailable",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      contentType: null,
      fileSizeBytes: null,
      fileSizeMb: null,
      fileSizeDetected: false,
      fileExtension: getExtension(url),
      mimeType: null,
      sourceProvider: provider,
      detectionMethod: null,
      accessibilityStatus: "inaccessible",
      status: message === "unsafe_host" ? "unsupported" : "inaccessible",
    };
  }
}
