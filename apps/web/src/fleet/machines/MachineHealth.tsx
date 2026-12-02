import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { useNowAfter } from "../../hooks/useDeadline";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { useEnvironmentSessionState } from "../../state/session";
import { useFleetNav } from "../fleetNav";
import { type AccountHealth, type HealthLevel, machineHealth } from "./machineHealth";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

const DOT: Record<HealthLevel, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-red-500",
};

const BAR = (used: number) =>
  used >= 100 ? "bg-red-500" : used >= 80 ? "bg-amber-500" : "bg-sky-500";

function useMachines() {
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

function useHealth(environmentId: EnvironmentId, providers: ReadonlyArray<ServerProvider>) {
  const session = useEnvironmentSessionState(environmentId).data;
  const expiresAt = session?.expiresAt ? DateTime.toEpochMillis(session.expiresAt) : null;
  const now = useNowAfter(expiresAt);
  return { health: machineHealth(providers, expiresAt, now), expiresAt };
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
  const { health } = useHealth(props.environmentId, props.providers);
  const title = [
    props.label,
    ...health.accounts.map(
      (a) =>
        `${a.name}: ${a.signedIn === false ? "signed out" : `session ${a.session ?? "?"}%, weekly ${a.weekly ?? "?"}%`}`,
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
          <span className="text-muted-foreground">signed in</span>
        ) : (
          <span className="text-muted-foreground">login unknown</span>
        )}
      </div>
      <Meter label="Session" used={account.session} resetsAt={account.sessionResetsAt} />
      <Meter label="Weekly" used={account.weekly} resetsAt={account.weeklyResetsAt} />
    </div>
  );
}

function MachineCard(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { health, expiresAt } = useHealth(props.environmentId, props.providers);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border p-3 text-xs">
      <div className="flex items-center gap-2">
        <span className={`size-2 shrink-0 rounded-full ${DOT[health.level]}`} />
        <b className="truncate text-sm">{props.label}</b>
      </div>
      {health.problems.length > 0 ? (
        <div className="font-medium">{health.problems.join(" · ")}</div>
      ) : null}
      {health.accounts.map((account) => (
        <Account key={account.name} account={account} />
      ))}
      {expiresAt === null ? null : (
        <div className="text-muted-foreground">Your sign-in here ends {when(expiresAt)}</div>
      )}
    </div>
  );
}

/** Fleet fork: usage and sign-in per machine, above the hub's Machines page. */
export function MachineHealthPanel() {
  const machines = useMachines();
  if (machines.length === 0) return null;
  return (
    <section
      aria-label="Usage and logins"
      className="grid max-h-[45%] shrink-0 gap-2 overflow-y-auto border-b p-3 sm:grid-cols-2 xl:grid-cols-3"
    >
      {machines.map((machine) => (
        <MachineCard key={machine.environmentId} {...machine} />
      ))}
    </section>
  );
}
