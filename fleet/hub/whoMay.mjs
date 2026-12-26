// Fleet hub (#93, Rigo 2026-12-10): who may do what, one role x op table checked before every
// Work Items op. Roles: Rigo (his signed-in hub page), the dev thread, a helper, a release helper
// and the auditor Rigo set. Pure; the hub works out the role from the request, never the body.
// Shipped in release batch #4; HUB_WHO_MAY=off turns it off (tests only).

import { isItemHelper } from "./handoffs.mjs";
import { handedBatch } from "./releaseBatches.mjs";

export const ROLES = ["rigo", "dev", "helper", "release", "auditor"];
export const ROLE_LABEL = {
  rigo: "Rigo",
  dev: "the dev thread",
  helper: "a helper",
  release: "a release helper",
  auditor: "the auditor",
};

// A cell: "yes", "no", "ok" (only once Rigo allows that one action) or "proof" (only with
// proof the hub checks against git). Rigo may do anything the op itself allows.
const YES = "yes";
const NO = "no";
const OK = "ok";
const PROOF = "proof";
const row = (dev, helper = NO, release = NO) => ({ dev, helper, release });
const RIGO_ONLY = row(NO);

/** The table: op -> role -> cell. An op not named here is Rigo's and the dev thread's only. */
export const WHO_MAY = {
  // Rigo only: pass/fail cards, answering, his own window and phone ops.
  result: RIGO_ONLY,
  message: RIGO_ONLY,
  later: RIGO_ONLY,
  handover: RIGO_ONLY,
  told: RIGO_ONLY,
  "question-snooze": RIGO_ONLY,
  "stall-ack": RIGO_ONLY,
  "block-answer": RIGO_ONLY,
  snooze: RIGO_ONLY,
  "not-phone": RIGO_ONLY,
  handback: RIGO_ONLY,
  seen: RIGO_ONLY,
  pin: RIGO_ONLY,
  stash: RIGO_ONLY,
  "chat-ask-answer": RIGO_ONLY,
  "entry-feedback": RIGO_ONLY,
  "ask-settled": RIGO_ONLY,
  "chat-ask-snooze": RIGO_ONLY,
  "release-snooze": RIGO_ONLY,
  "deploy-snooze": RIGO_ONLY,
  "release-decline": RIGO_ONLY,
  "release-leave-out": RIGO_ONLY,
  "release-put-back": RIGO_ONLY,
  "release-override": RIGO_ONLY,
  "deploy-ack": RIGO_ONLY,
  "deploy-cancel": RIGO_ONLY,
  // Dev thread only with Rigo's OK: change a chat's mode, delete an item.
  mode: row(OK),
  remove: row(OK),
  // An "Allow? Deploy" ask wouldn't show him what ships: he presses Deploy himself.
  "release-approve": RIGO_ONLY,
  "deploy-request": RIGO_ONLY,
  // The dev thread's own work.
  create: row(YES),
  update: row(YES),
  kind: row(YES),
  verify: row(YES),
  answer: row(YES),
  escalate: row(YES),
  decided: row(YES),
  "replace-test": row(YES),
  "withdraw-test": row(YES),
  foryou: row(YES),
  "release-propose": row(YES),
  "release-cut": row(YES),
  // The dev thread records a fix made on a batch's release branch.
  "release-fix": row(YES),
  "release-hand": row(YES),
  "release-add": row(YES),
  "release-withdraw": row(YES, YES),
  // Check-ins any working chat makes.
  progress: row(YES, YES, YES),
  block: row(YES, YES, YES),
  "withdraw-question": row(YES, YES),
  // The agent that asked rewrites its question (Rigo sent it back with Fix this option).
  reask: row(YES, YES),
  // The agent that posted a mockup or sheet closes it once marked; Rigo marks it done.
  "review-done": row(YES, YES),
  "ask-general": row(YES, YES),
  "chat-asks": row(YES, YES, YES),
  "chat-ask-clear": row(YES, YES, YES),
  // Runs a release: the dev thread, or the release helper for the batch handed to it only
  // (workItems checks which batch).
  "deploy-start": row(YES, NO, YES),
  "deploy-step": row(YES, NO, YES),
  "deploy-wait": row(YES, NO, NO),
  "deploy-rollback": row(YES, NO, YES),
  "deploy-done": row(YES, NO, YES),
  "deploy-failed": row(YES, NO, YES),
  // Any chat may ask to be the auditor; it becomes one only when Rigo allows it.
  "auditor-request": row(OK, OK, OK),
};

