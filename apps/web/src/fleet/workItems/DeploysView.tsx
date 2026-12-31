import {
  CheckIcon,
  PackageCheckIcon,
  RocketIcon,
  ShieldAlertIcon,
  Undo2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import {
  type Deploy,
  type DeployGate,
  deployHeldBack,
  type DeployStatus,
  pressBatch,
  openDeploy,
  type ReleaseBatch,
  timeAgo,
  type WorkItem,
} from "./workItems";
import { useReleaseFlag } from "../releaseFlags";
import { Tip } from "../TipButton";
import { deployButtons, type DeployButtons } from "./deployButton";
import { readyToRelease } from "./liveState";
import { GO_AHEAD_FLAG, GoAheadBar, openGoAhead } from "./GoAhead";

/** The list's id for the Deploys entry, so it can be selected like an item. */
export const DEPLOYS_ID = "deploys";

/** Deploy next while a deploy runs, the reason beside a gray button, installs after done. */
const DEPLOY_NEXT_FLAG = "7d8fb1a9be75";
/** A release with nothing for Rigo to see ships without his press. */
const AUTO_LINE = "Shipped by itself: every item is plumbing, confirmed by the auditor.";

const STATUS_LABEL: Record<DeployStatus, string> = {
  requested: "asked for",
  queued: "goes next",
  running: "deploying",
  done: "live",
  failed: "failed",
  cancelled: "cancelled",
};
const STATUS_TONE: Record<DeployStatus, string> = {
  requested: "bg-warning/15 text-warning",
  queued: "bg-info/10 text-info",
  running: "bg-info/10 text-info",
  done: "bg-success/15 text-success",
  failed: "bg-destructive/15 text-destructive",
  cancelled: "bg-muted text-muted-foreground",
};

const clock = (iso: string) =>
  new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** One line for the list: what's going on with deploys in this chat. */
function deployLine(deploys: ReadonlyArray<Deploy>, now: Date): string {
  const open = openDeploy(deploys);
  if (open?.status === "running") return `Deploying · ${open.steps.at(-1)?.text ?? "started"}`;
  if (open) return `Asked for · ${open.urgency === "now" ? "now" : "when free"}`;
  const last = deploys.findLast((d) => d.status === "done" || d.status === "failed");
  if (!last?.finishedAt) return "No deploys yet";
  return `Last deploy ${timeAgo(last.finishedAt, now)}${last.status === "failed" ? " · failed" : ""}`;
}

const BATCH_TONE: Record<ReleaseBatch["status"], string> = {
  proposed: "bg-warning/15 text-warning",
  approved: "bg-success/15 text-success",
  declined: "bg-destructive/15 text-destructive",
  withdrawn: "bg-muted text-muted-foreground",
  used: "bg-muted text-muted-foreground",
  superseded: "bg-muted text-muted-foreground",
};
const BATCH_LABEL: Record<ReleaseBatch["status"], string> = {
  proposed: "waiting for you",
  approved: "approved",
  declined: "declined",
  withdrawn: "withdrawn",
  used: "deployed",
  superseded: "went out in a later batch",
};

/** #65: a release batch the dev thread proposed; nothing deploys until Rigo approves one. */
function BatchCard(props: {
  readonly batch: ReleaseBatch;
  readonly titles: ReadonlyMap<number, string>;
  readonly busy: boolean;
  readonly onDecide?: (batch: ReleaseBatch, decision: "approve" | "decline") => void;
}) {
  const { batch } = props;
  const notPassed = new Set(batch.notPassed);
  return (
    <li className="rounded-lg border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Batch #{batch.number}</span>
        <span className={cn("rounded-full px-1.5 text-2xs", BATCH_TONE[batch.status])}>
          {BATCH_LABEL[batch.status]}
          {batch.override ? " · override" : ""}
        </span>
        {batch.bypass ? (
          <span className="rounded-full bg-warning/15 px-1.5 text-2xs text-warning">
            deployed anyway
          </span>
        ) : null}
        <span className="text-muted-foreground">
          {batch.decidedAt ? clock(batch.decidedAt) : clock(batch.proposedAt)}
        </span>
        {batch.status === "proposed" && props.onDecide ? (
          <span className="ms-auto flex gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={props.busy}
              onClick={() => props.onDecide?.(batch, "decline")}
            >
              <XIcon /> Decline
            </Button>
            <Button
              size="xs"
              disabled={props.busy}
              onClick={() => props.onDecide?.(batch, "approve")}
            >
              <CheckIcon /> Approve
            </Button>
          </span>
        ) : null}
      </div>
      <p className="mt-1">{batch.summary}</p>
      {batch.bypass ? (
        <p className="mt-0.5 text-muted-foreground">
          Bypass: {batch.bypass.reason ?? "no reason given"}
          {batch.bypass.carried.length > 0
            ? ` · carries ${batch.bypass.carried.map((n) => `#${n}`).join(", ")} live with no flag`
            : ""}
        </p>
      ) : null}
      <ul className="mt-1 flex flex-col gap-0.5">
        {batch.items.map((n) => (
          <li key={n} className={cn(notPassed.has(n) && "text-destructive")}>
            #{n} {props.titles.get(n) ?? ""}
            {notPassed.has(n) ? " · not passed yet" : ""}
          </li>
        ))}
      </ul>
    </li>
  );
}

/** #89: what Deploy anyway sends: Rigo's optional reason and the unflaggable items he named. */
export interface DeployAnyway {
  readonly batch: string | null;
  readonly reason: string;
  readonly carry: ReadonlyArray<number>;
}

/**
 * #89: Deploy pressed while the batch carries unpassed work: list it and offer Deploy anyway, with
 * an optional reason. An unflaggable item (#69) ships live, so it needs its own named confirm.
 */
function DeployAnywayPanel(props: {
  readonly gate: DeployGate;
  readonly urgency: "wait" | "now";
  readonly titles: ReadonlyMap<number, string>;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (anyway: DeployAnyway) => void;
}) {
  const { gate } = props;
  const [reason, setReason] = useState("");
  const [carry, setCarry] = useState<ReadonlySet<number>>(new Set());
  const blockers = new Set(gate.blockers);
  const unpassed = gate.unpassed.filter((n) => !blockers.has(n));
  const ready = gate.blockers.every((n) => carry.has(n));
  const name = (n: number) => `#${n} ${props.titles.get(n) ?? ""}`.trim();
  return (
    <section
      role="dialog"
      aria-label="Deploy anyway"
      className="mt-3 rounded-lg border border-warning/60 bg-warning/5 px-3 py-2 text-xs"
    >
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <ShieldAlertIcon className="size-4 shrink-0 text-warning" />
        {gate.batchNumber !== null ? `Batch #${gate.batchNumber}` : "This deploy"} carries work that
        hasn't passed your checks
      </h3>
      {unpassed.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {unpassed.map((n) => (
            <li key={n}>{name(n)} · not passed yet</li>
          ))}
        </ul>
      ) : null}
      {gate.blockers.length > 0 ? (
        <div className="mt-1.5 flex flex-col gap-1">
          <p className="font-medium text-destructive">
            Can't sit behind a flag, so it ships live. It blocks until you name it:
          </p>
          {gate.blockers.map((n) => (
            <label key={n} className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={carry.has(n)}
                onChange={(event) => {
                  const next = new Set(carry);
                  if (event.target.checked) next.add(n);
                  else next.delete(n);
                  setCarry(next);
                }}
              />
              <span>Ship {name(n)} live anyway, with no flag</span>
            </label>
          ))}
        </div>
      ) : null}
      <input
        type="text"
        value={reason}
        maxLength={200}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Why (optional, one line)"
        aria-label="Why deploy anyway (optional)"
        className="mt-2 w-full rounded-md border bg-background px-2 py-1 text-sm"
      />
      <p className="mt-1 text-muted-foreground">
        One press approves the batch and asks for the deploy. It's logged on the batch and in each
        item's History as a bypass.
      </p>
      <div className="mt-2 flex flex-wrap justify-end gap-1.5">
        <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={props.busy || !ready}
          onClick={() =>
            props.onConfirm({ batch: gate.batch, reason: reason.trim(), carry: [...carry] })
          }
        >
          <ShieldAlertIcon /> Deploy anyway{props.urgency === "now" ? " now" : ""}
        </Button>
      </div>
    </section>
  );
}

