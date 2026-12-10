export function fleetPreviewRedirectTarget(
  host: string | undefined,
  url: string | undefined,
  dest: string | string[] | undefined,
  hostedAppUrl: string | undefined,
): string | undefined {
  if (!hostedAppUrl || dest !== "document") return undefined;
  const hostname = (host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(hostname)) return undefined;
  return new URL(url ?? "/", hostedAppUrl).toString();
}
