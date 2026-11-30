import type { CardChatState } from "./boardCards.logic";

/** Where the agent is after a send: it hasn't started, it's working, or it has finished. */
export function sentPhase(
  sentAt: string,
  chat: Pick<CardChatState, "working" | "since"> | null,
): "waiting" | "working" | "finished" | "unknown" {
  if (!chat) return "unknown";
  if (chat.working) return "working";
  const since = chat.since ? Date.parse(chat.since) : Number.NaN;
  // Its last change came after the send and it's no longer working: that turn is done.
  if (!Number.isNaN(since) && since > Date.parse(sentAt)) return "finished";
  return "waiting";
}

/** The pull requests a test sheet checks: GitHub PR links on its checks, else "PR <repo> #N". */
export function sheetPrs(
  title: string,
  rows: ReadonlyArray<{
    readonly goTo?: string;
    readonly url?: string;
    readonly links?: ReadonlyArray<{ readonly url?: string }>;
  }>,
  owner: string | null,
): Array<{ readonly repo: string; readonly pr: string }> {
  const urls = rows.flatMap((row) => [
    row.goTo ?? "",
    row.url ?? "",
    ...(row.links ?? []).map((link) => link.url ?? ""),
  ]);
  const found = new Map<string, { repo: string; pr: string }>();
  for (const url of urls) {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url);
    if (match?.[1] && match[2])
      found.set(`${match[1]}#${match[2]}`, { repo: match[1], pr: match[2] });
  }
  const named = /\bPR\s+([\w.-]+)\s+#(\d+)/i.exec(title);
  if (found.size === 0 && named?.[1] && named[2] && owner) {
    found.set(`${owner}/${named[1]}#${named[2]}`, { repo: `${owner}/${named[1]}`, pr: named[2] });
  }
  return [...found.values()];
}

/**
 * A dev copy on the tailnet or this machine. Anything else is a real site (production): the
 * chat's browser runs headless on the chat's machine, where a passkey sign-in can't reach Rigo's
 * phone or Windows Hello, so those open in his own browser instead.
 */
export function isDevAddress(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return (
      host === "localhost" ||
      host.endsWith(".ts.net") ||
      // A bare machine name on the tailnet (MagicDNS), e.g. admins-mac-mini.
      !host.includes(".") ||
      /^(127\.|10\.|192\.168\.|100\.)/.test(host)
    );
  } catch {
    return false;
  }
}

/**
 * The pull request a Live sheet waits for: on production, its change still unmerged. Null when
 * it tests a dev copy or a preview (that's testing before the merge), or a PR of it has merged.
 */
export function awaitedPr<Pr extends { readonly state: string }>(
  sheet: { readonly env?: "dev" | "live" | null; readonly appUrl?: string | null },
  prs: ReadonlyArray<Pr>,
): Pr | null {
  if (sheet.env !== "live" || (sheet.appUrl && isDevAddress(sheet.appUrl))) return null;
  if (prs.some((pr) => pr.state === "merged")) return null;
  return prs.find((pr) => pr.state === "open" || pr.state === "draft") ?? null;
}