/** What goes next while a deploy runs, with its Undo; or the button, and why it's gray. */
function DeployNextButtons(props: {
  readonly buttons: DeployButtons;
  readonly nextBatch: number | null;
  readonly busy: boolean;
  readonly onPress: (urgency: "wait" | "now") => void;
  readonly onUndo: () => void;
}) {
  const { buttons, busy } = props;
  const { open } = buttons;
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      {buttons.reason ? (
        <span id="deploy-reason" className="text-xs text-muted-foreground">
          {buttons.reason}
        </span>
      ) : null}
      {buttons.kind === "queued" ? (
        <>
          <span className="text-sm" role="status">
            {props.nextBatch === null ? "Your batch" : `Batch #${props.nextBatch}`} goes next
            {open ? `, when deploy #${open.number} ends` : ""}
          </span>
          <Button size="sm" variant="outline" disabled={busy} onClick={props.onUndo}>
            <Undo2Icon /> Undo
          </Button>
        </>
      ) : buttons.kind === "next" ? (
        <Tip tip="Approves the batch waiting below (or your passed items); it starts by itself when the running deploy ends">
          <Button
            size="sm"
            disabled={busy || !buttons.canPress}
            aria-describedby={buttons.reason ? "deploy-reason" : undefined}
            onClick={() => props.onPress("wait")}
          >
            <RocketIcon /> Deploy next
          </Button>
        </Tip>
      ) : buttons.kind === "asked" ? (
        buttons.canExpedite ? (
          <Tip tip="Hurry the deploy already asked for: the agent pauses at the next safe point">
            <Button size="sm" disabled={busy} onClick={() => props.onPress("now")}>
              <ZapIcon /> Expedite
            </Button>
          </Tip>
        ) : null
      ) : (
        <>
          <Tip tip="Approves the batch waiting below (or your passed items); the agent finishes what it's doing, then deploys it">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !buttons.canPress}
              aria-describedby={buttons.reason ? "deploy-reason" : undefined}
              onClick={() => props.onPress("wait")}
            >
              <RocketIcon /> Deploy when free
            </Button>
          </Tip>
          <Tip tip="Approves the batch waiting below (or your passed items); the agent pauses at the next safe point and deploys it">
            <Button
              size="sm"
              disabled={busy || !buttons.canPress}
              aria-describedby={buttons.reason ? "deploy-reason" : undefined}
              onClick={() => props.onPress("now")}
            >
              <ZapIcon /> Deploy now
            </Button>
          </Tip>
        </>
      )}
    </div>
  );
}

