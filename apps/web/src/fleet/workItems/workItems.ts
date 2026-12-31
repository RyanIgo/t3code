import { type ActivityLog, parseActivity } from "./activity";
import type { FlagStage } from "../releaseFlags";
import { isOpenComment, testedIds } from "../../../../../fleet/hub/leanRules.mjs";

/**
 * Fleet fork: Work Items, a chat's structured bugs, fixes and features, each with its own
 * comment thread (stored on the hub, fleet/hub/workItems.mjs). Pure parsing and helpers here.
 */
export const ITEM_TYPES = [
  { id: "bug", label: "Bug" },
  { id: "fix", label: "Fix" },
  { id: "feature", label: "Feature" },
] as const;
export type ItemType = (typeof ITEM_TYPES)[number]["id"];

const ITEM_STEPS = [
  { id: "added", label: "Added" },
  { id: "sorted", label: "Sorted" },
  { id: "agent", label: "Agent" },
  { id: "test", label: "Test" },
  { id: "done", label: "Done" },
] as const;
export type ItemStatus = (typeof ITEM_STEPS)[number]["id"] | "waiting" | "parked";
const STATUS_IDS: ReadonlyArray<ItemStatus> = [
  "added",
  "sorted",
  "agent",
  "test",
  "waiting",
  "parked",
  "done",
];

/** Whose move an item is (#7), derived on the hub (fleet/hub/workItems.mjs itemMove). */
export type ItemMove = "you" | "agent" | "waiting" | "parked" | "new" | "done";
const MOVE_IDS: ReadonlyArray<ItemMove> = ["you", "agent", "waiting", "parked", "new", "done"];

/**
 * The statuses Rigo picks from (#7), as whose move it is. Waiting and Parked need a reason.
 * "Your move" puts the item at Test: its checks count again even after a hand-back.
 */
export const STATUS_CHOICES: ReadonlyArray<{
  readonly status: ItemStatus;
  readonly label: string;
  readonly hint: string;
  readonly needsReason: boolean;
  readonly placeholder: string;
}> = [
  {
    status: "test",
    label: "Waiting on you",
    hint: "Something for you to test, decide or answer",
    needsReason: false,
    placeholder: "Optional note",
  },
  {
    status: "agent",
    label: "Agent working",
    hint: "Back to the agent; your open checks are parked",
    needsReason: false,
    placeholder: "Optional: what the agent should do next",
  },
  {
    status: "waiting",
    label: "Waiting on someone else",
    hint: "Folds away from Now with who or what it waits on",
    needsReason: true,
    placeholder: "Who or what is it waiting on?",
  },
  {
    status: "parked",
    label: "Parked",
    hint: "Set aside on purpose; folds away from Now",
    needsReason: true,
    placeholder: "When should it be picked up?",
  },
  {
    status: "done",
    label: "Done",
    hint: "Nothing left to do",
    needsReason: false,
    placeholder: "Optional note",
  },
];

/** The short label of whose move it is, for a status chip; Rigo's move is said by pillLabel. */
const MOVE_LABEL: Record<ItemMove, string> = {
  you: "Waiting on you",
  agent: "Agent working",
  waiting: "Waiting",
  parked: "Parked",
  new: "New",
  done: "Done",
};

/**
 * The pill's label: whose move in plain words (#61: Rigo's move is "Ready to test" while a check
 * is untested, else "Waiting on you"), or "Won't do" for an item closed that way.
 */
export function pillLabel(move: ItemMove, wontDo?: string | null, toTest = 0): string {
  if (move === "done" && wontDo) return "Won't do";
  if (move === "you" && toTest > 0) return "Ready to test";
  return MOVE_LABEL[move];
}

/**
 * #61: For you's "What you do next" when the agent hasn't set one: what is waiting (a check to
 * test, a question to answer), else that nothing is; null when the item needs nothing said.
 */
export function nextFallback(item: {
  readonly summary: Pick<ItemSummary, "toTest" | "questions" | "blocked" | "needsYou">;
  readonly forYou: { readonly missing: boolean };
  readonly reviews?: number | undefined;
}): string | null {
  const { toTest, questions, blocked } = item.summary;
  const marks = item.summary.needsYou ? (item.reviews ?? 0) : 0;
  if (toTest > 0) return toTest === 1 ? "Test the check below" : `Test the ${toTest} checks below`;
  if (questions > 1) return `Answer the agent's ${questions} questions`;
  if (questions > 0 || blocked === "question") return "Answer the agent's question";
  if (blocked === "approval") return "Approve or decline what the agent asked";
  if (blocked) return "Read what the agent raised";
  // Pages waiting for his marks make the item his (the hub's rule, behind its flag).
  if (marks > 0)
    return marks === 1 ? "Mark the page the agent sent" : `Mark the ${marks} pages the agent sent`;
  return item.forYou.missing
    ? "Nothing is waiting on you; the agent hasn't said what's next."
    : null;
}

/** One-tap endings for a ticket's "how it ended" (#7); free text works too. */
export const TICKET_ENDINGS: ReadonlyArray<string> = ["Fixed", "Answered", "Won't do", "Duplicate"];

