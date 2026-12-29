import { chatHref } from "../fleetLinks";
import { installing, type Updates } from "../machines/machineUpdates";
import { type ItemsMeta, openDeploy, releaseLabel, timeAgo } from "./workItems";

/** Deploys is the one release screen, reached from every chat, the Repo page and Your turn. */
export const RELEASE_SCREEN_FLAG = "525dabdd1d64-ok";

type ReleaseMeta = Pick<ItemsMeta, "deploys" | "batches"> & Partial<Pick<ItemsMeta, "nextRelease">>;

/** A chat's Deploys screen: its Work Items opened on Deploys (the hub's page with no machine). */
export const deploysHref = (threadId: string, environmentId: string | null): string => {
  const chat = chatHref(threadId, environmentId);
  return chat
    ? `${chat}?items&panel=deploys`
    : `/hub/items?thread=${encodeURIComponent(threadId)}&panel=deploys`;
};

/** Whether a chat has any release of its own: a deploy, a batch, or passed work waiting. */
export const holdsReleases = (meta: ReleaseMeta): boolean =>
  meta.deploys.length > 0 || meta.batches.length > 0 || (meta.nextRelease?.items.length ?? 0) > 0;

/**
 * The chat whose Deploys a repo's screens open: the one deploying now, else the one with work
 * waiting to go out, else the one that deployed last. Null when no chat has a release.
 */
export function releaseChatOf<T extends { readonly meta: ReleaseMeta }>(
  chats: ReadonlyArray<T>,
): T | null {
  const going = chats.find((chat) => openDeploy(chat.meta.deploys) !== null);
  if (going) return going;
  const waiting = chats.find((chat) => (chat.meta.nextRelease?.items.length ?? 0) > 0);
  if (waiting) return waiting;
  const lastAt = (chat: T) =>
    chat.meta.deploys
      .map((deploy) => deploy.finishedAt ?? deploy.startedAt ?? deploy.requestedAt)
      .toSorted()
      .at(-1) ?? "";
  const deployed = chats.filter((chat) => holdsReleases(chat.meta));
  return deployed.toSorted((a, b) => lastAt(b).localeCompare(lastAt(a)))[0] ?? null;
}

/** Where releases stand in one line (the Repo page box); `releaseLines` joined. */
export const releaseLine = (meta: ReleaseMeta, now: Date): string =>
  releaseLines(meta, now).join(" · ");

/**
 * Where releases stand, a line each: the deploy going and its step, then what goes next; or the
 * last one when nothing is going or waiting.
 */
export function releaseLines(meta: ReleaseMeta, now: Date): ReadonlyArray<string> {
  const name = (deploy: (typeof meta.deploys)[number]) => releaseLabel(deploy, meta.batches).name;
  const open = openDeploy(meta.deploys);
  const queued = meta.deploys.findLast((deploy) => deploy.status === "queued");
  const next = meta.nextRelease;
  const ready = next && next.items.length > 0 ? next.items.length : 0;
  const parts: string[] = [];
  if (open?.status === "running")
    parts.push(`${name(open)} deploying · ${open.steps.at(-1)?.text ?? "started"}`);
  else if (open) parts.push(`${name(open)} starting`);
  if (queued) parts.push(`${name(queued)} goes next`);
  else if (ready > 0 && next)
    parts.push(`Next: Release ${next.number} · ${ready} ready${open ? "" : " to deploy"}`);
  if (parts.length > 0) return parts;
  const last = meta.deploys.findLast(
    (deploy) => deploy.status === "done" || deploy.status === "failed",
  );
  if (!last) return ["No releases yet · nothing waiting"];
  const when = last.finishedAt ? ` ${timeAgo(last.finishedAt, now)}` : "";
  return [`${name(last)} ${last.status === "failed" ? "failed" : "live"}${when} · nothing waiting`];
}

export interface SidebarMachine {
  readonly environmentId: string;
  readonly label: string;
  readonly connected: boolean;
}

export type ReleaseMachineTone = "ok" | "busy" | "behind" | "off";
export interface ReleaseMachine {
  readonly machine: string;
  readonly tone: ReleaseMachineTone;
  readonly text: string;
}

/**
 * Each machine as the sidebar lists it (online from its connection), with the updater's word on
 * whether it runs the newest app. The updater's own last-seen time is not used: it lags.
 */
export function releaseMachines(
  sidebar: ReadonlyArray<SidebarMachine>,
  updates: Updates | null,
): ReadonlyArray<ReleaseMachine> {
  const reports = Object.values(updates?.machines ?? {});
  return sidebar.map((machine) => {
    const report =
      reports.find((entry) => entry.environmentId === machine.environmentId) ??
      reports.find((entry) => entry.machine === machine.label);
    const at = (tone: ReleaseMachineTone, text: string) =>
      ({ machine: machine.label, tone, text }) as const;
    if (!machine.connected) return at("off", "Offline");
    if (report && updates && installing(updates, report))
      return at("busy", "Installing the new version");
    if (report?.clientBehind) return at("behind", "New version ready");
    if ((report?.behind ?? 0) > 0) return at("behind", "Agents' rules behind");
    return at("ok", "Current");
  });
}