/** Pinned at the top of the list: time since the last deploy, one in progress, items waiting. */
export function DeploysRow(props: {
  readonly deploys: ReadonlyArray<Deploy>;
  readonly batches: ReadonlyArray<ReleaseBatch>;
  readonly items: ReadonlyArray<WorkItem>;
  /** Passed items no release carried, from the hub (null from an older hub). */
  readonly releaseReady?: ReadonlyArray<number> | null;
  /** One rolling release: passing is enough, so nothing here waits for an approval. */
  readonly oneRelease?: boolean;
  /** The lines under Deploys (the deploy going, what goes next); else the older one. */
  readonly lines?: ReadonlyArray<string> | undefined;
  readonly active: boolean;
  readonly now: Date;
  readonly onSelect: () => void;
}) {
  const waiting = readyToRelease(props.items, { releaseReady: props.releaseReady ?? null }).length;
  const running = openDeploy(props.deploys)?.status === "running";
  const toApprove = props.batches.filter((batch) => batch.status === "proposed").length;
  return (
    <button
      type="button"
      onClick={props.onSelect}
      aria-current={props.active}
      className={cn(
        "mb-2 flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-background px-2.5 py-2 text-left hover:border-foreground/25",
        props.active && "border-primary ring-1 ring-primary",
      )}
    >
      <RocketIcon className={cn("size-4 shrink-0 text-primary", running && "animate-pulse")} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Deploys</span>
        {(props.lines ?? [deployLine(props.deploys, props.now)]).map((line) => (
          <span
            key={line}
            className={cn(
              "block text-2xs text-muted-foreground",
              props.lines ? "leading-snug" : "truncate",
            )}
          >
            {line}
          </span>
        ))}
      </span>
      {toApprove > 0 && !props.oneRelease ? (
        <span className="rounded-full bg-destructive/15 px-1.5 text-2xs text-destructive">
          approve
        </span>
      ) : null}
      {waiting > 0 && props.lines === undefined ? (
        <span className="rounded-full bg-warning/15 px-1.5 text-2xs text-warning">
          {waiting} ready
        </span>
      ) : null}
    </button>
  );
}

