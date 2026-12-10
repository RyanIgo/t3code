import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { HubReadStatus } from "../hubResource";
import { NEVER_HANG_FLAG, useReleaseFlag } from "../releaseFlags";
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
  const asOf =
    status.lastOkAt === null
      ? ""
      : ` · as of ${timeAgo(new Date(status.lastOkAt).toISOString(), now)}`;
  return { text: `Couldn't refresh (${status.error})${asOf}`, retry: true };
}

/** The line from hubLoadLine with a Retry button. Behind flag #94; off, it is the old Loading…. */
export function HubLoadState(props: {
  readonly status: HubReadStatus;
  readonly onRetry: () => void;
  readonly className?: string;
}) {
  const on = useReleaseFlag(NEVER_HANG_FLAG);
  const [now, setNow] = useState(() => new Date());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a clock for "as of 5 min ago"
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const line = on
    ? hubLoadLine(props.status, now)
    : props.status.loaded
      ? null
      : { text: "Loading…", retry: false };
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
