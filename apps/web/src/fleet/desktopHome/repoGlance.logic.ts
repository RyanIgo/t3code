import {
  type Deploy,
  type ItemComment,
  type ItemsMeta,
  openAgentAsks,
  openComments,
  type NextRelease,
  openDeploy,
  releaseLabel,
  type ReleaseBatch,
  stalledMinutes,
  type WorkItem,
} from "../workItems/workItems";
import { awake, installing, type UpdateMachine, type Updates } from "../machines/machineUpdates";

/**
 * Fleet fork: the agents-first repo page's rules, kept pure so they can be tested. What an
 * agent's card says at a glance (what needs Rigo, alerts, helpers, counts), what its pop-up lists,
 * and the deploy box: from the agent chat's Work Items and the hub's updater, nothing invented.
 */

export type GlanceKind = "question" | "item" | "alert" | "helper" | "finished";

export interface GlanceRow {
  readonly key: string;
  readonly kind: GlanceKind;
  /** The Work Item's number; null for a question on Agent asks or a deploy alert. */
  readonly number: number | null;
  readonly title: string;
  readonly detail: string | null;
  /** When it last moved (a check-in, the question), for the row's time. */
  readonly at: string | null;
  readonly item: WorkItem | null;
  /** A question for Rigo: on Agent asks, or the item's first open one. */
  readonly question: ItemComment | null;
  /** A helper still waiting on someone (Rigo's marks, another item) rather than building. */
  readonly waiting?: boolean;
}

export interface ItemCounts {
  readonly agent: number;
  readonly test: number;
  readonly waiting: number;
  readonly new: number;
  readonly parked: number;
  readonly done: number;
}

export interface AgentGlance {
  readonly needsYou: ReadonlyArray<GlanceRow>;
  readonly alerts: ReadonlyArray<GlanceRow>;
  readonly helpers: ReadonlyArray<GlanceRow>;
  readonly finished: ReadonlyArray<GlanceRow>;
  readonly counts: ItemCounts;
  /** Open items (not done, not stashed). */
  readonly open: number;
  /** The item it's building now, newest check-in first: "#12 Repo page". */
  readonly onNow: string | null;
  /** The newest check-in on any of its items. */
  readonly lastCheckIn: string | null;
}

/** Finished items stay listed this long after their merge. */
const FINISHED_MS = 24 * 60 * 60_000;
const FINISHED_SHOWN = 5;

/** A question still waiting on Rigo (not answered, withdrawn or with the dev thread). */
const openQuestionOf = (item: WorkItem): ItemComment | undefined =>
  openComments(item).find((comment) => comment.kind === "question");

const newestFirst = (a: GlanceRow, b: GlanceRow) => (b.at ?? "").localeCompare(a.at ?? "");

/** Why an item needs Rigo, in its own words: the block, its question, a check, or its next step. */
export function needReason(item: WorkItem): string {
  if (item.block) return item.block.text;
  const question = openQuestionOf(item);
  if (question) return question.text;
  if (item.summary.toTest > 0)
    return `${item.summary.toTest} ${item.summary.toTest === 1 ? "check" : "checks"} to test`;
  return item.forYou.next ?? "Your move";
}

export function agentGlance(
  items: ReadonlyArray<WorkItem>,
  meta: Pick<ItemsMeta, "asks" | "deploys" | "deployGate"> & Partial<Pick<ItemsMeta, "batches">>,
  now: Date,
): AgentGlance {
  const live = items.filter((item) => !item.stashed && !item.general);
  const open = live.filter((item) => item.status !== "done");
  const row = (kind: GlanceKind, item: WorkItem, detail: string | null, at: string | null) => ({
    key: `${kind}:${item.id}`,
    kind,
    number: item.number,
    title: item.title,
    detail,
    at,
    item,
    question: openQuestionOf(item) ?? null,
  });

  const asks: GlanceRow[] = openAgentAsks(meta.asks).map((question) => ({
    key: `question:${question.id}`,
    kind: "question",
    number: null,
    title: question.text,
    detail: question.options.length > 0 ? question.options.join(" · ") : null,
    at: question.at || null,
    item: meta.asks,
    question,
  }));
  const needsYou = [
    ...asks,
    ...open
      .filter((item) => item.summary.needsYou)
      .map((item) => row("item", item, needReason(item), item.block?.at ?? item.updatedAt)),
  ];

  const alerts: GlanceRow[] = [];
  for (const item of open) {
    const audit = item.summary.audit;
    if (audit === "disputed" || audit === "reopened")
      alerts.push(
        row(
          "alert",
          item,
          audit === "disputed"
            ? "The auditor disputed its check; back with the helper"
            : "Reopened after its check",
          item.check?.at ?? item.updatedAt,
        ),
      );
    const quiet = stalledMinutes(item, now);
    if (quiet !== null)
      alerts.push(row("alert", item, `Quiet for ${quiet} min after the hub woke it`, null));
  }
  const blockers = meta.deployGate.blockers;
  if (blockers.length > 0)
    alerts.push({
      key: "alert:blockers",
      kind: "alert",
      number: null,
      title: `${blockers.map((n) => `#${n}`).join(", ")} ${blockers.length === 1 ? "holds" : "hold"} back every release`,
      detail: `No release flag: each holds every release until it passes or is reverted`,
      at: null,
      item: null,
      question: null,
    });
  const lastDeploy = meta.deploys.at(-1);
  if (lastDeploy?.status === "failed")
    alerts.push({
      key: `alert:deploy:${lastDeploy.id}`,
      kind: "alert",
      number: null,
      title: `${releaseLabel(lastDeploy, meta.batches ?? []).name} failed`,
      detail: lastDeploy.steps.at(-1)?.text ?? lastDeploy.summary,
      at: lastDeploy.finishedAt,
      item: null,
      question: null,
    });

  const helpers = open
    .filter((item) => item.helper !== null)
    .map((item) => ({
      ...row("helper", item, item.progress?.text ?? null, item.progress?.at ?? item.helper!.since),
      waiting: item.status === "waiting" || item.summary.needsYou,
    }))
    .toSorted(newestFirst);

  const finished = live
    .filter(
      (item) =>
        item.progress?.stage === "merged" &&
        now.getTime() - Date.parse(item.progress.at) < FINISHED_MS &&
        (item.status === "test" || item.status === "done"),
    )
    .map((item) => row("finished", item, item.progress?.text ?? null, item.progress?.at ?? null))
    .toSorted(newestFirst)
    .slice(0, FINISHED_SHOWN);

  const building = open
    .filter((item) => item.progress?.stage === "building" || item.progress?.stage === "helper")
    .toSorted((a, b) => (b.progress?.at ?? "").localeCompare(a.progress?.at ?? ""));
  const checkIns = live.flatMap((item) => (item.progress ? [item.progress.at] : []));

  return {
    needsYou: needsYou.toSorted(newestFirst),
    alerts,
    helpers,
    finished,
    counts: {
      agent: open.filter((item) => item.status === "agent").length,
      test: open.filter((item) => item.status === "test").length,
      waiting: open.filter((item) => item.status === "waiting").length,
      new: open.filter((item) => item.status === "added" || item.status === "sorted").length,
      parked: open.filter((item) => item.status === "parked").length,
      done: live.filter((item) => item.status === "done").length,
    },
    open: open.length,
    onNow: building[0] ? `#${building[0].number} ${building[0].title}` : null,
    lastCheckIn: checkIns.length > 0 ? checkIns.toSorted().at(-1)! : null,
  };
}

