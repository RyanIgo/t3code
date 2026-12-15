import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { HubReadStatus } from "../hubResource";
import { timeAgo } from "./workItems";

/**
 * Fleet fork #94: what a hub read's state says on screen. Loading only while the first read is
 * on its way; a failed read says so with Retry instead of loading forever, and data from before a
 * failed refresh says how old it is. null when there is nothing to say.
 */
export function hubLoadLine(
  status: HubReadStatus,
  now: Date,
): { readonly text: string; readonly retry: boolean } | null {
  if (!status.loaded)
    return status.error === null
      ? { text: "Loading…", retry: false }
      : { text: `Couldn't load (${status.error})`, retry: true };
  if (status.error === null) return null;
  if (status.misses !== undefined && !refreshMissWorthShowing(status, now.getTime())) return null;
  const asOf =
    status.lastOkAt === null
      ? ""
      : ` · as of ${timeAgo(new Date(status.lastOkAt).toISOString(), now)}`;
  return { text: `Couldn't refresh (${status.error})${asOf}`, retry: true };
}

/** Quiet refresh: one missed read while the data is fresh is not worth a red line. */
const MISSES_BEFORE_SHOWING = 2;
/** Quiet refresh: data older than this is shown as stale even after a single miss. */
const STALE_AFTER_MS = 60_000;

/** Whether a failed refresh should show: two misses in a row, or data older than a minute. */
export function refreshMissWorthShowing(status: HubReadStatus, nowMs: number): boolean {
  if ((status.misses ?? 0) >= MISSES_BEFORE_SHOWING) return true;
  return status.lastOkAt === null || nowMs - status.lastOkAt > STALE_AFTER_MS;
}

/**
 * The status both Work Items pages (computer and phone) hand HubLoadState, so the miss count that
 * quiet refresh keeps reaches the line on each of them.
 */
export function itemsLoadStatus(read: {
  readonly loaded: boolean;
  readonly error: string | null;
  readonly lastOkAt: number | null;
  readonly misses?: number | undefined;
}): HubReadStatus {
  return {
    loaded: read.loaded,
    error: read.error,
    lastOkAt: read.lastOkAt,
    ...(read.misses === undefined ? {} : { misses: read.misses }),
  };
}

/** The line from hubLoadLine with a Retry button (#94). */
export function HubLoadState(props: {
  readonly status: HubReadStatus;
  readonly onRetry: () => void;
  readonly className?: string;
}) {
  const [now, setNow] = useState(() => new Date());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a clock for "as of 5 min ago"
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const line = hubLoadLine(props.status, now);
  if (line === null) return null;
  return (
    <p
      role={line.retry ? "alert" : undefined}
      className={cn(
        "flex items-center gap-2 text-sm",
        line.retry ? "text-destructive" : "text-muted-foreground",
        props.className,
      )}
    >
      <span className="min-w-0 flex-1">{line.text}</span>
      {line.retry ? (
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          <RefreshCwIcon /> Retry
        </Button>
      ) : null}
    </p>
  );
}
