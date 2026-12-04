// Is an app under review up? The browser can't always tell (an http app from the https hub is
// mixed content), so the hub asks. Only tailnet addresses: the hub is not a general fetcher.
const TAILNET_V4 = /^100\.(\d+)\.\d+\.\d+$/;

export function isTailnetUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".ts.net")) return true;
  const v4 = TAILNET_V4.exec(host);
  return v4 !== null && Number(v4[1]) >= 64 && Number(v4[1]) <= 127;
}

// A gateway error is Tailscale serve (or another proxy) answering for an app that isn't running.
const GATEWAY_DOWN = new Set([502, 503, 504]);

/**
 * { online, status? } within `timeoutMs`. Any answer from the app itself, even an error page,
 * counts as up; a proxy's gateway error (502/503/504) means the app behind it is down.
 */
export async function pingApp(url, { timeoutMs = 4000, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel().catch(() => {});
    return { online: !GATEWAY_DOWN.has(res.status), status: res.status };
  } catch {
    return { online: false };
  }
}
