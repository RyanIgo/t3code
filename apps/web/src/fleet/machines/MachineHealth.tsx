import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { useNowAfter } from "../../hooks/useDeadline";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { useEnvironmentSessionState } from "../../state/session";
import { useFleetNav } from "../fleetNavData";
import { type AccountHealth, type HealthLevel, machineHealth } from "./machineHealthData";
import {
  appLine,
  awake,
  dayTime,
  type HubChat,
  inFlight,
  installing,
  loginEndsFor,
  matchesEnvironment,
  parseUpdates,
  readyToInstall,
  rulesLine,
  type StatusLine,
  type UpdateMachine,
  type Updates,
  updateProgress,
  useHubUpdates,
  workingChats,
} from "./machineUpdates";
import { settle } from "../settle";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

const DOT: Record<HealthLevel, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-red-500",
};

const BAR = (used: number) =>
  used >= 100 ? "bg-red-500" : used >= 80 ? "bg-amber-500" : "bg-sky-500";

export function useMachines() {
  const { environments } = useEnvironments();
  const providers = useEnvironmentProviders();
  return environments
    .filter((environment) => providers.has(environment.environmentId))
    .map((environment) => ({
      environmentId: environment.environmentId,
      label: environment.label,
      providers: providers.get(environment.environmentId) ?? NO_PROVIDERS,
    }))
    .toSorted((a, b) => a.label.localeCompare(b.label));
}

function useHealth(
  environmentId: EnvironmentId,
  label: string,
  providers: ReadonlyArray<ServerProvider>,
) {
  const session = useEnvironmentSessionState(environmentId).data;
  const expiresAt = session?.expiresAt ? DateTime.toEpochMillis(session.expiresAt) : null;
  const loginEndsAt = loginEndsFor(useHubUpdates(), environmentId, label);
  const now = useNowAfter(expiresAt);
  return { health: machineHealth(providers, expiresAt, now, loginEndsAt), expiresAt, loginEndsAt };
}

const when = (iso: string | number | null) =>
  iso === null
    ? ""
    : new Date(iso).toLocaleString([], {
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
      });