/** Cells that depend on what the op changes. */
function cellFor(op, body, item, { actor = null, handoffs = false } = {}) {
  // #98 gap 4: a helper sets the For you box on the item it is the helper of, no other.
  if (op === "foryou" && handoffs) return row(YES, isItemHelper(item, actor) ? YES : NO);
  if (op === "status")
    // Only Rigo marks Done (Won't do included); the dev thread moves items otherwise.
    return body?.status === "done" ? RIGO_ONLY : row(YES);
  if (op === "create")
    // An item made with its flag switched off is a flag switched off.
    return body?.flagged === false ? row(OK) : row(YES);
  if (op === "comment") {
    const kind = body?.kind ?? "note";
    // Cards are the dev thread's, on UI items only (a plumbing item passes by agent check).
    if (kind === "test") return item?.kind === "plumbing" ? row(NO) : row(YES);
    if (kind === "note") return row(YES, YES, YES);
    return row(YES, YES);
  }
  if (op === "flag") return flagCell(body);
  return WHO_MAY[op] ?? row(YES);
}

const strictest = (cells) => {
  const order = [YES, PROOF, OK, NO];
  return cells.reduce((worst, cell) => (order.indexOf(cell) > order.indexOf(worst) ? cell : worst));
};

/** One flag op can set several things; the strictest cell of each role wins. */
function flagCell(body) {
  const rows = [];
  if ("stage" in body) rows.push(RIGO_ONLY);
  if ("flagged" in body) rows.push(body.flagged === true ? row(YES, YES) : row(OK));
  if ("none" in body) rows.push(body.none === null ? row(YES) : row(YES, YES));
  if ("live" in body) rows.push(body.live === null ? row(YES) : row(PROOF));
  if ("reverted" in body) rows.push(body.reverted === true ? row(PROOF) : row(YES));
  if ("name" in body) rows.push(row(YES, YES));
  if (rows.length === 0) return row(YES, YES);
  return {
    dev: strictest(rows.map((r) => r.dev)),
    helper: strictest(rows.map((r) => r.helper)),
    release: strictest(rows.map((r) => r.release)),
  };
}

/**
 * Who sent a write to dev thread `owner`'s items. `rigo` is true only for his signed-in hub page
 * (and never with a chat header); `actor` is the sending chat; `auditor` the hub's auditor chat.
 */
export function roleOf({ rigo, actor, owner, state, auditor }) {
  if (rigo) return "rigo";
  if (actor && auditor && actor === auditor) return "auditor";
  if (!actor || actor === owner) return "dev";
  return handedBatch(state, actor) ? "release" : "helper";
}

/** In words, for an Allow / Decline ask on Rigo's Needs you list. */
export function describeOp(body, item) {
  const on = item ? ` #${item.number} ${item.title}` : "";
  switch (body?.op) {
    case "mode":
      return `Switch this chat to ${body.mode}`;
    case "remove":
      return `Delete${on}`;
    case "create":
      return `Add "${String(body.title ?? "").slice(0, 60)}" with its release flag off`;
    case "flag":
      if ("flagged" in body && body.flagged !== true) return `Switch the release flag off on${on}`;
      if ("live" in body) return `Mark${on} live at ${body.live}`;
      if ("reverted" in body) return `Mark${on} reverted`;
      return `Change the flag on${on}`;
    case "release-approve":
      return `Approve release batch ${body.batch ?? ""}`.trim();
    case "deploy-request":
      return body.anyway ? "Deploy anyway" : "Deploy";
    case "auditor-request":
      return "Make this chat the auditor";
    default:
      return `${body?.op ?? "this"}${on}`;
  }
}

/**
 * The check before an op runs: null (go ahead), { error }, or { ask } (an Allow / Decline ask
 * for Rigo; the op runs when he allows it). `proof` is what the hub found checking a flag's
 * live build or revert against git: { ok } or { error, unchecked } (unchecked: the hub couldn't
 * look, so Rigo is asked instead).
 */
