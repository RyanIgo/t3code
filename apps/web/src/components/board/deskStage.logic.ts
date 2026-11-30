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