/** What still waits on Rigo in an item, for a list row's meta line; null when nothing does. */
export function openWork(summary: ItemSummary): string | null {
  const parts: string[] = [];
  if (summary.toTest > 0)
    parts.push(`${summary.toTest} check${summary.toTest === 1 ? "" : "s"} open`);
  if (summary.questions > 0)
    parts.push(`${summary.questions} question${summary.questions === 1 ? "" : "s"}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * #7: the item list as it will be once the hub takes a status change made here, so the tap shows
 * at once (the hub's answer replaces it a moment later; a refusal puts the old list back). Mirrors
 * fleet/hub/workItems.mjs `status`: Rigo's Test is his move, Done can carry a Won't do reason,
 * Waiting and Parked carry theirs. Null for any other change, or an item not in the list.
 */
export function optimisticItems(
  items: ReadonlyArray<WorkItem>,
  body: Readonly<Record<string, unknown>>,
  at: string,
): ReadonlyArray<WorkItem> | null {
  if (body.op !== "status" || typeof body.item !== "string") return null;
  const status = STATUS_IDS.find((id) => id === body.status);
  const index = items.findIndex((item) => item.id === body.item);
  const item = items[index];
  if (status === undefined || item === undefined) return null;
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : null;
  const held = status === "waiting" || status === "parked";
  const open = status !== "done" && !held;
  const move: ItemMove =
    status === "done"
      ? "done"
      : held
        ? status
        : status === "test"
          ? "you"
          : status === "agent"
            ? "agent"
            : "new";
  const next: WorkItem = {
    ...item,
    status,
    updatedAt: at,
    summary: {
      ...item.summary,
      move,
      needsYou: move === "you" || (open && status !== "agent" && item.summary.needsYou),
      hold: held ? reason : null,
      wontDo: status === "done" && body.outcome === "wontdo" ? reason : null,
    },
  };
  return items.map((entry, position) => (position === index ? next : entry));
}

/** The status choice that matches an item now, so the picker can mark it. */
export function currentChoice(status: ItemStatus, move: ItemMove): ItemStatus | null {
  if (status === "waiting" || status === "parked" || status === "done") return status;
  if (move === "you") return "test";
  if (move === "agent") return "agent";
  return null;
}

export type CommentKind =
  | "note"
  | "shot"
  | "voice"
  | "test"
  | "question"
  | "interpretation"
  | "result"
  | "decided"
  | "proof";

/** a rung of the testing ladder an agent proved: code tests, an end-to-end run, a live check. */
export type ProofLevel = "code" | "e2e" | "live";

/** What Rigo meant a reply as. Feedback is a training note for the agent; older entries have none. */
export type ReplyType = "answer" | "feedback" | "other";

export interface ItemComment {
  readonly id: string;
  readonly kind: CommentKind;
  readonly by: string;
  readonly at: string;
  readonly text: string;
  readonly images: ReadonlyArray<string>;
  /** test: what passing looks like */
  readonly pass: string | null;
  /** test: the one sentence that leads a review, what Rigo is judging */
  readonly judge?: string | null;
  /** test: what the preview can't show for this review (a chat on another machine) */
  readonly cantShow?: string | null;
  /** test (#82): the commit it checks and the preview it runs on; null on cards before #82. */
  readonly build: string | null;
  readonly preview: string | null;
  /** test: when the tool opened the link and saw the expected text, or why it didn't. */
  readonly checkedAt?: string | null;
  readonly unchecked?: string | null;
  /** test: its link is the live app (checked after the deploy), not a preview. */
  readonly live?: boolean;
  /** test (#8): whether it can be checked on the phone; null when the agent didn't say. */
  readonly where: "phone" | "computer" | null;
  /** question: the choices, and the answer once given */
  readonly options: ReadonlyArray<string>;
  /** question: what each choice does, the agent's pick, and what the answer changes */
  readonly choices?: ReadonlyArray<{ readonly label: string; readonly does: string | null }>;
  readonly rec?: string | null;
  readonly changes?: string | null;
  /** test, question: why it's needed, its background in a few lines, and about how many minutes */
  readonly why?: string | null;
  readonly background?: ReadonlyArray<string>;
  readonly minutes?: number | null;
  readonly answer: { readonly text: string; readonly by: string; readonly at?: string } | null;
  /** result: which test, and how it went */
  readonly testId: string | null;
  readonly outcome: "pass" | "fail" | null;
  /** test: when the agent took it back (struck through, not counted), and why */
  readonly withdrawnAt: string | null;
  readonly withdrawReason: string | null;
  /** proof : which rung it proves, and the command and its output when given. */
  readonly level?: ProofLevel | null;
  readonly result?: string | null;
  /** decided (#75): where Rigo made the decision, when known */
  readonly source?: string | null;
  /** question (#74): a helper's question still with its dev thread (not escalated to Rigo) */
  readonly withDev?: boolean;
  /** question: Rigo put it off ("Skip / decide later"); not a decision, it stays open (#75). */
  readonly skipped?: boolean;
  /** A mockup or sheet Rigo marks (the hub's review card), still open or marked; read as a note. */
  readonly review?: {
    readonly kind: "mockup" | "sheet";
    readonly link: string;
    readonly marked: boolean;
  };
  /** Rigo's reply type (note, shot, voice); null on untyped and older entries. */
  readonly reply?: ReplyType | null;
  /** test: earlier wordings, oldest first, when the agent replaced the card */
  readonly history: ReadonlyArray<{
    readonly at: string;
    readonly text: string;
    readonly pass: string | null;
  }>;
}

export interface ItemSummary {
  readonly tests: number;
  readonly toTest: number;
  readonly failed: number;
  readonly questions: number;
  readonly needsYou: boolean;
  /** What the agent raised to Rigo and he hasn't answered yet. */
  readonly blocked: BlockKind | null;
  /** Whose move it is (#7); older hubs leave it out and it is derived here. */
  readonly move: ItemMove;
  /** Waiting or Parked: the reason given. */
  readonly hold: string | null;
  /** Closed as "Won't do" (#7): the reason; null when open or plain Done. */
  readonly wontDo: string | null;
  /** #91: where a plumbing item's agent check stands (the hub's auditState). */
  readonly audit: AuditState | null;
}

/** #91: ui passes by Rigo's test card; plumbing by an agent check, which the auditor looks at afterwards. */
export type ItemKind = "ui" | "plumbing";
export type AuditState = "checked" | "held" | "confirmed" | "disputed" | "reopened";
/** #91: why an item has no release flag: named unflaggable, Rigo's switch, or made before flags. */
export type FlagOff = "unflaggable" | "rigo" | "legacy";
export interface AgentCheck {
  readonly what: string;
  readonly result: string;
  readonly build: string;
  readonly at: string;
  /** The auditor's word on it, once given. */
  readonly audit: { readonly outcome: "confirmed" | "disputed"; readonly text: string } | null;
}

/** #91: the card's one line on how a plumbing item passes, or null for a ui item. */
export function auditLine(item: Pick<WorkItem, "kind" | "check" | "summary">): string | null {
  if (item.kind !== "plumbing") return null;
  const check = item.check;
  switch (item.summary.audit) {
    case "checked":
      return `Passed: checked by the agent at ${check?.build ?? "?"}; the auditor looks at it afterwards. Comment to reopen it. The check: ${check?.what ?? ""}`;
    case "held":
      return `Checked by the agent at ${check?.build ?? "?"}. It passes once what is still open on it is settled. The check: ${check?.what ?? ""}`;
    case "confirmed":
      return `Passed, auditor-confirmed: ${check?.audit?.text ?? ""}. Comment to reopen it.`;
    case "disputed":
      return `The auditor disputed the agent check: ${check?.audit?.text ?? ""}`;
    case "reopened":
      return "Reopened: the agent checks it again.";
    default:
      return "Plumbing: passes by an agent check, which the auditor looks at too; no card for you.";
  }
}

export interface ItemFlag {
  /** The release flag in release-flags.json this work ships behind. */
  readonly name: string | null;
  /** The stage Rigo approved; the code catches up with the next deploy. */
  readonly approved: FlagStage;
}

export type BlockKind = "stuck" | "approval" | "question" | "issue";
export interface ItemBlock {
  readonly kind: BlockKind;
  readonly text: string;
  readonly at: string;
}
export type ProgressStage = "planned" | "helper" | "building" | "merged";
export interface ItemProgress {
  readonly stage: ProgressStage;
  readonly text: string;
  readonly at: string;
}

/**
 * #9: the short box at the top of an item card: the agent's answer to Rigo's latest note (or its
 * latest reply after it), and what he does next. `stale` when he wrote after the agent set it;
 * `missing` when an open item has none.
 */
export interface ForYou {
  readonly answer: string | null;
  readonly answerFrom: "agent" | "note" | null;
  readonly next: string | null;
  /** What was asked and where it stands, in the agent's plain words; null until it writes them. */
  readonly asked?: string | null;
  readonly stands?: string | null;
  readonly at: string | null;
  readonly stale: boolean;
  readonly missing: boolean;
}

export interface WorkItem {
  readonly id: string;
  readonly number: number;
  /** #90: the chat's pinned Agent asks entry (questions not about one item), not a real item. */
  readonly general: boolean;
  readonly type: ItemType;
  readonly title: string;
  readonly details: string | null;
  readonly area: string | null;
  readonly link: string | null;
  readonly right: string | null;
  readonly images: ReadonlyArray<string>;
  readonly urgent: boolean;
  readonly pinned: boolean;
  readonly stashed: boolean;
  readonly flag: ItemFlag | null;
  /** Rigo's switch: build this behind its release flag (the default, #69), or ship it as is. */
  readonly flagged: boolean;
  /** #69: why the dev thread says this can't sit behind a flag; it blocks every release batch. */
  readonly unflaggable: string | null;
  /** #69: its merge was reverted from the dev branch, so it no longer holds a batch back. */
  readonly reverted: boolean;
  /** #91: why it has no release flag (null: behind its flag). */
  readonly flagOff: FlagOff | null;
  /** #91: ui (Rigo's card) or plumbing (agent check). */
  readonly kind: ItemKind;
  /** #91: the dev thread's recorded check on a plumbing item. */
  readonly check: AgentCheck | null;
  /** Later mode: when Rigo handed this item's saved feedback over (until the agent reads it). */
  readonly handedAt: string | null;
  /** When a deploy took this item's work to production (#26); null while it's only on dev. */
  readonly deployedAt: string | null;
  /** Rigo's latest change, when the agent last read his changes, and when he read its replies. */
  readonly lastHumanAt: string | null;
  readonly pickedUpAt: string | null;
  /** #68: when the hub woke the dev thread about this item's quiet helper. */
  readonly stallWokeAt: string | null;
  readonly rigoSeenAt: string | null;
  readonly forYou: ForYou;
  /** The agent's latest report of where it is with this item. */
  readonly progress: ItemProgress | null;
  /** #85: the helper chat building this item (from its check-ins); a failed card goes back to it. */
  readonly helper: { readonly thread: string; readonly since: string } | null;
  /** Raised to Rigo by the agent or a helper, until he answers on the item. */
  readonly block: ItemBlock | null;
  /** Rigo's changes the agent hasn't read yet, oldest first ("failed: …", "note: …"). */
  readonly unread: ReadonlyArray<string>;
  readonly status: ItemStatus;
  readonly updatedAt: string;
  readonly comments: ReadonlyArray<ItemComment>;
  /** Rigo's Feedback on what it asked, from each question's own history. */
  readonly feedback?: ReadonlyArray<{ readonly at: string; readonly text: string }>;
  /**
   * A finished item read from the lean list comes without its history; this many comments
   * were left out (it loads them when opened). Absent when the item came whole.
   */
  readonly hiddenComments?: number;
  /** Of those, the agent's posts Rigo hasn't seen (the row's reply count). */
  readonly hiddenReplies?: number;
  readonly summary: ItemSummary;
  /** Its newest check passed (a passed test card, or a plumbing item's agent check); older hubs omit it. */
  readonly passed?: boolean;
  /** Mockups and sheets still waiting for Rigo's marks. */
  readonly reviews?: number;
  /** When Rigo last sent it back to the agent ("Back to agent" or a failed card). */
  readonly handedBackAt?: string | null;
  /** Every helper chat it names: its helper(s) and a helper hand-off's progress line. */
  readonly helperThreads?: ReadonlyArray<string>;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const strOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
const num = (value: unknown): number => (typeof value === "number" ? value : 0);
const oneOf = <T extends string>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const KINDS: ReadonlyArray<CommentKind> = [
  "note",
  "shot",
  "voice",
  "test",
  "question",
  "interpretation",
  "result",
  "decided",
  "proof",
];

function parseComment(raw: unknown): ItemComment | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry.id !== "string") return null;
  const answer = entry.answer as Record<string, unknown> | null | undefined;
  return {
    id: entry.id,
    kind: oneOf(entry.kind, KINDS, "note"),
    by: str(entry.by),
    at: str(entry.at),
    text: str(entry.text),
    images: strings(entry.images),
    pass: strOrNull(entry.pass),
    judge: strOrNull(entry.judge),
    cantShow: strOrNull(entry.cantShow),
    build: strOrNull(entry.build),
    preview: strOrNull(entry.preview),
    checkedAt: strOrNull((entry.check as Record<string, unknown> | null | undefined)?.at),
    unchecked: strOrNull(entry.unchecked),
    live: entry.kind === "test" && entry.type === "post-release",
    where: entry.where === "phone" || entry.where === "computer" ? entry.where : null,
    options: strings(entry.options),
    choices: Array.isArray(entry.choices)
      ? entry.choices.flatMap((raw: unknown) => {
          const choice = raw as Record<string, unknown> | null;
          return choice && typeof choice.label === "string"
            ? [{ label: choice.label, does: strOrNull(choice.does) }]
            : [];
        })
      : [],
    rec: strOrNull(entry.rec),
    changes: strOrNull(entry.changes),
    why: strOrNull(entry.why),
    background: strings(entry.background),
    minutes: typeof entry.minutes === "number" ? entry.minutes : null,
    answer:
      answer && typeof answer.text === "string"
        ? { text: answer.text, by: str(answer.by), at: str(answer.at) }
        : null,
    testId: strOrNull(entry.testId),
    outcome: entry.outcome === "pass" || entry.outcome === "fail" ? entry.outcome : null,
    withdrawnAt: strOrNull(entry.withdrawnAt),
    ...(entry.kind === "review" && typeof entry.link === "string" && !entry.withdrawnAt
      ? {
          review: {
            kind: entry.review === "sheet" ? ("sheet" as const) : ("mockup" as const),
            link: entry.link,
            marked: Boolean(entry.doneAt),
          },
        }
      : {}),
    withdrawReason: strOrNull(entry.withdrawReason),
    source: strOrNull(entry.source),
    level:
      entry.kind === "proof"
        ? oneOf<ProofLevel>(entry.level, ["code", "e2e", "live"], "code")
        : null,
    result: strOrNull(entry.result),
    withDev: Boolean(entry.routed) && !entry.escalatedAt,
    skipped: Boolean(entry.skipped),
    reply: oneOf<ReplyType | "">(entry.reply, ["answer", "feedback", "other"], "") || null,
    history: Array.isArray(entry.history)
      ? entry.history.flatMap((raw: unknown) => {
          const old = raw as Record<string, unknown> | null;
          return old && typeof old.text === "string"
            ? [{ at: str(old.at), text: old.text, pass: strOrNull(old.pass) }]
            : [];
        })
      : [],
  };
}

function parseFlag(raw: unknown): ItemFlag | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object") return null;
  return {
    name: strOrNull(entry.name),
    approved: oneOf(entry.approved, ["dev", "me", "everyone"], "dev"),
  };
}

/**
 * How the chat's agent works the list. Hands-on: it does each item itself, in the chat.
 * Realtime: it plans, hands items to background helpers and stays free for Rigo's next note.
 * Later: Rigo's feedback is saved and nothing is sent (no tokens) until he hands it over, or the
 * daily pickup does.
 */
export type WorkMode = "handson" | "realtime" | "later";
const WORK_MODES: ReadonlyArray<WorkMode> = ["handson", "realtime", "later"];
const OLD_MODES: Record<string, WorkMode> = {
  interactive: "handson",
  async: "realtime",
  queue: "later",
};

/** #67: also the chat's log of who did what (`activity`). */
/** Where an auditor's finding stands with the agent it was sent to. */
export type FindingState = "with-agent" | "answered" | "sent-back";
export interface AgentFinding {
  readonly id: string;
  readonly severity: string;
  readonly claim: string;
  readonly evidence: string;
  readonly origin: string;
  readonly at: string;
  readonly state: FindingState;
  /** What the agent answered, and why the auditor last sent it back. */
  readonly reply: { readonly outcome: string; readonly text: string } | null;
  readonly sentBack: string | null;
}

const FINDING_STATES = ["with-agent", "answered", "sent-back"] as const;

function parseFinding(value: unknown): AgentFinding | null {
  const entry = (value ?? {}) as Record<string, unknown>;
  const reply = (entry.reply ?? null) as Record<string, unknown> | null;
  const back = (entry.sentBack ?? null) as Record<string, unknown> | null;
  if (!str(entry.id) || !str(entry.claim)) return null;
  return {
    id: str(entry.id),
    severity: str(entry.severity),
    claim: str(entry.claim),
    evidence: str(entry.evidence),
    origin: str(entry.origin),
    at: str(entry.at),
    state: oneOf(entry.state, FINDING_STATES, "with-agent"),
    reply: reply ? { outcome: str(reply.outcome), text: str(reply.text) } : null,
    sentBack: back ? strOrNull(back.text) : null,
  };
}

export interface ItemsMeta extends ActivityLog {
  readonly mode: WorkMode;
  /** The hub's version of Rigo's latest change, and the latest one the agent has read. */
  readonly humanVersion: number;
  readonly agentSeen: number;
  /** Later's daily pickup, "HH:MM" in Rigo's local time, and when it last ran. */
  readonly laterTime: string;
  readonly lastPickupAt: string | null;
  /** The latest change a window (or the hub) already told the agent about. */
  readonly toldVersion: number;
  /** The chat's machine collects the hub's wakes, so the hub tells the agent, not this window. */
  readonly hubWakes: boolean;
  /** This chat's deploys, oldest first (#26). */
  readonly deploys: ReadonlyArray<Deploy>;
  /** Release batches the dev thread proposed and Rigo approved or declined (#65). */
  readonly batches: ReadonlyArray<ReleaseBatch>;
  /** #89: what holds Deploy back, from the hub; non-empty lists offer "Deploy anyway". */
  readonly deployGate: DeployGate;
  /** The hub queues a Deploy press made while a deploy runs (its flag is on). */
  readonly deployNext: boolean;
  /** The rolling next release; null from a hub without it. */
  readonly nextRelease?: NextRelease | null;
  /** #90: the pinned Agent asks entry, once an agent has filed a question there. */
  readonly asks: WorkItem | null;
  /** The auditor's open findings this chat's agent has to answer; none from an older hub. */
  readonly findings?: ReadonlyArray<AgentFinding>;
  /** Passed items no release carried yet, from the hub; null from an older hub. */
  readonly releaseReady?: ReadonlyArray<number> | null;
  /** What is really running for the items now; null from an older hub. */
  readonly runs?: LiveRuns | null;
  /** The hub's one line when this chat's items moved to another chat, whose items these are. */
  readonly notice?: string | null;
}

/** A chat's run as the machines report it. */
export type RunState = "working" | "waiting" | "idle" | "done";
export interface LiveRun {
  readonly run: RunState;
  /** When it last ran (or changed). */
  readonly at: string | null;
}
/** The chat's own run and each open item's helper chats', by thread id (fleet/hub/itemRuns.mjs). */
export interface LiveRuns {
  readonly chat: LiveRun | null;
  readonly threads: Readonly<Record<string, LiveRun>>;
}

const RUN_STATES: ReadonlyArray<RunState> = ["working", "waiting", "idle", "done"];

function parseRun(raw: unknown): LiveRun | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object" || !RUN_STATES.includes(entry.run as RunState))
    return null;
  return { run: entry.run as RunState, at: strOrNull(entry.at) };
}

function parseRuns(raw: unknown): LiveRuns | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object") return null;
  const threads: Record<string, LiveRun> = {};
  for (const [id, value] of Object.entries((entry.threads ?? {}) as Record<string, unknown>)) {
    const run = parseRun(value);
    if (run) threads[id] = run;
  }
  return { chat: parseRun(entry.chat), threads };
}

/**
 * #89: the batch Deploy would approve or use, its items that haven't passed, and the unflaggable
 * unpassed items (#69) that would ship live with it (each needs its own confirm to carry).
 */
export interface DeployGate {
  readonly batch: string | null;
  readonly batchNumber: number | null;
  readonly unpassed: ReadonlyArray<number>;
  readonly blockers: ReadonlyArray<number>;
}

function parseDeployGate(raw: unknown): DeployGate {
  const entry = (raw ?? {}) as Record<string, unknown>;
  return {
    batch: strOrNull(entry.batch),
    batchNumber: typeof entry.batchNumber === "number" ? entry.batchNumber : null,
    unpassed: numbers(entry.unpassed),
    blockers: numbers(entry.blockers),
  };
}

/** #89: Deploy is held back (unpassed items in the batch, or an unflaggable item). */
export const deployHeldBack = (gate: DeployGate): boolean =>
  gate.unpassed.length > 0 || gate.blockers.length > 0;

export type BatchStatus =
  | "proposed"
  | "approved"
  | "declined"
  | "withdrawn"
  | "used"
  // its items all went out in a later batch; closed by the hub.
  | "superseded";
export interface ReleaseBatch {
  readonly id: string;
  readonly number: number;
  readonly status: BatchStatus;
  readonly summary: string;
  readonly items: ReadonlyArray<number>;
  /** Items in the batch that haven't passed Rigo's checks. */
  readonly notPassed: ReadonlyArray<number>;
  readonly proposedAt: string;
  /** The chat's thread id, or "rigo" when his Deploy press recorded it. */
  readonly proposedBy: string;
  readonly decidedAt: string | null;
  readonly decidedBy: string | null;
  readonly deploy: string | null;
  readonly usedAt: string | null;
  /** #68: Rigo approved it with the override, skipping the proposal. */
  readonly override: boolean;
  /** #89: Rigo pressed Deploy anyway: the unpassed items it ships, the unflaggable ones carried. */
  readonly bypass: BatchBypass | null;
}
interface BatchBypass {
  readonly at: string;
  readonly reason: string | null;
  readonly unpassed: ReadonlyArray<number>;
  readonly carried: ReadonlyArray<number>;
}

const numbers = (value: unknown): ReadonlyArray<number> =>
  Array.isArray(value) ? value.filter((n): n is number => typeof n === "number") : [];

function parseBatch(raw: unknown): ReleaseBatch | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry.id !== "string") return null;
  return {
    id: entry.id,
    number: num(entry.number),
    status: oneOf<BatchStatus>(
      entry.status,
      ["proposed", "approved", "declined", "withdrawn", "used", "superseded"],
      "proposed",
    ),
    summary: str(entry.summary),
    items: numbers(entry.items),
    notPassed: numbers(entry.notPassed),
    proposedAt: str(entry.proposedAt),
    proposedBy: str(entry.proposedBy),
    decidedAt: strOrNull(entry.decidedAt),
    decidedBy: strOrNull(entry.decidedBy),
    deploy: strOrNull(entry.deploy),
    usedAt: strOrNull(entry.usedAt),
    override: entry.override === true,
    bypass: parseBypass(entry.bypass),
  };
}

function parseBypass(raw: unknown): BatchBypass | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object") return null;
  return {
    at: str(entry.at),
    reason: strOrNull(entry.reason),
    unpassed: numbers(entry.unpassed),
    carried: numbers(entry.carried),
  };
}

export type DeployStatus =
  | "requested"
  // pressed while another deploy ran: starts by itself when that one ends.
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "cancelled";
export interface Deploy {
  readonly id: string;
  readonly number: number;
  /** "wait": when the agent is free; "now": expedited, it pauses at a safe point. */
  readonly urgency: "wait" | "now";
  readonly status: DeployStatus;
  readonly requestedAt: string;
  readonly requestedBy: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly steps: ReadonlyArray<{ readonly at: string; readonly text: string }>;
  /** Item numbers that went out (or are going out). */
  readonly items: ReadonlyArray<number>;
  readonly prs: ReadonlyArray<string>;
  readonly summary: string | null;
  /** Why a press ended before it started. */
  readonly cancelReason?: string | null;
  /** The batch the press was for. */
  readonly requestBatch: string | null;
  /** The hub pressed it itself: every item plumbing, confirmed by the auditor. */
  readonly auto: boolean;
  /** Stopped on Rigo's go-ahead (`items deploy wait`): why, and the item it is raised on. */
  readonly waitingFor: { readonly text: string; readonly item: number } | null;
  /** Machines that install after the release is done; `installedAt` once they have. */
  readonly followUps: ReadonlyArray<{
    readonly machine: string;
    readonly installedAt: string | null;
  }>;
}

function parseWait(raw: unknown): Deploy["waitingFor"] {
  const wait = raw as Record<string, unknown> | null;
  return wait && typeof wait.item === "number" ? { text: str(wait.text), item: wait.item } : null;
}

function parseDeploy(raw: unknown): Deploy | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry.id !== "string") return null;
  return {
    id: entry.id,
    number: num(entry.number),
    urgency: entry.urgency === "now" ? "now" : "wait",
    status: oneOf<DeployStatus>(
      entry.status,
      ["requested", "queued", "running", "done", "failed", "cancelled"],
      "requested",
    ),
    requestedAt: str(entry.requestedAt),
    requestedBy: str(entry.requestedBy),
    startedAt: strOrNull(entry.startedAt),
    finishedAt: strOrNull(entry.finishedAt),
    steps: Array.isArray(entry.steps)
      ? entry.steps.flatMap((step: unknown) => {
          const s = step as Record<string, unknown> | null;
          return s && typeof s.text === "string" ? [{ at: str(s.at), text: s.text }] : [];
        })
      : [],
    items: Array.isArray(entry.items)
      ? entry.items.filter((n): n is number => typeof n === "number")
      : [],
    prs: strings(entry.prs),
    summary: strOrNull(entry.summary),
    cancelReason: strOrNull(entry.cancelReason),
    requestBatch: strOrNull(entry.requestBatch),
    auto: entry.auto === true,
    waitingFor: parseWait(entry.waitingFor),
    followUps: Array.isArray(entry.followUps)
      ? entry.followUps.flatMap((followUp: unknown) => {
          const f = followUp as Record<string, unknown> | null;
          return f && typeof f.machine === "string"
            ? [{ machine: f.machine, installedAt: strOrNull(f.installedAt) }]
            : [];
        })
      : [],
  };
}

/** The one release that fills as items pass, and what a press of Deploy ships. */
export interface NextRelease {
  readonly number: number;
  /** Exactly what a press ships. */
  readonly items: ReadonlyArray<number>;
  /** Passed too, past what one release carries. */
  readonly later: ReadonlyArray<number>;
  /** Passed, and Rigo left them out. */
  readonly out: ReadonlyArray<number>;
  /** Passed before this flow was on: in only if he adds one. */
  readonly earlier: ReadonlyArray<number>;
  /** Work with no flag that would ship unlisted; `carry`: he can name it and ship anyway. */
  readonly blocked: ReadonlyArray<{
    readonly item: number;
    readonly why: string;
    readonly carry: boolean;
  }>;
  /** Releases proposed before this flow, still to ship under their own number. */
  readonly older: ReadonlyArray<{
    readonly id: string;
    readonly unpassed: ReadonlyArray<number>;
    readonly blockers: ReadonlyArray<number>;
  }>;
}

function parseNextRelease(raw: unknown): NextRelease | null {
  const entry = raw as Record<string, unknown> | null | undefined;
  if (!entry || typeof entry.number !== "number") return null;
  const rows = (value: unknown) =>
    Array.isArray(value) ? (value as ReadonlyArray<Record<string, unknown>>) : [];
  return {
    number: entry.number,
    items: numbers(entry.items),
    later: numbers(entry.later),
    out: numbers(entry.out),
    earlier: numbers(entry.earlier),
    blocked: rows(entry.blocked).map((row) => ({
      item: num(row.item),
      why: str(row.why),
      carry: row.carry === true,
    })),
    older: rows(entry.older).map((row) => ({
      id: str(row.id),
      unpassed: numbers(row.unpassed),
      blockers: numbers(row.blockers),
    })),
  };
}

/** A deploy under its release's one number; `was` is the separate deploy number it had before. */
export function releaseLabel(
  deploy: Deploy,
  batches: ReadonlyArray<ReleaseBatch>,
): { readonly name: string; readonly was: string | null; readonly batch: ReleaseBatch | null } {
  const batch =
    batches.find((entry) => entry.deploy === deploy.id) ??
    batches.find((entry) => entry.id === deploy.requestBatch) ??
    null;
  if (!batch) return { name: `Deploy #${deploy.number}`, was: null, batch };
  return {
    name: `Release ${batch.number}`,
    was: batch.number === deploy.number ? null : `deploy #${deploy.number}`,
    batch,
  };
}

/**
 * The batch a Deploy press names: exactly the one the hub's gate picked (the newest waiting,
 * stale ones skipped), or none when expediting the deploy already asked for.
 */
export const pressBatch = (gate: DeployGate, expediting: boolean): string | null =>
  expediting ? null : gate.batch;

/** The deploy asked for or running, if any (not one queued behind it). */
export const openDeploy = (deploys: ReadonlyArray<Deploy>): Deploy | null =>
  deploys.findLast((d) => d.status === "requested" || d.status === "running") ?? null;

/** Done items whose work hasn't gone out in a deploy yet. */
export const waitingToDeploy = (items: ReadonlyArray<WorkItem>): ReadonlyArray<WorkItem> =>
  items.filter((item) => item.status === "done" && item.deployedAt === null && !item.stashed);

/** "just now" / "5 min ago" / "3 h ago" / "2 days ago". */
export function timeAgo(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function parseItemsMeta(body: unknown): ItemsMeta {
  const entry = (body ?? {}) as Record<string, unknown>;
  return {
    mode: oneOf(entry.mode, WORK_MODES, OLD_MODES[str(entry.mode)] ?? "handson"),
    humanVersion: num(entry.humanVersion),
    agentSeen: num(entry.agentSeen),
    laterTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(str(entry.laterTime))
      ? str(entry.laterTime)
      : "19:00",
    lastPickupAt: strOrNull(entry.lastPickupAt),
    toldVersion: num(entry.toldVersion),
    hubWakes: entry.hubWakes === true,
    deploys: Array.isArray(entry.deploys)
      ? entry.deploys.flatMap((deploy: unknown) => parseDeploy(deploy) ?? [])
      : [],
    batches: Array.isArray(entry.batches)
      ? entry.batches.flatMap((batch: unknown) => parseBatch(batch) ?? [])
      : [],
    deployGate: parseDeployGate(entry.deployGate),
    deployNext: (entry.hubFlags as Record<string, unknown> | undefined)?.deployNext === true,
    asks: entry.asks ? (parseWorkItems({ items: [entry.asks] })[0] ?? null) : null,
    findings: Array.isArray(entry.findings)
      ? entry.findings.flatMap((finding: unknown) => parseFinding(finding) ?? [])
      : [],
    nextRelease: parseNextRelease(entry.nextRelease),
    releaseReady: Array.isArray(entry.releaseReady)
      ? entry.releaseReady.filter((n): n is number => typeof n === "number")
      : null,
    runs: parseRuns(entry.runs),
    notice: strOrNull(entry.notice),
    ...parseActivity(body),
  };
}

/** The next daily Later pickup after `now`: today at `laterTime` unless it already ran. */
export function nextPickup(laterTime: string, lastPickupAt: string | null, now: Date): Date {
  const [hours, minutes] = laterTime.split(":").map(Number);
  const today = new Date(now);
  today.setHours(hours ?? 19, minutes ?? 0, 0, 0);
  const ranToday = lastPickupAt !== null && new Date(lastPickupAt) >= today;
  // Today's slot hasn't run: it's next (and due now if its time has passed).
  if (!ranToday) return today;
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow;
}

/** "today at 7:00 PM" / "tomorrow at 7:00 PM" / "now" for a pickup time. */
export function pickupLabel(at: Date, now: Date): string {
  if (at <= now) return "now";
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.getDate() === now.getDate() ? `today at ${time}` : `tomorrow at ${time}`;
}

const MODE_ASK: Record<WorkMode, string> = {
  handson:
    "Hands-on: work the top item yourself, here in the chat, and wait for Rigo's answer when you ask.",
  later:
    "Later: Rigo saved this feedback and is handing over only the items above; he may not be watching. Leave his other saved feedback alone until it's handed over. Plan these items, hand items (or groups of related items) to background helpers in their own worktrees, skip items blocked on a question, stop each at Test (never production, never Done), and finish with one summary note on the top item.",
  realtime:
    "Realtime: Rigo keeps giving feedback while you work. Plan, post the plan on the items, hand each item (or group of related items) to a background helper in its own worktree, and reply in a line or two so you're free for his next message. Results come back on the items as test cards; stop each at Test (never production, never Done).",
};

/** The message that tells the chat's agent what Rigo changed in its Work Items. */
export function itemsChangedMessage(
  items: ReadonlyArray<Pick<WorkItem, "number" | "title" | "unread" | "stashed">>,
  mode: WorkMode,
): string | null {
  const changed = items.filter((item) => item.unread.length > 0);
  if (changed.length === 0) return null;
  const lines = changed.map(
    (item) =>
      `- #${item.number} ${item.title}${item.stashed ? " (stashed)" : ""}: ${item.unread.join("; ")}`,
  );
  return [
    "Rigo updated this chat's Work Items:",
    ...lines,
    "",
    MODE_ASK[mode],
    "Read the list with `node ~/.claude/skills/dev-desk/desk.mjs items show`, then follow the Work Items loop in the dev-desk skill.",
  ].join("\n");
}

function parseBlock(raw: unknown): ItemBlock | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object" || entry.answeredAt) return null;
  const kind = oneOf<BlockKind | "">(entry.kind, ["stuck", "approval", "question", "issue"], "");
  return kind === "" ? null : { kind, text: str(entry.text), at: str(entry.at) };
}

/** How long an item the agent has may go without a check-in before it shows as stalled. */
const STALL_MS = 20 * 60_000;

/** The agent's latest check-in on an item: its progress, a comment, or picking it up. */
function lastAgentActivity(item: WorkItem): string | null {
  const times = [
    item.progress?.at ?? "",
    item.pickedUpAt ?? "",
    ...item.comments.filter((comment) => comment.by === "agent").map((comment) => comment.at),
  ].filter(Boolean);
  return times.length === 0 ? null : times.toSorted().at(-1)!;
}

/**
 * Minutes since the agent's last check-in on an item it is working, or null if it isn't stalled.
 * #68: the hub wakes the dev thread first; Rigo sees the flag only if the item stays quiet 20
 * minutes after that wake (fleet/hub/stalls.mjs).
 */
export function stalledMinutes(item: WorkItem, now: Date): number | null {
  if (item.status !== "agent" || item.block !== null || item.unread.length > 0) return null;
  const last = lastAgentActivity(item);
  if (last === null || item.stallWokeAt === null || item.stallWokeAt <= last) return null;
  const sinceWake = now.getTime() - new Date(item.stallWokeAt).getTime();
  if (sinceWake < STALL_MS) return null;
  return Math.round((now.getTime() - new Date(last).getTime()) / 60_000);
}

function parseHelper(raw: unknown): WorkItem["helper"] {
  const entry = raw as Record<string, unknown> | null;
  const thread = entry && typeof entry === "object" ? str(entry.thread) : "";
  return thread ? { thread, since: str(entry?.since) } : null;
}

function parseProgress(raw: unknown): ItemProgress | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object") return null;
  const stage = oneOf<ProgressStage | "">(
    entry.stage,
    ["planned", "helper", "building", "merged"],
    "",
  );
  return stage === "" ? null : { stage, text: str(entry.text), at: str(entry.at) };
}

