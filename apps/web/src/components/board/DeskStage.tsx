/**
 * Fleet fork: the frame every stage screen shares (the Board contract, Nov 28). No Back button:
 * each stage screen is its own tab with its own address, and the rest sits under ⋯ More.
 */
import { type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import type { CardChatState } from "./boardCards.logic";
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
    const params = new URLSearchParams(parsed.hash.replace(/^#/, ""));
    const kind = params.get("desk") ?? "";
    const id =
      params.get("id") ?? params.get("sheet") ?? params.get("todo") ?? params.get("url") ?? "";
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
          <MenuItem onClick={props.onBoard}>Show the Board</MenuItem>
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
      <span className="text-xs text-muted-foreground">
        You can leave this screen; the result also shows on Now.
      </span>
    </section>
  );
}
