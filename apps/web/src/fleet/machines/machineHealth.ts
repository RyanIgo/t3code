import type { ServerProvider } from "@t3tools/contracts";

/** Fleet fork: one machine's coding accounts at a glance: signed in, how much of each limit is used. */
export interface AccountHealth {
  readonly name: string;
  readonly signedIn: boolean | null;
  /** Which login: the account's email when the provider reports it, and its plan. */
  readonly email: string | null;
  readonly plan: string | null;
  readonly session: number | null;
  readonly weekly: number | null;
  readonly sessionResetsAt: string | null;
  readonly weeklyResetsAt: string | null;
}

export type HealthLevel = "ok" | "warn" | "bad";

export interface MachineHealth {
  readonly accounts: ReadonlyArray<AccountHealth>;
  /** The highest session use across accounts, for the one bar in the sidebar. */
  readonly peak: number | null;
  readonly level: HealthLevel;
  readonly problems: ReadonlyArray<string>;
}

const WARN_PERCENT = 80;
const FULL_PERCENT = 100;
const WARN_EXPIRY_MS = 3 * 24 * 60 * 60 * 1000;
const WARN_LOGIN_MS = 7 * 24 * 60 * 60 * 1000;

const nameOf = (provider: ServerProvider) =>
  provider.displayName?.trim() ||
  String(provider.driver).replace(/^./, (first) => first.toUpperCase());

function windowOf(provider: ServerProvider, kind: "session" | "weekly") {
  const windows = (provider.usageLimits?.windows ?? []).filter(
    (window) => window.kind === kind && !window.modelIds?.length,
  );
  return windows.reduce<(typeof windows)[number] | null>(
    (top, window) => (top === null || window.usedPercent > top.usedPercent ? window : top),
    null,
  );
}

function accountHealth(provider: ServerProvider): AccountHealth {
  const session = windowOf(provider, "session");
  const weekly = windowOf(provider, "weekly");
  return {
    name: nameOf(provider),
    signedIn:
      provider.auth.status === "authenticated"
        ? true
        : provider.auth.status === "unauthenticated"
          ? false
          : null,
    email: provider.auth.email ?? null,
    plan: provider.auth.label ?? provider.auth.type ?? null,
    session: session ? Math.round(session.usedPercent) : null,
    weekly: weekly ? Math.round(weekly.usedPercent) : null,
    sessionResetsAt: session?.resetsAt ?? null,
    weeklyResetsAt: weekly?.resetsAt ?? null,
  };
}

/**
 * Enabled, installed accounts only. Bad: an account is signed out, a limit is used up, or this
 * browser's sign-in to the machine has lapsed. Warn: a limit is at 80% or more, or the sign-in
 * ends within three days. The machine's Claude login (when its updater can read the date) warns
 * seven days out and is bad once it has passed.
 */
export function machineHealth(
  providers: ReadonlyArray<ServerProvider>,
  sessionExpiresAt: number | null,
  now: number,
  claudeLoginEndsAt: number | null = null,
): MachineHealth {
  const accounts = providers
    .filter((provider) => provider.enabled && provider.installed)
    .map(accountHealth);
  const problems: string[] = [];
  let level: HealthLevel = "ok";
  const raise = (to: HealthLevel, problem: string) => {
    problems.push(problem);
    if (to === "bad" || level === "ok") level = to;
  };
  for (const account of accounts) {
    if (account.signedIn === false) raise("bad", `${account.name} is signed out`);
    for (const [label, used] of [
      ["session", account.session],
      ["weekly", account.weekly],
    ] as const) {
      if (used === null) continue;
      if (used >= FULL_PERCENT) raise("bad", `${account.name} ${label} limit used up`);
      else if (used >= WARN_PERCENT) raise("warn", `${account.name} ${label} at ${used}%`);
    }
  }
  if (sessionExpiresAt !== null) {
    const left = sessionExpiresAt - now;
    if (left <= 0) raise("bad", "Your sign-in to this machine has ended");
    else if (left <= WARN_EXPIRY_MS)
      raise("warn", `Your sign-in to this machine ends in ${Math.ceil(left / 86_400_000)} day(s)`);
  }
  if (claudeLoginEndsAt !== null) {
    const left = claudeLoginEndsAt - now;
    if (left <= 0) raise("bad", "Claude login has run out: sign in again there");
    else if (left <= WARN_LOGIN_MS)
      raise("warn", `Claude login runs out in ${Math.ceil(left / 86_400_000)} day(s)`);
  }
  const sessions = accounts.flatMap((account) =>
    account.session === null ? [] : [account.session],
  );
  return {
    accounts,
    peak: sessions.length > 0 ? Math.max(...sessions) : null,
    level,
    problems,
  };
}
