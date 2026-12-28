import { PauseIcon, PlayIcon, SendIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { chatRoleOf } from "../chatRole/chatRole";
import { useNeeds } from "../needs/needsData";
import { type ChatRoleType, useRepoPage } from "../phoneRepos/phoneReposData";
import { Tip } from "../TipButton";
import { useScreenNow } from "../useScreenNow";
import type { WorkMode } from "./workItems";
import { isPaused, runningMode, workLine } from "./workLine";

type BarProps = {
  readonly app: string | null;
  readonly threadId: string;
  readonly mode: WorkMode;
  readonly onMode: (mode: WorkMode) => void;
  readonly saved: number;
  readonly pickup: string;
  /** Hands saved notes over now; left out where this view can't reach the agent (the phone). */
  readonly sendAll?: { readonly canSend: boolean; readonly run: () => Promise<void> };
  readonly phone?: boolean;
};

/**
 * Replaces the Hands-on / Realtime / Later switch. A line says how this chat's agent works,
 * from its type, with Pause; paused, the saved notes wait for Send all or the daily pickup.
 */
export function WorkLineBar(props: BarProps) {
  return props.app ? (
    <TypedBar {...props} app={props.app} />
  ) : (
    <WorkLineView {...props} role={null} />
  );
}

/** The repo page says this chat's type; undefined while it loads. */
function TypedBar(props: BarProps & { readonly app: string }) {
  const page = useRepoPage(props.app);
  return (
    <WorkLineView {...props} role={page ? chatRoleOf(page, props.threadId).role : undefined} />
  );
}

/** The bar itself, for a known type (null: a plain or ticket chat; undefined: still loading). */
export function WorkLineView(props: BarProps & { readonly role: ChatRoleType | null | undefined }) {
  const { role } = props;
  const checkIn = useNeeds().checkIn?.next.time ?? null;
  const now = useScreenNow();
  const [sending, setSending] = useState(false);
  const line = role ? workLine(role, { checkIn, now }) : null;
  const paused = isPaused(props.mode);
  const size = props.phone ? "lg" : "xs";
  const text = props.phone ? "text-sm" : "text-2xs";
  const { sendAll } = props;

  return (
    <div
      data-work-line={paused ? "paused" : (role ?? "plain")}
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-end gap-1.5",
        props.phone ? "rounded-xl" : "mx-2 mb-1 rounded-md",
        // A plain chat has no line: just Pause, no empty box around it.
        (paused || line) && "border bg-background",
        (paused || line) && (props.phone ? "px-3 py-2" : "px-2 py-1"),
      )}
    >
      <span className={cn("min-w-32 flex-1 text-muted-foreground", text)}>
        {paused ? (
          <>
            <span className="font-semibold text-foreground">Paused</span>
            {" · "}
            {props.saved > 0
              ? `${props.saved} note${props.saved === 1 ? "" : "s"} saved`
              : "nothing saved"}
            {` · daily pickup ${props.pickup}`}
          </>
        ) : line ? (
          <>
            <span className="font-semibold text-foreground">{line.type}</span> {line.how}
            {line.next ? ` · ${line.next}` : ""}
          </>
        ) : null}
      </span>
      {paused && sendAll && props.saved > 0 ? (
        <Tip
          tip={
            sendAll.canSend
              ? "Hand all saved notes to the agent now"
              : "Open this chat in T3 to send it"
          }
        >
          <Button
            size={size}
            variant="outline"
            disabled={!sendAll.canSend || sending}
            onClick={() => {
              setSending(true);
              void sendAll.run().finally(() => setSending(false));
            }}
          >
            <SendIcon /> Send all
          </Button>
        </Tip>
      ) : null}
      {paused ? (
        <Tip tip="Send your notes to the agent as you make them again">
          <Button
            size={size}
            variant="outline"
            disabled={role === undefined}
            onClick={() => props.onMode(runningMode(role ?? null))}
          >
            <PlayIcon /> Resume
          </Button>
        </Tip>
      ) : (
        <Tip tip="Save your notes and send nothing (no tokens used) until you press Send all or the daily pickup">
          <Button size={size} variant="outline" onClick={() => props.onMode("later")}>
            <PauseIcon /> Pause
          </Button>
        </Tip>
      )}
    </div>
  );
}
