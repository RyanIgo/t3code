import { createHubResource } from "../hubResource";

/**
 * Fleet fork: what the hub's updater says about each machine (GET /fleet/updates), turned into the
 * two lines the Machines page shows: Agents' rules and T3 app. Ported from fleet/hub/machines.html.
 */

export interface UpdateMachine {
  readonly machine: string;
  readonly environmentId?: string | undefined;
  readonly requestDone?: string | null | undefined;
  readonly installDone?: string | null | undefined;
  readonly phase?: string | null | undefined;
  readonly phaseAt?: string | null | undefined;
  readonly seenAt: string;
  readonly ok?: boolean | undefined;
  readonly result?: string | null | undefined;
  readonly behind?: number | undefined;
  readonly clientBehind?: boolean | undefined;
  /** When the machine's Claude login runs out; null when its updater can't tell. */
  readonly claudeLoginEndsAt?: string | null | undefined;
}

export interface Updates {
  readonly request?: { readonly id: string; readonly at: string } | null | undefined;
  readonly install?:
    | {
        readonly id: string;
        readonly at: string;
        readonly machines: ReadonlyArray<string>;
        readonly askedAt?: Readonly<Record<string, string>> | undefined;
      }
    | null
    | undefined;
  readonly machines: Readonly<Record<string, UpdateMachine>>;
}

export interface HubChat {
  readonly working?: boolean | undefined;
  readonly environmentId?: string | undefined;
  readonly machine?: string | undefined;
  readonly title?: string | undefined;
}

type Tone = "ok" | "warn" | "bad" | "info";
export interface StatusLine {
  readonly text: string;
  readonly tone: Tone;
  /** Offer "Install now" on this machine. */
  readonly offer?: boolean;
}

const OFFLINE_MS = 10 * 60_000;
const INSTALL_LIMIT_MS = 40 * 60_000;
const DONE_SHOWN_MS = 30 * 60_000;

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const dayTime = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

const askedAt = (updates: Updates, name: string) =>
  updates.install?.askedAt?.[name] ?? updates.install?.at ?? "";

function parseUpdates(body: unknown): Updates | null {
  if (!body || typeof body !== "object") return null;
  const machines = (body as { machines?: unknown }).machines;
  if (!machines || typeof machines !== "object") return null;
  return body as Updates;
}

export const installing = (updates: Updates, m: UpdateMachine) =>
  !!updates.install &&
  updates.install.machines.includes(m.machine) &&
  m.installDone !== updates.install.id;

const justInstalled = (updates: Updates, m: UpdateMachine, now: number) =>
  !!updates.install &&
  updates.install.machines.includes(m.machine) &&
  m.installDone === updates.install.id &&
  now - Date.parse(askedAt(updates, m.machine)) < DONE_SHOWN_MS;

export const awake = (m: UpdateMachine, now: number) => now - Date.parse(m.seenAt) <= OFFLINE_MS;

/** Chats working on this machine; null when the hub couldn't say. */
export function workingChats(
  chats: ReadonlyArray<HubChat> | null,
  m: UpdateMachine,
): ReadonlyArray<HubChat> | null {
  if (chats === null) return null;
  return chats.filter(
    (chat) =>
      chat.working &&
      ((m.environmentId && chat.environmentId === m.environmentId) || chat.machine === m.machine),
  );
}

export function rulesLine(updates: Updates, m: UpdateMachine): StatusLine {
  const request = updates.request;
  if (m.phase === "updating" || (request && m.requestDone !== request.id))
    return { text: "Updating now…", tone: "info" };
  if (!m.ok) return { text: `Couldn't update: ${m.result ?? "no reason given"}`, tone: "bad" };
  const behind = m.behind ?? 0;
  if (behind > 0)
    return {
      text: `${behind} new ${behind === 1 ? "change" : "changes"} waiting. Press Update all machines.`,
      tone: "warn",
    };
  return { text: "Current", tone: "ok" };
}

