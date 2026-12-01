/**
 * Fleet fork: the frame every stage screen shares (the Board contract, Nov 28). No Back button:
 * each stage screen is its own tab with its own address, and the rest sits under ⋯ More.
 */
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import type { CardChatState } from "./boardCards.logic";
import { mergePageUrl } from "./deskChat.logic";
import { sentPhase } from "./deskStage.logic";

export type Stage = "Decide" | "Review" | "Test" | "Do" | "Merge" | "Wrap-up";

const STAGE_STYLE: Record<Stage, string> = {
  Decide: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  Review: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
  Test: "bg-teal-500/12 text-teal-700 dark:text-teal-300",
  Do: "bg-amber-500/14 text-amber-800 dark:text-amber-300",
  Merge: "bg-green-500/12 text-green-800 dark:text-green-300",
  "Wrap-up": "bg-muted text-muted-foreground",
};

function StageChip(props: { readonly stage: Stage }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-2xs font-semibold",
        STAGE_STYLE[props.stage],
      )}
    >
      {props.stage}
    </span>
  );
}

/** The address as the bar shows it: host and the part after the Board's path. */
function shownAddress(url: string): string {
  try {
    const parsed = new URL(url);
    const params = parsed.searchParams;
    const kind = params.get("stage") ?? "";
    const id = params.get("id") ?? params.get("todo") ?? params.get("url") ?? "";
    const tail = id.length > 40 ? `${id.slice(0, 39)}…` : id;
    return `${parsed.host}/${kind}${tail ? `/${tail}` : ""}`;
  } catch {
    return url;
  }
}

export interface StageMoreItem {
  readonly label: string;
  readonly onClick: () => void;
}

/**
 * Leaves a stage screen. A tab the Board opened (one page in its history) closes, so the Board
 * tab underneath is back in view; otherwise this tab shows the Board.
 */
function leaveStage(showBoard: () => void) {
  if (window.history.length <= 1) window.close();
  showBoard();
}