function SidebarMachine(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onOpen: () => void;
}) {
  const { health } = useHealth(props.environmentId, props.label, props.providers);
  const title = [
    props.label,
    ...health.accounts.map(
      (a) =>
        `${a.name}${a.email ? ` (${a.email})` : ""}: ${a.signedIn === false ? "signed out" : `session ${a.session ?? "?"}%, weekly ${a.weekly ?? "?"}%`}`,
    ),
    ...health.problems,
  ].join("\n");
  return (
    <SharedTooltipTrigger
      side="right"
      label={<span className="whitespace-pre-line">{title}</span>}
      render={
        <button
          type="button"
          aria-label={`${props.label}: ${health.problems.join(", ") || "fine"}`}
          onClick={props.onOpen}
          className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 text-left text-sidebar-foreground/70 text-xs hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        />
      }
    >
      <span className={`size-1.5 shrink-0 rounded-full ${DOT[health.level]}`} />
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      {health.peak !== null ? (
        <span className="flex w-16 shrink-0 items-center gap-1">
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-sidebar-foreground/15">
            <span
              className={`block h-full ${BAR(health.peak)}`}
              style={{ width: `${Math.min(health.peak, 100)}%` }}
            />
          </span>
          <span className="w-7 text-right tabular-nums">{health.peak}%</span>
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}

/** One machine's flag for the desktop home's menu (#11): a dot when it needs attention. */
function MachineFlag(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { health } = useHealth(props.environmentId, props.label, props.providers);
  if (health.level === "ok") return null;
  return (
    <span className={`block size-2 rounded-full ring-2 ring-background ${DOT[health.level]}`} />
  );
}

/** A dot when any machine needs attention (only the first shows); nothing when all are fine. */
export function MachinesAttentionDot(props: { readonly className?: string }) {
  const machines = useMachines();
  return (
    <span aria-hidden className={`flex *:not-first:hidden ${props.className ?? ""}`}>
      {machines.map((machine) => (
        <MachineFlag key={machine.environmentId} {...machine} />
      ))}
    </span>
  );
}

/** Fleet fork: each machine under Machines in the sidebar: a dot (fine, near a limit, signed out) and its session use. */
export function SidebarMachineHealth() {
  const onHub = useFleetNav().length > 0;
  const machines = useMachines();
  const navigate = useNavigate();
  if (!onHub || machines.length === 0) return null;
  return (
    <div className="flex flex-col" aria-label="Machine usage and sign-in">
      {machines.map((machine) => (
        <SidebarMachine
          key={machine.environmentId}
          {...machine}
          onOpen={() => void navigate({ to: "/hub/$page", params: { page: "machines" } })}
        />
      ))}
    </div>
  );
}

function Meter(props: {
  readonly label: string;
  readonly used: number | null;
  readonly resetsAt: string | null;
}) {
  if (props.used === null) return null;
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-muted-foreground">{props.label}</span>
      <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted">
        <span
          className={`block h-full ${BAR(props.used)}`}
          style={{ width: `${Math.min(props.used, 100)}%` }}
        />
      </span>
      <span className="w-9 shrink-0 text-right tabular-nums">{props.used}%</span>
      {props.resetsAt ? (
        <span className="truncate text-muted-foreground">resets {when(props.resetsAt)}</span>
      ) : null}
    </div>
  );
}

function Account(props: { readonly account: AccountHealth }) {
  const { account } = props;
  return (
    <div className="flex flex-col gap-0.5 border-t pt-1">
      <div>
        <b className="font-medium">{account.name}</b>{" "}
        {account.signedIn === false ? (
          <span className="font-medium text-destructive">signed out</span>
        ) : account.signedIn ? (
          <span className="text-muted-foreground">
            signed in
            {account.email ? (
              <>
                {" as "}
                <span className="font-medium text-foreground">{account.email}</span>
              </>
            ) : null}
            {account.plan ? ` · ${account.plan}` : ""}
          </span>
        ) : (
          <span className="text-muted-foreground">login unknown</span>
        )}
      </div>
      <Meter label="Session" used={account.session} resetsAt={account.sessionResetsAt} />
      <Meter label="Weekly" used={account.weekly} resetsAt={account.weeklyResetsAt} />
    </div>
  );
}

const TONE: Record<StatusLine["tone"], string> = {
  ok: "text-muted-foreground",
  info: "text-foreground",
  warn: "font-medium text-warning",
  bad: "font-medium text-destructive",
};

function Line(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="w-20 shrink-0 text-muted-foreground">{props.label}</span>
      {props.children}
    </div>
  );
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The hub's updater state and who is working, polled; fast while something is in flight. */
function useFleetUpdates() {
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [chats, setChats] = useState<ReadonlyArray<HubChat> | null>(null);
  const [checkedAt, setCheckedAt] = useState(0);
  const [status, setStatus] = useState("");
  const reload = useRef<() => void>(() => {});

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the hub while the page is open
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const load = async () => {
      let next: Updates | null = null;
      try {
        const [u, s] = await Promise.all([
          fetch("/fleet/updates", { cache: "no-store" }).then((r) => r.json()),
          fetch("/fleet/status", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);
        if (stopped) return;
        next = parseUpdates(u);
        setUpdates(next);
        setChats(Array.isArray(s?.chats) ? s.chats : null);
        setCheckedAt(Date.now());
        setStatus(
          `Checked ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
        );
      } catch (error) {
        if (stopped) return;
        setStatus(`Couldn't reach the hub: ${errorText(error)}`);
      }
      timer = setTimeout(() => void load(), inFlight(next, Date.now()) ? 5000 : 20000);
    };
    reload.current = () => {
      clearTimeout(timer);
      void load();
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const post = async (path: string, body?: unknown) => {
    await settle(
      async () => {
        try {
          setUpdates(parseUpdates(await postHub(path, body)));
        } catch (error) {
          setStatus(`Didn't go through: ${errorText(error)}`);
        }
      },
      () => {
        reload.current();
      },
    );
  };

  return { updates, chats, status, post, now: checkedAt };
}

interface CardMachine {
  readonly key: string;
  readonly label: string;
  readonly environmentId: EnvironmentId | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly hub: UpdateMachine | null;
}

function UsageBlock(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { health, expiresAt, loginEndsAt } = useHealth(
    props.environmentId,
    props.label,
    props.providers,
  );
  return (
    <>
      {health.problems.length > 0 ? (
        <div className="font-medium text-destructive">{health.problems.join(" · ")}</div>
      ) : null}
      {health.accounts.map((account) => (
        <Account key={account.name} account={account} />
      ))}
      <div className="text-muted-foreground">
        Claude login runs out{" "}
        {loginEndsAt === null ? (
          "(unknown here)"
        ) : (
          <span className="text-foreground">
            {new Date(loginEndsAt).toLocaleDateString([], {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </span>
        )}
      </div>
      {expiresAt === null ? null : (
        <div className="text-muted-foreground">Your sign-in here ends {when(expiresAt)}</div>
      )}
    </>
  );
}

function LevelDot(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { health } = useHealth(props.environmentId, props.label, props.providers);
  return <span className={`size-2 shrink-0 rounded-full ${DOT[health.level]}`} />;
}

function MachineCard(props: {
  readonly machine: CardMachine;
  readonly updates: Updates | null;
  readonly chats: ReadonlyArray<HubChat> | null;
  readonly now: number;
  readonly onInstall: (names: ReadonlyArray<string>) => void;
}) {
  const { machine, updates, chats, now } = props;
  const hub = machine.hub;
  const asleep =
    hub !== null &&
    !awake(hub, now) &&
    !(updates && installing(updates, hub) && hub.phase === "installing");
  const busy = hub ? workingChats(chats, hub) : null;
  const badge =
    hub === null
      ? "No updater"
      : asleep
        ? `Asleep or off since ${dayTime(hub.seenAt)}`
        : busy === null
          ? "Can't see its chats"
          : busy.length
            ? `${busy.length} ${busy.length === 1 ? "chat" : "chats"} working`
            : "Idle";
  const rules = hub && updates && !asleep ? rulesLine(updates, hub) : null;
  const app = hub && updates && !asleep ? appLine(updates, hub, busy, now) : null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border p-3 text-xs">
      <div className="flex items-center gap-2">
        {machine.environmentId ? (
          <LevelDot
            environmentId={machine.environmentId}
            label={machine.label}
            providers={machine.providers}
          />
        ) : (
          <span className="size-2 shrink-0 rounded-full bg-muted-foreground/40" />
        )}
        <b className="truncate text-sm">{machine.label}</b>
        <span
          className={`ml-auto shrink-0 rounded-full border px-2 py-0.5 ${busy?.length ? "border-primary text-primary" : "text-muted-foreground"}`}
        >
          {badge}
        </span>
      </div>
      {machine.environmentId ? (
        <UsageBlock
          environmentId={machine.environmentId}
          label={machine.label}
          providers={machine.providers}
        />
      ) : (
        <div className="text-muted-foreground">Usage shows once this machine is linked here.</div>
      )}
      {rules || app ? (
        <div className="flex flex-col gap-1 border-t pt-1.5">
          {rules ? (
            <Line label="Agents' rules">
              <span className={TONE[rules.tone]}>{rules.text}</span>
            </Line>
          ) : null}
          {app ? (
            <Line label="T3 app">
              <span className={`${TONE[app.tone]} whitespace-pre-line`}>{app.text}</span>
              {app.offer && hub ? (
                <Button size="xs" variant="outline" onClick={() => props.onInstall([hub.machine])}>
                  Install now (restarts T3 there)
                </Button>
              ) : null}
            </Line>
          ) : null}
          {busy?.length ? (
            <Line label="Working">
              <span className="min-w-0 text-muted-foreground">
                {busy.map((chat) => chat.title ?? "Untitled").join(" · ")}
              </span>
            </Line>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Fleet fork: the hub's Machines page: usage, sign-in, rules and app version, one card each. */
export function MachinesPage() {
  const linked = useMachines();
  const { updates, chats, status, post, now } = useFleetUpdates();
  const [asking, setAsking] = useState(false);
  const hubMachines = updates ? Object.values(updates.machines) : [];
  const used = new Set<string>();
  const cards: CardMachine[] = linked.map((machine) => {
    const hub =
      hubMachines.find((m) => matchesEnvironment(m, machine.environmentId, machine.label)) ?? null;
    if (hub) used.add(hub.machine);
    return { key: machine.environmentId, ...machine, hub };
  });
  for (const hub of hubMachines)
    if (!used.has(hub.machine))
      cards.push({ key: hub.machine, label: hub.machine, environmentId: null, providers: [], hub });
  cards.sort((a, b) => a.label.localeCompare(b.label));
  const ready = updates ? readyToInstall(updates, chats, now) : [];
  const install = (names: ReadonlyArray<string>) =>
    void post("/fleet/updates/install", { machines: names });

  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-sm">
            {cards.length} {cards.length === 1 ? "machine" : "machines"}
          </span>
          <span className="flex-1" />
          {ready.length > 1 ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => install(ready.map((m) => m.machine))}
            >
              Install on all {ready.length} idle machines
            </Button>
          ) : null}
          <Button
            size="sm"
            disabled={asking || !updates}
            onClick={() => {
              setAsking(true);
              void post("/fleet/updates/request").finally(() => setAsking(false));
            }}
          >
            {asking ? "Asking…" : "Update all machines"}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          <b className="text-foreground">Update all machines</b>: agents get the newest rules and
          code within 2 minutes. Nothing restarts. <b className="text-foreground">Install</b>: puts
          the newest T3 app on one machine. T3 restarts there, so it's only offered on idle
          machines.
          {updates ? ` ${updateProgress(updates, now)}` : ""}
        </p>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((machine) => (
            <MachineCard
              key={machine.key}
              machine={machine}
              updates={updates}
              chats={chats}
              now={now}
              onInstall={install}
            />
          ))}
        </div>
        <p className="text-muted-foreground text-xs">{status}</p>
      </div>
    </div>
  );
}

/** POSTs to the hub and returns its JSON answer; a refusal throws with the hub's reason. */
async function postHub(path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(error.error ?? String(response.status));
  }
  return response.json();
}