export function appLine(
  updates: Updates,
  m: UpdateMachine,
  busy: ReadonlyArray<HubChat> | null,
  now: number,
): StatusLine {
  if (installing(updates, m)) {
    const asked = askedAt(updates, m.machine);
    if (m.phase === "installing" && m.phaseAt)
      return {
        text: `Installing: building since ${clock(m.phaseAt)}. T3 restarts there when it's done.`,
        tone: "info",
      };
    if (now - Date.parse(asked) > INSTALL_LIMIT_MS)
      return {
        text: `Asked ${dayTime(asked)}, no word since. ${m.result ?? ""}`.trim(),
        tone: "bad",
      };
    return {
      text: `Asked to install at ${clock(asked)}; it picks it up within 2 minutes.`,
      tone: "info",
    };
  }
  if (justInstalled(updates, m, now))
    return m.ok
      ? { text: "Installed", tone: "ok" }
      : { text: `Install failed: ${m.result ?? ""}`, tone: "bad" };
  if (!m.clientBehind) return { text: "Current", tone: "ok" };
  if (busy === null)
    return {
      text: "New version ready. Install it from a terminal on that machine when nothing is running.",
      tone: "warn",
    };
  if (busy.length)
    return {
      text: `New version ready. Install once its ${busy.length} working ${busy.length === 1 ? "chat finishes" : "chats finish"}.`,
      tone: "warn",
    };
  return { text: "New version ready.", tone: "warn", offer: true };
}

/** Machines that can take the new app now: behind, awake, idle, not already installing. */
export function readyToInstall(
  updates: Updates,
  chats: ReadonlyArray<HubChat> | null,
  now: number,
): ReadonlyArray<UpdateMachine> {
  return Object.values(updates.machines).filter(
    (m) =>
      m.clientBehind &&
      !installing(updates, m) &&
      awake(m, now) &&
      workingChats(chats, m)?.length === 0,
  );
}

export function updateProgress(updates: Updates, now: number): string {
  const request = updates.request;
  if (!request) return "";
  const up = Object.values(updates.machines).filter((m) => awake(m, now));
  const done = up.filter((m) => m.requestDone === request.id).length;
  return done < up.length
    ? `Update asked ${clock(request.at)}: ${done} of ${up.length} machines done so far.`
    : `Last update asked ${dayTime(request.at)}; all awake machines did it.`;
}

/** Poll fast while an update or install is under way. */
export function inFlight(updates: Updates | null, now: number): boolean {
  if (!updates) return false;
  return Object.values(updates.machines).some(
    (m) =>
      awake(m, now) &&
      (!!m.phase ||
        installing(updates, m) ||
        (!!updates.request && m.requestDone !== updates.request.id)),
  );
}

const updatesResource = createHubResource("/fleet/updates", parseUpdates, null, 5 * 60_000);
/** The hub's updater state, shared and refreshed every few minutes (the sidebar's dots). */
export const useHubUpdates = updatesResource.useValue;
/** #99: how the last read went, and a read now (the Machines page polls faster while busy). */
export const useHubUpdatesStatus = updatesResource.useStatus;
export const refreshHubUpdates = updatesResource.refresh;
export const currentHubUpdates = updatesResource.current;

/** The Claude login end of the hub machine that is this environment, in ms; null if unknown. */
export function loginEndsFor(
  updates: Updates | null,
  environmentId: string,
  label: string,
): number | null {
  const machine = Object.values(updates?.machines ?? {}).find((m) =>
    matchesEnvironment(m, environmentId, label),
  );
  const ends = machine?.claudeLoginEndsAt ? Date.parse(machine.claudeLoginEndsAt) : Number.NaN;
  return Number.isNaN(ends) ? null : ends;
}

/** Match a hub machine to a T3 environment: by id, else by name (case and spacing ignored). */
export function matchesEnvironment(
  m: UpdateMachine,
  environmentId: string,
  label: string,
): boolean {
  if (m.environmentId) return m.environmentId === environmentId;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return norm(m.machine) === norm(label);
}