function parseForYou(raw: unknown, status: ItemStatus): ForYou {
  const entry = (raw ?? {}) as Record<string, unknown>;
  // A hub from before #9 sends none: an open item then just has no box yet.
  return {
    answer: strOrNull(entry.answer),
    answerFrom:
      entry.answerFrom === "agent" || entry.answerFrom === "note" ? entry.answerFrom : null,
    next: strOrNull(entry.next),
    asked: strOrNull(entry.asked),
    stands: strOrNull(entry.stands),
    at: strOrNull(entry.at),
    stale: entry.stale === true,
    missing: typeof entry.missing === "boolean" ? entry.missing : !entry.next && status !== "done",
  };
}

/**
 * What's still open for Rigo on an item: untested checks and unanswered questions not with the
 * dev thread. The hub's lean list keeps exactly these on finished items (one rule, leanRules.mjs).
 */
export function openComments(item: Pick<WorkItem, "comments">): ReadonlyArray<ItemComment> {
  const tested = testedIds(item.comments);
  return item.comments.filter((comment) => isOpenComment(comment, tested));
}

/** The open card on screen at step `turn` of "Your turn" (past the end: the last one). */
export function turnCard(item: Pick<WorkItem, "comments">, turn: number): ItemComment | null {
  const open = openComments(item);
  return open[Math.min(turn, open.length - 1)] ?? null;
}