export interface DeployGlance {
  /** A deploy asked for or running. */
  readonly open: Deploy | null;
  /** Newest first, at most `shown`. */
  readonly recent: ReadonlyArray<Deploy>;
  /** Batches waiting on Rigo's approval. */
  readonly toApprove: ReadonlyArray<ReleaseBatch>;
  /** Approved and not yet deployed. */
  readonly approved: ReadonlyArray<ReleaseBatch>;
  /** Items with no release flag that hold every batch (#69). */
  readonly blockers: ReadonlyArray<number>;
  readonly batchOf: (deploy: Deploy) => ReleaseBatch | null;
  readonly nameOf: (deploy: Deploy) => string;
  /** The rolling releases with something in them. */
  readonly next: ReadonlyArray<NextRelease>;
}

/** The deploys and batches of the repo's agent chats, together (a chat keeps its own). */
export function deployGlance(
  metas: ReadonlyArray<Pick<ItemsMeta, "deploys" | "batches" | "deployGate" | "nextRelease">>,
  shown = 4,
): DeployGlance {
  const deploys = metas
    .flatMap((meta) => meta.deploys)
    .toSorted((a, b) => (a.startedAt ?? a.requestedAt).localeCompare(b.startedAt ?? b.requestedAt));
  const batches = metas.flatMap((meta) => meta.batches);
  return {
    open: openDeploy(deploys),
    recent: deploys
      .filter((deploy) => !["requested", "queued", "running"].includes(deploy.status))
      .toReversed()
      .slice(0, shown),
    toApprove: batches.filter((batch) => batch.status === "proposed"),
    approved: batches.filter((batch) => batch.status === "approved"),
    blockers: [...new Set(metas.flatMap((meta) => meta.deployGate.blockers))].toSorted(
      (a, b) => a - b,
    ),
    batchOf: (deploy) => batches.find((batch) => batch.deploy === deploy.id) ?? null,
    nameOf: (deploy) => releaseLabel(deploy, batches).name,
    next: metas.flatMap((meta) =>
      meta.nextRelease && meta.nextRelease.items.length > 0 ? [meta.nextRelease] : [],
    ),
  };
}

export type MachineTone = "ok" | "busy" | "behind" | "off";
export interface MachineState {
  readonly machine: string;
  readonly tone: MachineTone;
  readonly text: string;
}

/** Each machine's app, from the hub's updater: current, installing, behind or not reporting. */
export function machineStates(updates: Updates | null, now: number): ReadonlyArray<MachineState> {
  if (!updates) return [];
  const state = (m: UpdateMachine): MachineState => {
    if (installing(updates, m))
      return { machine: m.machine, tone: "busy", text: "Installing the new version" };
    if (!awake(m, now)) return { machine: m.machine, tone: "off", text: "Not reporting" };
    if (m.clientBehind) return { machine: m.machine, tone: "behind", text: "New version ready" };
    if ((m.behind ?? 0) > 0)
      return { machine: m.machine, tone: "behind", text: "Agents' rules behind" };
    return { machine: m.machine, tone: "ok", text: "Current" };
  };
  return Object.values(updates.machines)
    .map(state)
    .toSorted((a, b) => a.machine.localeCompare(b.machine));
}

/** What the other chats are, counted, leaving out a kind with none. */
export function otherChatsLine(other: number, support: number): string {
  const parts = [
    other > 0 ? `${other} chat${other === 1 ? "" : "s"} with no agent role` : null,
    support > 0 ? `${support} support chat${support === 1 ? "" : "s"}` : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? `${parts.join(" · ")}. Open to set a role.` : "None yet";
}