/** The Deploys view: ask for one (when free, or now), follow it, and look back at past ones. */
export function DeploysView(props: {
  readonly deploys: ReadonlyArray<Deploy>;
  readonly batches: ReadonlyArray<ReleaseBatch>;
  readonly onDecide: (batchId: string, decision: "approve" | "decline") => Promise<void>;
  /** #68: Rigo's logged override: approves his passed items without a proposal. */
  readonly onOverride: (reason: string) => Promise<void>;
  readonly items: ReadonlyArray<WorkItem>;
  readonly now: Date;
  /** #89: what holds Deploy back; with anything in it, Deploy opens Deploy anyway instead. */
  readonly gate: DeployGate;
  /** The hub queues a press made while a deploy runs. */
  readonly deployNext: boolean;
  readonly onRequest: (
    urgency: "wait" | "now",
    anyway?: DeployAnyway,
    /** the batch the press is for (the newest one waiting here). */
    batch?: string,
  ) => Promise<void>;
  readonly onCancel: () => Promise<void>;
  readonly onOpenItem: (id: string) => void;
  /** Passed items no release carried, from the hub (null from an older hub). */
  readonly releaseReady?: ReadonlyArray<number> | null;
  /** answers the go-ahead a deploy is stopped on (the item's raised ask). */
  readonly onGoAhead?: (item: string, answer: "Approve" | "Decline") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [anywayFor, setAnywayFor] = useState<"wait" | "now" | null>(null);
  const open = openDeploy(props.deploys);
  const waiting = readyToRelease(props.items, { releaseReady: props.releaseReady ?? null });
  // The hub's own flag too: a hub without it refuses a press while a deploy runs.
  const nextOn = useReleaseFlag(DEPLOY_NEXT_FLAG) && props.deployNext;
  const goAhead =
    useReleaseFlag(GO_AHEAD_FLAG) && props.onGoAhead && open
      ? openGoAhead(open, props.items)
      : null;
  const buttons = deployButtons({
    deploys: props.deploys,
    gate: props.gate,
    waiting: waiting.length,
  });
  const { queued } = buttons;
  const past = props.deploys.filter((d) => d !== open && d !== queued).toReversed();
  const byNumber = new Map(props.items.map((item) => [item.number, item]));
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  const canExpedite = open?.status === "requested" && open.urgency === "wait";
  const heldBack = (nextOn ? buttons.canPress : open === null) && deployHeldBack(props.gate);
  // Held back: Deploy lists what hasn't passed and offers Deploy anyway (#89).
  // The press names the batch the hub's gate picked, so it can't land on an older one.
  const pressFor = pressBatch(props.gate, canExpedite);
  const press = (urgency: "wait" | "now") =>
    heldBack
      ? setAnywayFor(urgency)
      : run(() => props.onRequest(urgency, undefined, pressFor ?? undefined));
  const titles = new Map(props.items.map((item) => [item.number, item.title]));
  const pending = props.batches.filter((b) => b.status === "proposed" || b.status === "approved");
  const pastBatches = props.batches
    .filter((b) => !pending.includes(b))
    .toReversed()
    .slice(0, 5);
  const decide = (batch: ReleaseBatch, decision: "approve" | "decline") => {
    const unpassed = batch.notPassed.map((n) => `#${n}`).join(", ");
    if (
      decision === "approve" &&
      unpassed &&
      !window.confirm(`${unpassed} hasn't passed your checks. Approve the batch anyway?`)
    )
      return;
    run(() => props.onDecide(batch.id, decision));
  };
  const override = () => {
    const reason = window.prompt(
      "Override: approve a batch of your passed items without the dev thread's proposal. It's logged. Why?",
    );
    if (reason?.trim()) run(() => props.onOverride(reason.trim()));
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto rounded-xl border border-t-4 border-t-primary bg-background p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <RocketIcon className="size-5 text-primary" />
        <h2 className="flex-1 text-base font-semibold">Deploys</h2>
        {nextOn ? (
          <DeployNextButtons
            buttons={buttons}
            nextBatch={props.batches.find((b) => b.id === queued?.requestBatch)?.number ?? null}
            busy={busy}
            onPress={press}
            onUndo={() => run(props.onCancel)}
          />
        ) : (
          <>
            <Tip tip="Approves the batch waiting below (or your passed items); the agent finishes what it's doing, then deploys it">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || open !== null}
                onClick={() => press("wait")}
              >
                <RocketIcon /> Deploy when free
              </Button>
            </Tip>
            <Tip
              tip={
                canExpedite
                  ? "Hurry the deploy already asked for: the agent pauses at the next safe point"
                  : "Approves the batch waiting below (or your passed items); the agent pauses at the next safe point and deploys it"
              }
            >
              <Button
                size="sm"
                disabled={busy || (open !== null && !canExpedite)}
                onClick={() => press("now")}
              >
                <ZapIcon /> {canExpedite ? "Expedite" : "Deploy now"}
              </Button>
            </Tip>
          </>
        )}
      </div>

      {anywayFor !== null && heldBack ? (
        <DeployAnywayPanel
          gate={props.gate}
          urgency={anywayFor}
          titles={titles}
          busy={busy}
          onCancel={() => setAnywayFor(null)}
          onConfirm={(anyway) =>
            run(() => props.onRequest(anywayFor, anyway).then(() => setAnywayFor(null)))
          }
        />
      ) : null}

      <section className="mt-3">
        <div className="mb-1 flex items-center gap-1">
          <h3 className="flex flex-1 items-center gap-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            <PackageCheckIcon className="size-3.5" /> Release batches
          </h3>
          <Tip tip="For when the batch step can't run (the dev thread can't propose): approves your passed items, logged as an override">
            <Button
              size="xs"
              variant="ghost"
              disabled={busy || (nextOn ? waiting.length === 0 : open !== null)}
              onClick={override}
            >
              Override…
            </Button>
          </Tip>
          {nextOn && waiting.length === 0 ? (
            <span className="text-2xs text-muted-foreground">No passed items to override with</span>
          ) : null}
        </div>
        {pending.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Nothing to approve. The agent deploys only a batch you approve here.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pending.map((batch) => (
              <BatchCard
                key={batch.id}
                batch={batch}
                titles={titles}
                busy={busy}
                onDecide={decide}
              />
            ))}
          </ul>
        )}
        {pastBatches.length > 0 ? (
          <details className="mt-1.5 text-xs">
            <summary className="cursor-pointer text-muted-foreground">Earlier batches</summary>
            <ul className="mt-1.5 flex flex-col gap-2">
              {pastBatches.map((batch) => (
                <BatchCard key={batch.id} batch={batch} titles={titles} busy={busy} />
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      {open ? (
        <section className="mt-3 rounded-lg border px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">Deploy #{open.number}</span>
            <span className={cn("rounded-full px-1.5 text-2xs", STATUS_TONE[open.status])}>
              {STATUS_LABEL[open.status]}
            </span>
            <span className="text-xs text-muted-foreground">
              {open.urgency === "now" ? "now" : "when free"} · asked{" "}
              {timeAgo(open.requestedAt, props.now)}
            </span>
            {open.status === "requested" ? (
              <Button
                size="xs"
                variant="ghost"
                className="ms-auto"
                disabled={busy}
                onClick={() => run(props.onCancel)}
              >
                <XIcon /> Cancel
              </Button>
            ) : null}
          </div>
          {open.auto ? <p className="mt-1 text-xs text-muted-foreground">{AUTO_LINE}</p> : null}
          {open.steps.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Waiting for the agent to start
              {open.urgency === "now" ? " (it pauses at a safe point)" : ""}.
            </p>
          ) : (
            <ol className="mt-1.5 flex flex-col gap-0.5 text-xs">
              {open.steps.map((step) => (
                <li key={`${step.at}${step.text}`} className="flex gap-2">
                  <CheckIcon className="mt-0.5 size-3 shrink-0 text-success" />
                  <span className="flex-1">{step.text}</span>
                  <span className="text-muted-foreground">{clock(step.at)}</span>
                </li>
              ))}
            </ol>
          )}
          {goAhead ? (
            <GoAheadBar
              ask={goAhead}
              busy={busy}
              onAnswer={(answer) => run(() => props.onGoAhead!(goAhead.item.id, answer))}
            />
          ) : null}
        </section>
      ) : null}

      <section className="mt-3">
        <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Waiting to go out · {waiting.length}
        </h3>
        {waiting.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing done is waiting for production.</p>
        ) : (
          <ul className="flex flex-col gap-0.5 text-sm">
            {waiting.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => props.onOpenItem(item.id)}
                  className="cursor-pointer text-left hover:underline"
                >
                  <span className="text-muted-foreground">#{item.number}</span> {item.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-3">
        <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          History
        </h3>
        {past.length === 0 ? (
          <p className="text-xs text-muted-foreground">No deploys recorded yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {past.map((deploy) => (
              <li key={deploy.id} className="rounded-lg border px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">#{deploy.number}</span>
                  <span className={cn("rounded-full px-1.5 text-2xs", STATUS_TONE[deploy.status])}>
                    {STATUS_LABEL[deploy.status]}
                  </span>
                  <span className="text-muted-foreground">
                    {clock(deploy.finishedAt ?? deploy.requestedAt)}
                    {deploy.startedAt && deploy.finishedAt
                      ? ` · took ${Math.max(1, Math.round((Date.parse(deploy.finishedAt) - Date.parse(deploy.startedAt)) / 60_000))} min`
                      : ""}
                  </span>
                </div>
                {deploy.auto ? <p className="mt-1 text-muted-foreground">{AUTO_LINE}</p> : null}
                {deploy.summary ? <p className="mt-1">{deploy.summary}</p> : null}
                {nextOn
                  ? deploy.followUps.map(({ machine, installedAt }) => (
                      <p key={machine} className="mt-0.5 text-muted-foreground">
                        {installedAt
                          ? `${machine} installed ${clock(installedAt)}`
                          : `${machine} installs when its chat is idle`}
                      </p>
                    ))
                  : null}
                {deploy.items.length > 0 ? (
                  <p className="mt-1 text-muted-foreground">
                    {deploy.items
                      .map((n) => `#${n}${byNumber.get(n) ? ` ${byNumber.get(n)!.title}` : ""}`)
                      .join(" · ")}
                  </p>
                ) : null}
                {deploy.prs.map((pr) => (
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
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
