import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { HUB_READ_ONLY_FLAG, useHubReadOnly } from "./hubStoreState";
import { useReleaseFlag } from "./releaseFlags";

/** "2:14 PM" today, else "Dec 14, 2:14 PM". */
export function asOfLabel(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/**
 * Fleet fork: one slim line under a fleet screen's header while the hub refuses saves because
 * its database can't be reached. Held to the left like the rest of the screen; gone once saves
 * work again.
 */
export function HubReadOnlyBanner() {
  const on = useReleaseFlag(HUB_READ_ONLY_FLAG);
  return on ? <ReadOnlyLine /> : null;
}

function ReadOnlyLine() {
  const [fallbackAt] = useState(() => new Date().toISOString());
  const shown = useHubReadOnly(fallbackAt);
  if (shown === null) return null;
  return (
    <div
      role="status"
      data-testid="hub-read-only-banner"
      className="shrink-0 border-b border-warning/30 bg-warning-surface py-1.5 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) text-xs text-warning-foreground"
    >
      <p className="flex max-w-3xl items-start gap-2">
        <TriangleAlertIcon aria-hidden className="mt-px size-3.5 shrink-0" />
        <span>
          Hub database unreachable: changes can't be saved right now. What you see is current as of{" "}
          {asOfLabel(shown.since)}.
        </span>
      </p>
    </div>
  );
}
