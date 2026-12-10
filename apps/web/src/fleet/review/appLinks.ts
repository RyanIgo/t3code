import { isLoopbackHost } from "@t3tools/shared/preview";

/** The port of a localhost address, or null for any other address. */
export function loopbackPort(url: string | null): number | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    if (!isLoopbackHost(parsed.hostname)) return null;
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

const TAILNET_V4 = /^100\.(\d+)\.\d+\.\d+$/;

/**
 * Fleet fork: a localhost address on a chat's machine as that machine's own address, so another
 * computer can reach it. A `.ts.net` machine serves ports over HTTPS (`tailscale serve`); a bare
 * tailnet IP answers plain http. Null when the machine's address can't carry it; other addresses
 * come back as they are.
 */
export function machineAppUrl(url: string, machineBaseUrl: string | null): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const port = loopbackPort(url);
  if (port === null) return parsed.href;
  if (machineBaseUrl === null) return null;
  let base: URL;
  try {
    base = new URL(machineBaseUrl);
  } catch {
    return null;
  }
  const host = base.hostname.toLowerCase();
  const tailnetIp = TAILNET_V4.exec(host);
  const protocol = host.endsWith(".ts.net")
    ? "https:"
    : tailnetIp !== null && Number(tailnetIp[1]) >= 64 && Number(tailnetIp[1]) <= 127
      ? "http:"
      : null;
  if (protocol === null) return null;
  return `${protocol}//${host}:${port}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export type AppPaneTarget =
  /** T3's browser on the chat's machine loads the address there and streams it here. */
  | { readonly kind: "machine-browser"; readonly url: string }
  /** The page shown directly, at an address this computer can reach. */
  | { readonly kind: "frame"; readonly url: string }
  | { readonly kind: "unreachable"; readonly reason: string };

/**
 * Where a link opened beside a Work Item shows: in the machine's own browser when it has one (a
 * localhost link then means that machine), else framed at the machine's reachable address, else
 * a plain reason instead of a blank panel.
 */
export function appPaneTarget(input: {
  readonly url: string;
  readonly machine: string;
  readonly connected: boolean;
  readonly serverBrowser: boolean;
  readonly machineBaseUrl: string | null;
}): AppPaneTarget {
  const port = loopbackPort(input.url);
  if (port !== null && !input.connected)
    return {
      kind: "unreachable",
      reason: `${input.machine} is offline, so its localhost:${port} can't open here.`,
    };
  if (input.connected && input.serverBrowser) return { kind: "machine-browser", url: input.url };
  const url = machineAppUrl(input.url, input.machineBaseUrl);
  if (url === null)
    return {
      kind: "unreachable",
      reason: `Port ${port} on ${input.machine} isn't exposed: it has no address this computer can reach. Ask the agent to share it (tailscale serve), or open the chat on ${input.machine}.`,
    };
  return { kind: "frame", url };
}

/** Why Start or Stop can't be asked for from here, or null when it can. */
export function appActionBlock(input: {
  readonly machine: string;
  readonly connected: boolean;
  readonly canSend: boolean;
}): string | null {
  if (!input.connected) return `Machine offline: ${input.machine} isn't connected`;
  if (!input.canSend) return "This chat's agent can't be reached from here";
  return null;
}

/** The words for a Start or Stop under way, done, or stalled. */
export function appActionLabel(
  kind: "start" | "stop",
  phase: "waiting" | "done" | "stalled",
): string {
  if (phase === "waiting") return kind === "start" ? "Starting…" : "Stopping…";
  if (phase === "done") return kind === "start" ? "Running" : "Stopped";
  return kind === "start"
    ? "Not running yet: the agent says why in the chat"
    : "Still running: the agent says why in the chat";
}