export function StageBar(props: {
  readonly stage: Stage;
  readonly title: string;
  readonly app: string | null;
  /** The screen's own address (a full URL). */
  readonly address: string;
  /** Stage controls that stay in the bar (Beside / Split, Terminal). */
  readonly children?: ReactNode;
  /** Everything else: chat, terminal size, side panel. "Copy link" and "Board" are added. */
  readonly more?: ReadonlyArray<StageMoreItem>;
  /** Shows the Board in this tab (the screen's own tab when opened from a link). */
  readonly onBoard: () => void;
}) {
  const copy = () => {
    void navigator.clipboard?.writeText(props.address).then(
      () => toastManager.add({ type: "success", title: "Link copied" }),
      () => undefined,
    );
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy this screen's address: ${props.address}`}
        className="max-w-[16rem] shrink cursor-pointer truncate rounded-md border border-border bg-muted/40 px-2 py-0.5 font-mono text-2xs text-muted-foreground hover:text-foreground max-md:hidden"
      >
        {shownAddress(props.address)}
      </button>
      <StageChip stage={props.stage} />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{props.title}</span>
      {props.app ? (
        <span className="shrink-0 text-xs text-muted-foreground max-md:hidden">{props.app}</span>
      ) : null}
      {props.children}
      <Menu>
        <MenuTrigger
          render={
            <Button size="xs" variant="ghost" aria-label="More">
              ⋯ More
            </Button>
          }
        />
        <MenuPopup align="end">
          {(props.more ?? []).map((entry) => (
            <MenuItem key={entry.label} onClick={entry.onClick}>
              {entry.label}
            </MenuItem>
          ))}
          <MenuItem onClick={copy}>Copy link</MenuItem>
          <MenuItem onClick={() => leaveStage(props.onBoard)}>Show the Board</MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

const clock = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms)
    ? ""
    : new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

/** After any send (a pick, marks, results, Done): Sent, then the agent working, then its result. */
export function SentState(props: {
  /** When it was sent (ISO). */
  readonly at: string;
  /** What was sent, in a few words: "option 1 with your note". */
  readonly what: string;
  /** Who works on it: "Planner", "The story chat". */
  readonly who: string;
  readonly chat: CardChatState | null;
  readonly onOpenResult?: () => void;
  /** Back to the Board for the next item (closes this tab when the Board opened it). */
  readonly onNext?: () => void;
}) {
  const phase = sentPhase(props.at, props.chat);
  return (
    <section
      aria-label="Sent"
      role="status"
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
    >
      <span className="font-medium">
        ✓ Sent {clock(props.at)} · {props.what}
      </span>
      {phase === "working" ? (
        <span className="flex items-center gap-2 text-muted-foreground">
          <span aria-hidden className="size-2 rounded-full bg-primary" />
          {props.who} is working on it
          {props.chat?.since ? ` · started ${clock(props.chat.since)}` : ""}
        </span>
      ) : phase === "finished" ? (
        <span className="flex flex-wrap items-center gap-2">
          <span>
            ✓ {props.who} finished
            {props.chat?.since ? ` at ${clock(props.chat.since)}` : ""}
          </span>
          {props.onOpenResult ? (
            <Button size="xs" onClick={props.onOpenResult}>
              Open the result
            </Button>
          ) : null}
        </span>
      ) : phase === "waiting" ? (
        <span className="flex items-center gap-2 text-muted-foreground">
          <span aria-hidden className="size-2 rounded-full bg-muted-foreground/50" />
          Waiting for {props.who.toLowerCase()} to pick it up
        </span>
      ) : (
        <span className="text-muted-foreground">
          {props.who}'s chat isn't on this Board, so its progress can't show here.
        </span>
      )}
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {props.onNext ? (
          <Button size="sm" onClick={() => leaveStage(props.onNext ?? (() => undefined))}>
            Back to the Board: next item
          </Button>
        ) : null}
        You can leave this screen; the result also shows on Now.
      </span>
    </section>
  );
}

interface LiveCheck {
  readonly repo: string;
  readonly pr: string;
  readonly title: string;
  readonly state: "open" | "merged" | "closed";
  readonly mergedAt: string | null;
  readonly checks: "success" | "failure" | "pending" | null;
  readonly checksAt: string | null;
  readonly live: {
    readonly url: string | null;
    readonly commit: string | null;
    readonly includes: boolean | null;
  };
}

/** The hub's live check for each PR, refreshed every minute while the sheet is open. */
function useLiveChecks(
  prs: ReadonlyArray<{ readonly repo: string; readonly pr: string }>,
  everyMs = 60_000,
) {
  const key = prs.map((entry) => `${entry.repo}#${entry.pr}`).join(",");
  const [checks, setChecks] = useState<ReadonlyArray<LiveCheck>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the hub for whether the sheet's PRs are live
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = () =>
      Promise.all(
        key.split(",").map((entry) => {
          const [repo, pr] = entry.split("#");
          return fetch(
            `/fleet/desk/live-check?${new URLSearchParams({ repo: repo ?? "", pr: pr ?? "" })}`,
            { signal: AbortSignal.timeout(20_000) },
          ).then((response) => (response.ok ? (response.json() as Promise<LiveCheck>) : null));
        }),
      ).then(
        (results) => {
          if (alive) setChecks(results.filter((entry): entry is LiveCheck => entry !== null));
        },
        () => undefined,
      );
    void load();
    const timer = window.setInterval(() => void load(), everyMs);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [key, everyMs]);
  return checks;
}

/**
 * After Merge now: asked → merged → live, checked with GitHub and the app every 10 seconds, so
 * the page moves as soon as GitHub does. Once merged it refreshes the Board's copy of GitHub.
 */
export function MergeProgress(props: {
  readonly repo: string;
  readonly number: number;
  readonly askedAt: string;
  readonly who: string;
  readonly chat: CardChatState | null;
  readonly onOpenChat?: () => void;
}) {
  const [check] = useLiveChecks([{ repo: props.repo, pr: String(props.number) }], 10_000);
  const merged = check?.state === "merged";
  const refreshed = useRef(false);
  const refreshBoard = useEffectEvent(() => {
    if (refreshed.current) return;
    refreshed.current = true;
    void fetch("/fleet/desk/refresh", { method: "POST" }).catch(() => undefined);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes the hub's GitHub copy once GitHub says merged
  useEffect(() => {
    if (merged) refreshBoard();
  }, [merged]);
  const step = (done: boolean, active: boolean, text: ReactNode) => (
    <li className="flex items-center gap-2">
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          done ? "bg-success" : active ? "bg-primary" : "bg-muted-foreground/30",
        )}
      />
      <span className={done || active ? "" : "text-muted-foreground"}>{text}</span>
    </li>
  );
  const live = check?.live;
  return (
    <ol
      aria-label="Merge progress"
      className="flex flex-col gap-1.5 rounded-lg border border-border px-3 py-2.5 text-sm"
    >
      {step(true, false, `Asked ${props.who} to merge · ${clock(props.askedAt)}`)}
      {step(
        merged,
        !merged,
        merged ? (
          `Merged on GitHub · ${check?.mergedAt ? clock(check.mergedAt) : ""}`
        ) : props.chat?.working ? (
          `${props.who} is merging it…`
        ) : (
          <span className="inline-flex flex-wrap items-center gap-2">
            {`Waiting for ${props.who} to start…`}
            {props.onOpenChat ? (
              <Button size="xs" variant="outline" onClick={props.onOpenChat}>
                Open the chat
              </Button>
            ) : null}
          </span>
        ),
      )}
      {step(
        live?.includes === true,
        merged && live?.includes !== true,
        !live?.url
          ? merged
            ? "Live: this app has no health page to check, so watch for the chat's reply"
            : "Live: after the merge"
          : live.includes === true
            ? `Live on ${hostOf(live.url)}`
            : merged
              ? `Deploying to ${hostOf(live.url)}…`
              : `Live on ${hostOf(live.url)}: after the merge`,
      )}
    </ol>
  );
}

