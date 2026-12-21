import dns from "node:dns/promises";
import net from "node:net";

export const DEFAULT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
};

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (net.isIPv4(clean)) {
    return isPrivateIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true;
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true;
    }
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice(7);
      if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
    }
    return false;
  }
  return true;
}

export async function validateExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("URL không hợp lệ.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Chỉ chấp nhận đường dẫn http:// hoặc https://.");
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    throw new Error("Địa chỉ mạng nội bộ không được phép truy cập.");
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error("Địa chỉ IP nội bộ không được phép truy cập.");
    }
    return parsed;
  }

  let addresses: { address: string; family: number }[];
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Không thể phân giải tên miền: ${host}`);
  }

  if (!addresses.length) {
    throw new Error(`Không tìm thấy địa chỉ cho tên miền: ${host}`);
  }

  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new Error("Tên miền trỏ vào địa chỉ mạng nội bộ bị chặn.");
    }
  }

  return parsed;
}

export class CookieJar {
  private cookies = new Map<string, string>();

  captureFromResponse(resp: Response): void {
    const headersObj = resp.headers as unknown as {
      getSetCookie?: () => string[];
    };
    const setCookies: string[] =
      typeof headersObj.getSetCookie === "function"
        ? headersObj.getSetCookie()
        : resp.headers.get("set-cookie")
          ? [resp.headers.get("set-cookie") as string]
          : [];

    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0]?.trim();
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (name) {
        this.cookies.set(name, val);
      }
    }
  }

  toHeader(): string {
    if (this.cookies.size === 0) return "";
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

export interface SafeFetchOptions {
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
  cookieJar?: CookieJar;
  signal?: AbortSignal;
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<{ response: Response; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 8;
  const timeoutMs = options.timeoutMs ?? 20000;
  const cookieJar = options.cookieJar ?? new CookieJar();
  let currentUrl = rawUrl.trim();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        clearTimeout(timer);
        throw new Error("Tác vụ đã bị dừng.");
      }
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const reqHeaders: Record<string, string> = {
      ...DEFAULT_HEADERS,
      ...(options.headers || {}),
    };
    const cookieHeader = cookieJar.toHeader();
    if (cookieHeader) {
      reqHeaders.Cookie = cookieHeader;
    }

    try {
      const resp = await fetch(validated.toString(), {
        method: options.method ?? "GET",
        headers: reqHeaders,
        redirect: "manual",
        signal: controller.signal,
      });
      cookieJar.captureFromResponse(resp);

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get("location");
        if (location) {
          await resp.body?.cancel().catch(() => {});
          currentUrl = new URL(location, validated).toString();
          continue;
        }
      }

      return { response: resp, finalUrl: validated.toString() };
    } finally {
      clearTimeout(timer);
      if (options.signal) {
        options.signal.removeEventListener("abort", onExternalAbort);
      }
    }
  }

  throw new Error("Quá nhiều lần chuyển hướng (redirect loop).");
}

export async function fetchText(
  rawUrl: string,
  options: SafeFetchOptions & { maxBytes?: number; retries?: number } = {}
): Promise<{ text: string; status: number; finalUrl: string; contentType: string }> {
  const retries = options.retries ?? 2;
  const maxBytes = options.maxBytes ?? 12 * 1024 * 1024;
  let lastErr: unknown;

  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const { response, finalUrl } = await safeFetch(rawUrl, options);
      const contentType = response.headers.get("content-type") || "";
      if (!response.body) {
        return { text: "", status: response.status, finalUrl, contentType };
      }

      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes))));
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }

      const combined = Buffer.concat(chunks);
      return {
        text: combined.toString("utf-8"),
        status: response.status,
        finalUrl,
        contentType,
      };
    } catch (err) {
      lastErr = err;
      if (attempt < retries - 1) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function resolveRedirectLocation(rawUrl: string, timeoutMs = 10000): Promise<string> {
  const validated = await validateExternalUrl(rawUrl);
  for (const method of ["HEAD", "GET"] as const) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(validated.toString(), {
        method,
        headers: DEFAULT_HEADERS,
        redirect: "manual",
        signal: controller.signal,
      });
      const loc = resp.headers.get("location") || "";
      await resp.body?.cancel().catch(() => {});
      if (loc) {
        const resolved = new URL(loc, validated).toString();
        if (resolved !== validated.toString()) {
          return resolved;
        }
      }
      if (method === "HEAD" && (resp.status === 403 || resp.status === 405 || resp.status === 501)) {
        continue;
      }
      if (resp.status >= 400) break;
    } catch {
      if (method === "HEAD") continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
}
