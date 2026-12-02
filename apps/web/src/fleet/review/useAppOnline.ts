import { useEffect, useState } from "react";

export type AppOnline = "checking" | "online" | "offline" | "unknown";

const EVERY_MS = 15_000;

async function ping(url: string): Promise<AppOnline> {
  try {
    const response = await fetch(`/fleet/ping?url=${encodeURIComponent(url)}`, {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
      return "unknown";
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && "online" in body && body.online === true
      ? "online"
      : "offline";
  } catch {
    return "unknown";
  }
}

/**
 * Fleet fork: whether the app under review answers, asked through the hub (the browser can't
 * reach an http app from the https hub). "unknown" off the hub or for a non-tailnet address.
 */
export function useAppOnline(url: string | null): {
  readonly state: AppOnline;
  readonly recheck: () => void;
} {
  const [state, setState] = useState<{ url: string | null; value: AppOnline }>({
    url,
    value: "checking",
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the hub for an external app's reachability
  useEffect(() => {
    if (url === null) return;
    let cancelled = false;
    const run = () => {
      if (document.visibilityState !== "visible") return;
      void ping(url).then((value) => {
        if (!cancelled) setState({ url, value });
      });
    };
    run();
    const timer = window.setInterval(run, EVERY_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [url]);
  return {
    state: url === null ? "unknown" : state.url === url ? state.value : "checking",
    recheck: () => {
      if (url !== null) void ping(url).then((value) => setState({ url, value }));
    },
  };
}
