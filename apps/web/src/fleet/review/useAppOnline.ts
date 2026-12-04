import { useEffect, useState } from "react";

export type AppOnline = "checking" | "online" | "offline" | "unknown";

const EVERY_MS = 15_000;
/** While a Start or Stop is under way, check every few seconds so the light flips promptly. */
const FAST_MS = 3_000;
/** How long a Start or Stop may take before the bar says to look at the chat. */
export const APP_ACTION_TIMEOUT_MS = 3 * 60_000;

export interface AppAction {
  readonly kind: "start" | "stop";
  readonly at: number;
}

/**
 * Where a Start or Stop the agent was asked for stands: done once the light shows the asked-for
 * state, stalled when it hasn't after the timeout (or the agent went idle without it), else waiting.
 */
export function appActionPhase(
  action: AppAction,
  state: AppOnline,
  now: number,
  agent: { readonly working: boolean | undefined } = { working: undefined },
): "waiting" | "done" | "stalled" {
  if (
    (action.kind === "start" && state === "online") ||
    (action.kind === "stop" && state === "offline")
  )
    return "done";
  const elapsed = now - action.at;
  if (elapsed >= APP_ACTION_TIMEOUT_MS) return "stalled";
  // The agent finished its turn and the app still isn't there: no point waiting the full timeout.
  if (agent.working === false && elapsed >= 20_000) return "stalled";
  return "waiting";
}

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
export function useAppOnline(
  url: string | null,
  options: { readonly fast?: boolean } = {},
): {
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
    const timer = window.setInterval(run, options.fast ? FAST_MS : EVERY_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [url, options.fast]);
  return {
    state: url === null ? "unknown" : state.url === url ? state.value : "checking",
    recheck: () => {
      if (url !== null) void ping(url).then((value) => setState({ url, value }));
    },
  };
}