/** The agent's comments Rigo hasn't seen yet (posted after he last opened the item). */
export function newAgentReplies(
  item: Pick<WorkItem, "comments" | "rigoSeenAt" | "hiddenReplies">,
): number {
  const since = item.rigoSeenAt ?? "";
  return (
    item.comments.filter((comment) => comment.by === "agent" && comment.at > since).length +
    (item.hiddenReplies ?? 0)
  );
}

export type TrackState = "done" | "current" | "todo";
export interface TrackStep {
  readonly id: "sent" | "picked" | "planned" | "building" | "test" | "done";
  readonly label: string;
  readonly state: TrackState;
  readonly at: string | null;
}

/**
 * Where an item is in the loop: Rigo's change sent, the agent picked it up, planned it, is
 * building it (itself or with a helper), and handed it back to test; then done.
 */
export function itemTrack(item: WorkItem, mode: WorkMode): ReadonlyArray<TrackStep> {
  const stage = item.progress?.stage ?? null;
  const order: ReadonlyArray<ProgressStage> = ["planned", "helper", "building", "merged"];
  const reached = (at: ProgressStage) =>
    stage !== null && order.indexOf(stage) >= order.indexOf(at);
  const back = item.status === "test" || item.status === "done";
  const waiting = item.unread.length > 0;
  const saved = waiting && mode === "later" && !item.handedAt;
  const sentAt = item.handedAt ?? item.lastHumanAt;
  const done = [
    !saved && sentAt !== null,
    !waiting && (item.pickedUpAt !== null || stage !== null || back),
    !waiting && (reached("planned") || back),
    !waiting && (reached("merged") || back),
    !waiting && back && item.status === "done",
    !waiting && item.status === "done",
  ];
  // A later step reached means the earlier ones happened, even if they weren't recorded (items
  // from before the tracker, or work the agent didn't check in).
  for (let index = done.length - 2; index >= 0; index -= 1)
    if (done[index + 1] && !(index === 0 && saved)) done[index] = true;
  const current = done.findIndex((isDone) => !isDone);
  const steps = [
    { id: "sent", label: saved ? "Saved for later" : "Sent", at: saved ? null : sentAt },
    { id: "picked", label: "Picked up", at: item.pickedUpAt },
    {
      id: "planned",
      label: "Planned",
      at: stage === "planned" ? (item.progress?.at ?? null) : null,
    },
    {
      id: "building",
      label: stage === "helper" ? "With a helper" : "Building",
      at:
        stage === "helper" || stage === "building" || stage === "merged"
          ? (item.progress?.at ?? null)
          : null,
    },
    { id: "test", label: "Ready to test", at: null },
    { id: "done", label: "Done", at: null },
  ] as const;
  return steps.map((step, index) => ({
    ...step,
    state: current === -1 || index < current ? "done" : index === current ? "current" : "todo",
  }));
}

