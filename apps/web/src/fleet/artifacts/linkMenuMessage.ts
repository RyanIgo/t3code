/**
 * An artifact page's ask for the link menu (fleet/hub/server.mjs ARTIFACT_BRIDGE posts it on
 * a right-click over a link, once the pop-up turned it on): a web link and where, in the frame.
 */
export function linkMenuFrom(
  data: unknown,
): { readonly url: string; readonly x: number; readonly y: number } | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, url, x, y } = data as Record<string, unknown>;
  if (type !== "t3-page:link-menu" || typeof url !== "string") return null;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y))
    return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? { url: parsed.href, x, y }
      : null;
  } catch {
    return null;
  }
}
