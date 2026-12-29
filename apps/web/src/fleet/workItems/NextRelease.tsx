import {
  CheckIcon,
  PackageCheckIcon,
  PlusIcon,
  RocketIcon,
  ShieldAlertIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { useReleaseFlag } from "../releaseFlags";
import { RELEASE_SCREEN_FLAG } from "./releaseScreen";
import {
  type Deploy,
  type NextRelease,
  openDeploy,
  type ReleaseBatch,
  releaseLabel,
  timeAgo,
  type WorkItem,
} from "./workItems";

/** What a press sends: the number and items on screen, so the hub can refuse a list that changed. */
export interface ReleasePress {
  readonly release: number;
  readonly items: ReadonlyArray<number>;
  readonly anyway?: { readonly reason: string | null; readonly carry: ReadonlyArray<number> };
}

const names = (numbers: ReadonlyArray<number>) => {
  const all = numbers.map((n) => `#${n}`);
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : (all[0] ?? "");
};

/** Whether Deploy can be pressed on the Next release, its label, and the reason when it can't. */
function pressState(
  next: NextRelease,
  deploys: ReadonlyArray<Deploy>,
  batches: ReadonlyArray<ReleaseBatch>,
): {
  readonly label: "Deploy" | "Deploy next";
  readonly canPress: boolean;
  /** Only work he can ship anyway, by naming it, is in the way. */
  readonly canAnyway: boolean;
  readonly reason: string | null;
} {
  const open = openDeploy(deploys);
  const queued = deploys.findLast((deploy) => deploy.status === "queued");
  const label = open?.status === "running" ? "Deploy next" : "Deploy";
  const no = (reason: string, canAnyway = false) =>
    ({ label, canPress: false, canAnyway, reason }) as const;
  if (queued) return no(`${releaseLabel(queued, batches).name} already goes next`);
  if (open?.status === "requested")
    return no(`${releaseLabel(open, batches).name} is about to start; press once it is running`);
  if (next.blocked.length > 0)
    return no(
      next.blocked.map((entry) => `#${entry.item} ${entry.why}`).join("; "),
      next.blocked.every((entry) => entry.carry),
    );
  if (next.items.length === 0) return no("Nothing has passed yet");
  return { label, canPress: true, canAnyway: false, reason: null };
}

const STATUS: Record<Deploy["status"], { readonly label: string; readonly tone: string }> = {
  requested: { label: "starting", tone: "bg-warning/15 text-warning" },
  queued: { label: "goes next", tone: "bg-info/10 text-info" },
  running: { label: "deploying", tone: "bg-info/10 text-info" },
  done: { label: "live", tone: "bg-success/15 text-success" },
  failed: { label: "failed", tone: "bg-destructive/15 text-destructive" },
  cancelled: { label: "stopped", tone: "bg-muted text-muted-foreground" },
};

const clock = (iso: string) =>
  new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function Heading(props: { readonly children: ReactNode }) {
  return (
    <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
      {props.children}
    </h3>
  );
}

/** Naming the work that would ship with no Pass: each one ticked, then one press. */
function AnywayPanel(props: {
  readonly next: NextRelease;
  readonly titleOf: (n: number) => string;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (anyway: NonNullable<ReleasePress["anyway"]>) => void;
}) {
  const [reason, setReason] = useState("");
  const [carry, setCarry] = useState<ReadonlySet<number>>(new Set());
  const blocked = props.next.blocked.map((entry) => entry.item);
  return (
    <section
      role="dialog"
      aria-label="Deploy anyway"
      className="mt-2 rounded-lg border border-warning/60 bg-warning/5 px-3 py-2 text-sm"
    >
      <p className="font-medium">These ship live with it. Tick each one to go ahead:</p>
      {props.next.blocked.map((entry) => (
        <label key={entry.item} className="mt-1.5 flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={carry.has(entry.item)}
            onChange={(event) => {
              const ticked = new Set(carry);
              if (event.target.checked) ticked.add(entry.item);
              else ticked.delete(entry.item);
              setCarry(ticked);
            }}
          />
          <span>
            {props.titleOf(entry.item)} <span className="text-muted-foreground">({entry.why})</span>
          </span>
        </label>
      ))}
      <input
        type="text"
        value={reason}
        maxLength={200}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Why (optional, one line)"
        aria-label="Why deploy anyway (optional)"
        className="mt-2 w-full rounded-md border bg-background px-2 py-1 text-sm"
      />
      <div className="mt-2 flex flex-wrap justify-end gap-1.5">
        <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={props.busy || !blocked.every((n) => carry.has(n))}
          onClick={() => props.onConfirm({ reason: reason.trim() || null, carry: blocked })}
        >
          <ShieldAlertIcon /> Deploy anyway
        </Button>
      </div>
    </section>
  );
}

/** A release pressed and not live yet: starting, deploying, or going next. */
function GoingCard(props: {
  readonly deploy: Deploy;
  readonly batches: ReadonlyArray<ReleaseBatch>;
  readonly titleOf: (n: number) => string;
  readonly now: Date;
  readonly busy: boolean;
  readonly onUndo: () => void;
}) {
  const { deploy } = props;
  const { name, batch } = releaseLabel(deploy, props.batches);
  const items = deploy.items.length > 0 ? deploy.items : (batch?.items ?? []);
  return (
    <section aria-label={name} className="mt-3 rounded-lg border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{name}</span>
        <span className={cn("rounded-full px-1.5 text-2xs", STATUS[deploy.status].tone)}>
          {STATUS[deploy.status].label}
        </span>
        <span className="text-xs text-muted-foreground">
          you pressed Deploy {timeAgo(deploy.requestedAt, props.now)}
        </span>
        {deploy.status === "running" ? null : (
          <Button
            size="sm"
            variant="outline"
            className="ms-auto"
            disabled={props.busy}
            onClick={props.onUndo}
          >
            <Undo2Icon /> Undo
          </Button>
        )}
      </div>
      <ul className="mt-1 flex flex-col gap-0.5">
        {items.map((n) => (
          <li key={n}>{props.titleOf(n)}</li>
        ))}
      </ul>
      {deploy.steps.length > 0 ? (
        <ol className="mt-1.5 flex flex-col gap-0.5 text-xs">
          {deploy.steps.map((step) => (
            <li key={`${step.at}${step.text}`} className="flex gap-2">
              <CheckIcon className="mt-0.5 size-3 shrink-0 text-success" />
              <span className="flex-1">{step.text}</span>
              <span className="text-muted-foreground">{clock(step.at)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** The Deploys view with one rolling release: the next one on top, the one going, then history. */
export function NextReleaseView(props: {
  readonly next: NextRelease;
  readonly deploys: ReadonlyArray<Deploy>;
  readonly batches: ReadonlyArray<ReleaseBatch>;
  readonly items: ReadonlyArray<WorkItem>;
  readonly now: Date;
  readonly onPress: (press: ReleasePress) => Promise<void>;
  readonly onUndo: () => Promise<void>;
  readonly onLeaveOut: (item: number) => Promise<void>;
  readonly onPutBack: (item: number) => Promise<void>;
  /** Puts in an item that passed before this flow was on. */
  readonly onAdd: (item: number) => Promise<void>;
  /** Takes back a release from before this view, so its items join the next one. */
  readonly onMoveToNext: (batch: string) => Promise<void>;
  readonly onOpenItem: (id: string) => void;
}) {
  const { next, deploys, batches } = props;
  const oneScreen = useReleaseFlag(RELEASE_SCREEN_FLAG);
  const [busy, setBusy] = useState(false);
  const [anyway, setAnyway] = useState(false);
  const byNumber = new Map(props.items.map((item) => [item.number, item]));
  const titleOf = (n: number) => `#${n} ${byNumber.get(n)?.title ?? ""}`.trim();
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  const state = pressState(next, deploys, batches);
  const nothingYet = next.items.length === 0 && next.blocked.length === 0;
  const free = !openDeploy(deploys) || openDeploy(deploys)?.status === "running";
  const queued = deploys.findLast((deploy) => deploy.status === "queued") ?? null;
  const going = [openDeploy(deploys), queued].filter((deploy) => deploy !== null);
  const past = deploys.filter((deploy) => !going.includes(deploy)).toReversed();
  const shipped = new Set(deploys.map((deploy) => releaseLabel(deploy, batches).batch?.id));
  const older = next.older.flatMap((entry) => {
    const batch = batches.find((b) => b.id === entry.id);
    return batch ? [{ ...entry, batch }] : [];
  });
  const never = batches
    .filter((b) => !shipped.has(b.id) && !next.older.some((entry) => entry.id === b.id))
    .toReversed();
  const row = (n: number, action: ReactNode) => {
    const item = byNumber.get(n);
    return (
      <li key={n} className="flex items-start gap-2 py-0.5">
        <button
          type="button"
          disabled={!item}
          onClick={() => item && props.onOpenItem(item.id)}
          className="min-w-0 flex-1 cursor-pointer text-left hover:underline"
        >
          {titleOf(n)}
        </button>
        {action}
      </li>
    );
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto rounded-xl border border-t-4 border-t-primary bg-background p-3.5">
      <div className="flex items-center gap-2">
        <RocketIcon className="size-5 text-primary" />
        <h2 className="text-base font-semibold">Deploys</h2>
      </div>

      <section
        aria-label="Next release"
        className="mt-3 rounded-lg border border-primary/40 px-3 py-2.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <PackageCheckIcon className="size-4 text-primary" />
          <h3 className="flex-1 text-sm font-semibold">Next: Release {next.number}</h3>
          {oneScreen && nothingYet ? null : (
            <Button
              disabled={busy || !state.canPress}
              aria-describedby={state.reason ? "release-reason" : undefined}
              onClick={() => run(() => props.onPress({ release: next.number, items: next.items }))}
            >
              <RocketIcon /> {state.label}
            </Button>
          )}
        </div>
        {oneScreen && nothingYet ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing waiting to go out. Items join here once they pass your checks.
          </p>
        ) : state.reason ? (
          <p className="mt-1 text-sm text-muted-foreground">
            <span id="release-reason">{state.reason}.</span>
            {state.canAnyway && !anyway ? (
              <Button
                size="xs"
                variant="ghost"
                className="ms-1"
                disabled={busy}
                onClick={() => setAnyway(true)}
              >
                Deploy anyway…
              </Button>
            ) : null}
          </p>
        ) : null}
        {anyway && state.canAnyway ? (
          <AnywayPanel
            // A list that changed starts the ticks over.
            key={next.blocked.map((entry) => entry.item).join()}
            next={next}
            titleOf={titleOf}
            busy={busy}
            onCancel={() => setAnyway(false)}
            onConfirm={(confirmed) =>
              run(() =>
                props
                  .onPress({ release: next.number, items: next.items, anyway: confirmed })
                  .then(() => setAnyway(false)),
              )
            }
          />
        ) : null}
        {next.items.length > 0 ? (
          <ul className="mt-2 text-sm">
            {next.items.map((n) =>
              row(
                n,
                byNumber.get(n)?.flagged === true && !byNumber.get(n)?.unflaggable ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Leave out #${n}`}
                    onClick={() => run(() => props.onLeaveOut(n))}
                  >
                    <XIcon /> Leave out
                  </Button>
                ) : null,
              ),
            )}
          </ul>
        ) : null}
        {next.later.length > 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {names(next.later)} go in the release after this one: this one is full.
          </p>
        ) : null}
        {next.out.length > 0 ? (
          <div className="mt-2 border-t pt-2">
            <Heading>You left out</Heading>
            <ul className="text-sm text-muted-foreground">
              {next.out.map((n) =>
                row(
                  n,
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Put back #${n}`}
                    onClick={() => run(() => props.onPutBack(n))}
                  >
                    <Undo2Icon /> Put back
                  </Button>,
                ),
              )}
            </ul>
          </div>
        ) : null}
        {next.earlier.length > 0 ? (
          <details className="mt-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              {next.earlier.length} passed earlier, not in this release
            </summary>
            <ul className="mt-1 text-sm">
              {next.earlier.map((n) =>
                row(
                  n,
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Add #${n}`}
                    onClick={() => run(() => props.onAdd(n))}
                  >
                    <PlusIcon /> Add
                  </Button>,
                ),
              )}
            </ul>
          </details>
        ) : null}
      </section>

      {older.map(({ id, unpassed, blockers, batch }) => {
        const waits = [...new Set([...unpassed, ...blockers])];
        return (
          <section key={id} className="mt-3 rounded-lg border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="flex-1 font-semibold">
                Release {batch.number}{" "}
                <span className="text-xs font-normal text-muted-foreground">proposed earlier</span>
              </h3>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => run(() => props.onMoveToNext(id))}
              >
                Move to next release
              </Button>
              <Button
                size="sm"
                disabled={busy || waits.length > 0 || !free || queued !== null}
                onClick={() =>
                  run(() => props.onPress({ release: batch.number, items: batch.items }))
                }
              >
                <RocketIcon /> {state.label}
              </Button>
            </div>
            {waits.length > 0 ? (
              <p className="mt-1 text-muted-foreground">
                {names(waits)} {waits.length === 1 ? "hasn't" : "haven't"} passed yet.
              </p>
            ) : null}
            <ul className="mt-1">{batch.items.map((n) => row(n, null))}</ul>
          </section>
        );
      })}

      {going.map((deploy) => (
        <GoingCard
          key={deploy.id}
          deploy={deploy}
          batches={batches}
          titleOf={titleOf}
          now={props.now}
          // Undo takes back the queued one first, so only that one offers it.
          busy={busy || (deploy !== queued && queued !== null)}
          onUndo={() => run(props.onUndo)}
        />
      ))}

      <section className="mt-4">
        <Heading>History</Heading>
        {past.length === 0 ? (
          <p className="text-xs text-muted-foreground">No releases yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {past.map((deploy) => {
              const label = releaseLabel(deploy, batches);
              const items = deploy.items.length > 0 ? deploy.items : (label.batch?.items ?? []);
              return (
                <li key={deploy.id} className="rounded-lg border px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{label.name}</span>
                    {label.was ? (
                      <span className="text-muted-foreground">was {label.was}</span>
                    ) : null}
                    <span
                      className={cn("rounded-full px-1.5 text-2xs", STATUS[deploy.status].tone)}
                    >
                      {STATUS[deploy.status].label}
                    </span>
                    <span className="text-muted-foreground">
                      {clock(deploy.finishedAt ?? deploy.requestedAt)}
                    </span>
                  </div>
                  {deploy.cancelReason ? (
                    <p className="mt-1">Stopped: {deploy.cancelReason}</p>
                  ) : null}
                  {deploy.summary ? <p className="mt-1">{deploy.summary}</p> : null}
                  {oneScreen ? (
                    <HistoryDetails
                      items={items.map(titleOf)}
                      bypass={
                        label.batch?.bypass
                          ? (label.batch.bypass.reason ?? "no reason given")
                          : null
                      }
                      followUps={deploy.followUps}
                      prs={deploy.prs}
                    />
                  ) : null}
                  {oneScreen ? null : label.batch?.bypass ? (
                    <p className="mt-0.5 text-muted-foreground">
                      You deployed it anyway: {label.batch.bypass.reason ?? "no reason given"}
                    </p>
                  ) : null}
                  {oneScreen
                    ? null
                    : deploy.followUps.map(({ machine, installedAt }) => (
                        <p key={machine} className="mt-0.5 text-muted-foreground">
                          {installedAt
                            ? `${machine} installed ${clock(installedAt)}`
                            : `${machine} installs when its chat is idle`}
                        </p>
                      ))}
                  {oneScreen ? null : (
                    <ul className="mt-1 text-muted-foreground">
                      {items.map((n) => (
                        <li key={n}>{titleOf(n)}</li>
                      ))}
                    </ul>
                  )}
                  {(oneScreen ? [] : deploy.prs).map((pr) => (
                    <a
                      key={pr}
                      href={pr}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 block truncate text-primary hover:underline"
                    >
                      {pr}
                    </a>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
        {never.length > 0 ? (
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer text-muted-foreground">Never deployed</summary>
            <ul className="mt-1 flex flex-col gap-0.5">
              {never.map((batch) => (
                <li key={batch.id}>
                  Release {batch.number} · {names(batch.items)} · {batch.summary}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>
    </div>
  );
}

/** A past release in one plain line; what went in, machines and links fold under it. */
function HistoryDetails(props: {
  readonly items: ReadonlyArray<string>;
  readonly bypass: string | null;
  readonly followUps: Deploy["followUps"];
  readonly prs: ReadonlyArray<string>;
}) {
  const installed = props.followUps.filter((entry) => entry.installedAt).length;
  const parts = [
    `${props.items.length} item${props.items.length === 1 ? "" : "s"}`,
    props.followUps.length > 0
      ? `${installed} of ${props.followUps.length} machines installed after`
      : null,
    props.bypass ? "deployed anyway" : null,
  ].filter(Boolean);
  return (
    <details className="mt-1 text-muted-foreground">
      <summary className="cursor-pointer">{parts.join(" · ")}</summary>
      <ul className="mt-1">
        {props.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {props.bypass ? <p className="mt-0.5">You deployed it anyway: {props.bypass}</p> : null}
      {props.followUps.map(({ machine, installedAt }) => (
        <p key={machine} className="mt-0.5">
          {installedAt
            ? `${machine} installed ${clock(installedAt)}`
            : `${machine} installs when its chat is idle`}
        </p>
      ))}
      {props.prs.map((pr) => (
        <a
          key={pr}
          href={pr}
          target="_blank"
          rel="noreferrer"
          className="mt-0.5 block truncate text-primary hover:underline"
        >
          {pr}
        </a>
      ))}
    </details>
  );
}