export function checkOp(
  role,
  body,
  { item = null, proof = null, actor = null, handoffs = false } = {},
) {
  if (!ROLES.includes(role)) return { error: "The hub couldn't tell who sent this." };
  const op = body?.op;
  if (role === "rigo") return null;
  // #80: the auditor only confirms or disputes checks and files findings.
  if (role === "auditor")
    return op === "auditor-request" || op === "chat-asks" || op === "chat-ask-clear"
      ? null
      : { error: "The auditor only files findings and confirms or disputes checks." };
  const cell = cellFor(op, body, item, { actor, handoffs })[role];
  const who = ROLE_LABEL[role];
  if (cell === YES) return null;
  if (cell === OK) return { ask: describeOp(body, item) };
  if (cell === PROOF) {
    if (proof?.ok) return null;
    if (proof?.unchecked) return { ask: `${describeOp(body, item)} (${proof.error})` };
    return {
      error: `Refused: ${who} marks this only with proof the hub checks against git. ${proof?.error ?? "No proof given."}`,
    };
  }
  return {
    error:
      op === "status" && body?.status === "done"
        ? "Refused: only Rigo marks an item Done."
        : `Refused: ${who} can't ${op} here (#93: who may do what).`,
  };
}

/** Whether the rules are on: always, unless HUB_WHO_MAY=off (tests). */
export function rulesOn({ override } = {}) {
  return override !== "off";
}

// The notes document's sections only the hub's own routes change (#93): an agent's raw notes
// write never touches them.
export const GUARDED_SECTIONS = [
  "workItems",
  "records",
  "hubSettings",
  "accountability",
  "chatArtifacts",
];

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Why an agent's raw notes write is refused, or null. `changes` are the entries it would change
 * ({ section, key, before, after }, notesDb's check); `sender` the chat that sent it. A chat may
 * change its own desk role (never to auditor) and no other chat's.
 */
export function notesWriteError(changes, { sender }) {
  for (const { section, key, before, after } of changes) {
    if (GUARDED_SECTIONS.includes(section))
      return `Refused: ${section} changes only through the hub's own routes (desk.mjs items/records), not the raw notes.`;
    if (section !== "work" || key === "") continue;
    const role = (entry) => [entry?.role ?? null, entry?.parent ?? null];
    if (same(role(before), role(after))) continue;
    if (after?.role === "auditor" && before?.role !== "auditor")
      return "Refused: Rigo sets the auditor on the hub. Ask with desk.mjs role auditor.";
    if (key !== sender) return `Refused: a chat sets only its own role, not ${key}'s.`;
  }
  return null;
}

// What counts as typing a press (Rigo decided, 17 Dec): the whole message, nothing beside it.
const TYPED = {
  approve: [
    "approved",
    "approve",
    "i approve",
    "i approve it",
    "approve it",
    "yes approve",
    "yes approved",
  ],
  deploy: ["deploy", "deploy it", "yes deploy", "yes deploy it"],
};

/**
 * "approve" or "deploy" when a message is only that, else null. A quote, a question, a "not", or
 * any other word makes it something else.
 */
export function typedWord(text) {
  const said = String(text ?? "").trim();
  if (said.length > 40 || /["'`>“”‘’?\n]/.test(said)) return null;
  const plain = said
    .toLowerCase()
    .replace(/^yes,\s*/, "yes ")
    .replace(/[.!]+$/, "");
  return Object.keys(TYPED).find((word) => TYPED[word].includes(plain)) ?? null;
}

// No op lets a chat send a typed press: the hub reads one only from the machine that has the chat
// (chatTokens.mjs machineChatError), which reports only what Rigo's own T3 window sent.

/** Why a typed "approved" presses nothing, or null. */
export function typedApprovalError({
  late,
  listed,
  approvals,
  releases,
  filedAt,
  typedAt,
  choice,
}) {
  if (approvals === 0) return "no approval is open in this chat";
  if (late) return late;
  if (releases > 0) return "a deploy or release waits here too, so it isn't clear which he means";
  if (approvals > 1) return `${approvals} approvals are open in this chat`;
  if (!filedAt || !typedAt || filedAt >= typedAt)
    return "he typed it before this approval said what it says now";
  if (!listed) return "this approval isn't on his list now (put off, or its item is on hold)";
  if (!choice) return "this approval has no single Approve choice";
  return null;
}

/** Why a typed "deploy" presses nothing, or null. The press itself is checked again as his button's. */
export function typedDeployError({ late, releases, holds, hidden, setAt, typedAt }) {
  if (holds > 0) return "a deploy or release approval waits here too";
  if (releases === 0) return "no release is ready to deploy in this chat";
  if (late) return late;
  if (releases > 1) return `${releases} releases wait in this chat`;
  if (hidden) return "he put this release off his list";
  if (!setAt) return "the hub hadn't noted what this release holds yet; typing it again counts";
  if (!typedAt || setAt >= typedAt)
    return "he typed it before this release had the items it has now";
  return null;
}