function parseCheck(raw: unknown): AgentCheck | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object" || typeof entry.what !== "string") return null;
  const audit = entry.audit as Record<string, unknown> | null;
  const outcome = oneOf<"confirmed" | "disputed" | "">(
    audit?.outcome,
    ["confirmed", "disputed"],
    "",
  );
  return {
    what: entry.what,
    result: str(entry.result),
    build: str(entry.build),
    at: str(entry.at),
    audit: outcome ? { outcome, text: str(audit?.text) } : null,
  };
}

/** Whose move, for a hub from before #7 that doesn't say. */
function fallbackMove(entry: Record<string, unknown>, summary: Record<string, unknown>): ItemMove {
  const status = oneOf(entry.status, STATUS_IDS, "added");
  if (status === "done") return "done";
  if (status === "waiting" || status === "parked") return status;
  if (summary.needsYou === true) return "you";
  return status === "added" || status === "sorted" ? "new" : "agent";
}

// A helper hand-off's progress line starts with the helper's thread id ("thread:…: what it does").
const PROGRESS_THREAD = /^(thread:\S+?):\s/;

/** The helper chats an item names (fleet/hub/itemRuns.mjs `helperThreads`). */
function helperThreadsOf(entry: Record<string, unknown>): ReadonlyArray<string> {
  const list = [entry.helper, ...(Array.isArray(entry.helpers) ? entry.helpers : [])];
  const ids = list.flatMap((raw) => {
    const thread = (raw as { thread?: unknown } | null)?.thread;
    return typeof thread === "string" && thread ? [thread] : [];
  });
  const progress = (entry.progress ?? {}) as Record<string, unknown>;
  const match = progress.stage === "helper" ? PROGRESS_THREAD.exec(str(progress.text)) : null;
  if (match?.[1]) ids.push(match[1]);
  return [...new Set(ids)];
}

