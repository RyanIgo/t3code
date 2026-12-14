import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { useVisibleThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { WorkItemsPanel } from "../workItems/WorkItemsPanel";
import type { HomeOpen } from "./desktopHomeData";
import { CONNECT_GRACE_MS, itemsChatPlace } from "./itemsChat";

/**
 * Fleet fork: a chat's Work Items, for the desktop home's right pane and the repo page's pop-up.
 * Waits a moment for the chat's machine to connect, then shows its items there or hub-only.
 */

/** True once `ms` have passed since `key` was first seen: a machine's grace to connect (#61). */
function useWaited(ms: number, key: string): boolean {
  const [waitedKey, setWaitedKey] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-shot timer per opened chat
  useEffect(() => {
    const timer = window.setTimeout(() => setWaitedKey(key), ms);
    return () => window.clearTimeout(timer);
  }, [ms, key]);
  return waitedKey === key;
}

/** A chat's Work Items on the machine that has it, or hub-only when none is connected (#61). */
export function HomeItems(props: {
  readonly open: Extract<HomeOpen, { kind: "items" }>;
  readonly title: string;
  readonly working: boolean;
}) {
  const { open } = props;
  const waited = useWaited(CONNECT_GRACE_MS, `${open.threadId}:${open.environmentId ?? ""}`);
  const place = itemsChatPlace(
    open,
    useVisibleThreadShells(open.environmentId === null),
    useAtomValue(primaryEnvironmentIdAtom),
    useConnectedEnvironmentIds(),
    waited,
  );
  if (place === null)
    return <p className="p-6 text-sm text-muted-foreground">Connecting to this machine…</p>;
  return (
    <div className="flex min-h-0 flex-1">
      <WorkItemsPanel
        key={`${open.threadId}:${open.item ?? ""}`}
        threadRef={{
          environmentId: place.environmentId as EnvironmentId,
          threadId: open.threadId as ThreadId,
        }}
        offline={!place.live}
        title={props.title}
        working={props.working}
        item={open.item}
        linksBeside
      />
    </div>
  );
}