const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).host : "production";
  } catch {
    return "production";
  }
};

/** On a Live sheet: is the change it checks actually running in production? */
export function LiveStatus(props: {
  readonly prs: ReadonlyArray<{ readonly repo: string; readonly pr: string }>;
  /**
   * The machine that runs the PR before it merges (the sheet's app on a dev address): then an
   * open PR is what's being tested, not a reason to wait.
   */
  readonly preview: string | null;
  /** Every check passed: an open PR is ready for its Merge page. */
  readonly passed: boolean;
}) {
  const checks = useLiveChecks(props.prs);
  if (props.prs.length === 0) {
    return (
      <p className="rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-sm">
        ⚠ This Live sheet names no pull request, so whether the change is deployed can't be checked.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {checks.map((check) => {
        const pr = `PR #${check.pr}`;
        const merged = check.mergedAt ? `merged ${clock(check.mergedAt)}` : "";
        const [tone, text] =
          check.state === "open"
            ? props.preview
              ? props.passed
                ? (["ok", `All checks passed on the pre-merge build. Next: merge ${pr}.`] as const)
                : ([
                    "ok",
                    `Testing ${pr} before it merges: it runs on ${props.preview} against production data. Test now; once every check passes, merge it.`,
                  ] as const)
              : (["bad", `Not live: ${pr} isn't merged yet. Don't test yet.`] as const)
            : check.state === "closed"
              ? (["bad", `Not live: ${pr} was closed without merging.`] as const)
              : check.checks === "failure"
                ? ([
                    "bad",
                    `${pr} ${merged}, but its checks failed, so it may not have deployed.`,
                  ] as const)
                : check.checks === "pending"
                  ? ([
                      "wait",
                      `${pr} ${merged}; checks still running. Wait before testing.`,
                    ] as const)
                  : check.live.includes === true
                    ? ([
                        "ok",
                        `Live: ${pr} is running on ${hostOf(check.live.url)}. Test away.`,
                      ] as const)
                    : check.live.includes === null && check.live.commit
                      ? ([
                          "wait",
                          `${pr} ${merged}; ${hostOf(check.live.url)} runs ${check.live.commit.slice(0, 7)}, but GitHub wouldn't say whether that includes it.`,
                        ] as const)
                      : check.live.includes === false
                        ? ([
                            "wait",
                            `${pr} ${merged}, but ${hostOf(check.live.url)} still runs an older version. Wait for the deploy.`,
                          ] as const)
                        : ([
                            "wait",
                            `${pr} ${merged}${check.checksAt ? `, checks passed ${clock(check.checksAt)}` : ""}. ${hostOf(check.live.url)} doesn't report its version, so the deploy itself can't be confirmed.`,
                          ] as const);
        return (
          <li
            key={`${check.repo}#${check.pr}`}
            role="status"
            className={cn(
              "rounded-md border px-3 py-2 text-sm font-medium",
              tone === "ok" && "border-success/50 bg-success/10",
              tone === "wait" && "border-warning/50 bg-warning/10",
              tone === "bad" && "border-destructive/50 bg-destructive/10",
            )}
          >
            {tone === "ok" ? "✓ " : tone === "bad" ? "✕ " : "⏳ "}
            {text}
            {check.state === "open" && props.passed ? (
              <Button
                size="xs"
                className="ms-2"
                render={
                  <a
                    href={mergePageUrl(`https://github.com/${check.repo}/pull/${check.pr}`)}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
              >
                Merge {pr} ↗
              </Button>
            ) : null}
          </li>
        );
      })}
      {checks.length === 0 ? (
        <li className="text-xs text-muted-foreground">Checking whether the change is live…</li>
      ) : null}
    </ul>
  );
}