function feedbackIn(log: unknown): ReadonlyArray<{ readonly at: string; readonly text: string }> {
  if (!Array.isArray(log)) return [];
  return log.flatMap((raw: unknown) => {
    const event = raw as Record<string, unknown> | null;
    return event?.what === "feedback" && typeof event.text === "string"
      ? [{ at: str(event.at), text: event.text }]
      : [];
  });
}

export function parseWorkItems(body: unknown): ReadonlyArray<WorkItem> {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((raw) => {
    const entry = raw as Record<string, unknown> | null;
    if (!entry || typeof entry.id !== "string" || typeof entry.title !== "string") return [];
    const summary = (entry.summary ?? {}) as Record<string, unknown>;
    return [
      {
        id: entry.id,
        number: num(entry.number),
        general: entry.general === true,
        type: oneOf(entry.type, ["bug", "fix", "feature"], "bug"),
        title: entry.title,
        details: strOrNull(entry.details),
        area: strOrNull(entry.area),
        link: strOrNull(entry.link),
        right: strOrNull(entry.right),
        images: strings(entry.images),
        urgent: entry.urgent === true,
        pinned: entry.pinned === true,
        stashed: entry.stashed === true,
        flag: parseFlag(entry.flag),
        flagged: entry.flagged === true,
        unflaggable: strOrNull((entry.unflaggable as { reason?: unknown } | null)?.reason),
        reverted: Boolean(entry.reverted),
        flagOff: oneOf<FlagOff | "">(entry.flagOff, ["unflaggable", "rigo", "legacy"], "") || null,
        kind: oneOf<ItemKind>(entry.kind, ["ui", "plumbing"], "ui"),
        check: parseCheck(entry.check),
        handedAt: strOrNull(entry.handedAt),
        deployedAt: strOrNull(entry.deployedAt),
        lastHumanAt: strOrNull(entry.lastHumanAt),
        pickedUpAt: strOrNull(entry.pickedUpAt),
        stallWokeAt: strOrNull(entry.stallWokeAt),
        rigoSeenAt: strOrNull(entry.rigoSeenAt),
        forYou: parseForYou(entry.forYou, oneOf(entry.status, STATUS_IDS, "added")),
        progress: parseProgress(entry.progress),
        helper: parseHelper(entry.helper),
        block: parseBlock(entry.blocked),
        unread: strings(entry.unread),
        status: oneOf(entry.status, STATUS_IDS, "added"),
        updatedAt: str(entry.updatedAt),
        comments: Array.isArray(entry.comments)
          ? entry.comments.flatMap((comment) => parseComment(comment) ?? [])
          : [],
        feedback: feedbackIn(entry.entryLog),
        passed: entry.passed === true,
        ...(num(entry.hiddenComments) > 0 ? { hiddenComments: num(entry.hiddenComments) } : {}),
        ...(num(entry.hiddenReplies) > 0 ? { hiddenReplies: num(entry.hiddenReplies) } : {}),
        reviews: num(entry.reviews),
        handedBackAt: strOrNull(entry.handedBackAt),
        helperThreads: helperThreadsOf(entry),
        summary: {
          tests: num(summary.tests),
          toTest: num(summary.toTest),
          failed: num(summary.failed),
          questions: num(summary.questions),
          needsYou: summary.needsYou === true,
          blocked:
            oneOf<BlockKind | "">(
              summary.blocked,
              ["stuck", "approval", "question", "issue"],
              "",
            ) || null,
          move: oneOf<ItemMove | "">(summary.move, MOVE_IDS, "") || fallbackMove(entry, summary),
          hold: strOrNull(summary.hold),
          wontDo: strOrNull(summary.wontDo),
          audit:
            oneOf<AuditState | "">(
              summary.audit,
              ["checked", "held", "confirmed", "disputed", "reopened"],
              "",
            ) || null,
        },
      },
    ];
  });
}

/**
 * The list's groups, in order: pinned, what needs Rigo, what an agent has, what's new, what's
 * done, and stashed (set aside; folded in the list).
 */
/**
 * The release flag key the code checks for this item: the item's own id. Items named by hand
 * before ids were used keep that name.
 */
export const flagKey = (item: Pick<WorkItem, "id" | "flag">): string => item.flag?.name ?? item.id;

/** A link shown without its scheme or trailing slash: host, then path. */
export function cleanUrl(url: string): { readonly host: string; readonly rest: string } {
  try {
    const parsed = new URL(url);
    const rest = `${parsed.pathname}${parsed.search}${parsed.hash}`.replace(/\/$/, "");
    return { host: parsed.host, rest: rest === "/" ? "" : rest };
  } catch {
    return { host: url, rest: "" };
  }
}

/** Groups that start folded; an item open in one still shows. */
export const FOLDED_GROUPS: ReadonlySet<string> = new Set(["waiting", "parked", "done", "stashed"]);

/**
 * #10: groups shown muted (greyed, like disabled, still clickable): the agent's work, listed after
 * what is Rigo's so the top of the list is only his.
 */
export const MUTED_GROUPS: ReadonlySet<string> = new Set(["agent"]);

/**
 * #10: the calm line at the top when nothing is Rigo's move ("Needs you" is empty); null when
 * something is, or the list is empty.
 */
export function nothingForYou(items: ReadonlyArray<WorkItem>): string | null {
  const active = items.filter((item) => !item.stashed);
  if (active.length === 0 || active.some((item) => item.summary.needsYou)) return null;
  const withAgent = active.filter((item) => item.summary.move === "agent").length;
  return withAgent === 0
    ? "Nothing for you right now"
    : `Nothing for you right now: ${withAgent} item${withAgent === 1 ? "" : "s"} with the agent`;
}

export function groupItems(items: ReadonlyArray<WorkItem>) {
  const byRecent = (a: WorkItem, b: WorkItem) => b.updatedAt.localeCompare(a.updatedAt);
  const active = items.filter((item) => !item.stashed);
  const pinned = active.filter((item) => item.pinned).toSorted(byRecent);
  const unpinned = active.filter((item) => !item.pinned);
  const needsYou = unpinned.filter((item) => item.summary.needsYou).toSorted(byRecent);
  const rest = unpinned.filter((item) => !item.summary.needsYou);
  return [
    { id: "pinned", label: "Pinned", items: pinned },
    { id: "you", label: "Needs you", items: needsYou },
    {
      id: "new",
      label: "New",
      items: rest
        .filter((item) => item.status === "added" || item.status === "sorted")
        .toSorted((a, b) => Number(b.urgent) - Number(a.urgent) || a.number - b.number),
    },
    {
      id: "agent",
      label: "Agent on it",
      items: rest
        .filter((item) => item.status === "agent" || item.status === "test")
        .toSorted(byRecent),
    },
    {
      id: "waiting",
      label: "Waiting on someone else",
      items: rest.filter((item) => item.status === "waiting").toSorted(byRecent),
    },
    {
      id: "parked",
      label: "Parked",
      items: rest.filter((item) => item.status === "parked").toSorted(byRecent),
    },
    {
      id: "done",
      label: "Done",
      items: rest.filter((item) => item.status === "done").toSorted(byRecent),
    },
    {
      id: "stashed",
      label: "Stashed",
      items: items.filter((item) => item.stashed).toSorted(byRecent),
    },
  ] as const;
}

/** The latest result for each test card. */
export function testOutcomes(
  item: Pick<WorkItem, "comments">,
): ReadonlyMap<string, "pass" | "fail" | null> {
  const outcomes = new Map<string, "pass" | "fail" | null>();
  for (const comment of item.comments) {
    if (comment.kind === "test" && !comment.withdrawnAt && !outcomes.has(comment.id))
      outcomes.set(comment.id, null);
    if (comment.kind === "result" && comment.testId && outcomes.has(comment.testId))
      outcomes.set(comment.testId, comment.outcome);
  }
  return outcomes;
}

export interface ItemDraft {
  type: ItemType;
  title: string;
  details: string;
  area: string;
  link: string;
  right: string;
  urgent: boolean;
}

const emptyDraft = (): ItemDraft => ({
  type: "bug",
  title: "",
  details: "",
  area: "",
  link: "",
  right: "",
  urgent: false,
});

/**
 * The quick shorthand: `bug: title @area !` on the first line, then `- details`, `> what right
 * looks like`, `link <url>`. Anything else is a detail line.
 */
export function parseShorthand(text: string): ItemDraft {
  const draft = emptyDraft();
  const details: Array<string> = [];
  const right: Array<string> = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (!draft.title) {
      let rest = line;
      const typed = /^(bug|fix|feat|feature)\s*:\s*/i.exec(rest);
      if (typed) {
        const word = typed[1]!.toLowerCase();
        draft.type = word === "bug" ? "bug" : word === "fix" ? "fix" : "feature";
        rest = rest.slice(typed[0].length);
      }
      const area = /(?:^|\s)@([\w-]+)/.exec(rest);
      if (area) {
        draft.area = area[1]!;
        rest = rest.replace(area[0], " ");
      }
      if (/(^|\s)!(\s|$)/.test(rest) || rest.trim().endsWith("!")) {
        draft.urgent = true;
        rest = rest.replace(/(^|\s)!+(?=\s|$)/g, " ").replace(/!+\s*$/, "");
      }
      draft.title = rest.replace(/\s+/g, " ").trim();
      continue;
    }
    if (line.startsWith("- ")) details.push(line.slice(2).trim());
    else if (line.startsWith(">")) right.push(line.slice(1).trim());
    else if (/^link\s+/i.test(line)) draft.link = line.replace(/^link\s+/i, "").trim();
    else details.push(line);
  }
  draft.details = details.map((entry) => `- ${entry}`).join("\n");
  draft.right = right.join("; ");
  return draft;
}

export const imageUrl = (id: string) => `/fleet/workpages/images/${encodeURIComponent(id)}`;

/** #59: a chat's open Work Items (not done, not put away) and how many of them need Rigo. */
export function chatItemCounts(
  items: ReadonlyArray<Pick<WorkItem, "status" | "stashed" | "summary">>,
) {
  const open = items.filter((item) => !item.stashed && item.status !== "done");
  return { open: open.length, needsYou: open.filter((item) => item.summary.needsYou).length };
}

/** #90: the Agent asks entry's id on the hub ("items unask asks …"), and its pinned row's id. */
export const AGENT_ASKS_ID = "asks";

/** #90: the questions on the Agent asks entry still waiting on Rigo, oldest first. */
export function openAgentAsks(asks: WorkItem | null): ReadonlyArray<ItemComment> {
  return (asks?.comments ?? []).filter(
    (c) => c.kind === "question" && c.answer === null && c.withdrawnAt === null && !c.withDev,
  );
}
