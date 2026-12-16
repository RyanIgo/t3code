// Fleet hub (#67): who did what on each Work Item, as state.activity on the chat's items. #70:
// each line carries the hub's own stamp, never the caller's: actor (Rigo only when signed in;
// else an agent's chat, else unattributed), environment (preview or live) and build. Pure.

import { nextReleaseOn } from "./deployPick.mjs";

export const MAX_ACTIVITY = 400;
// What the Work Items view sends each read: enough for every open card, light on the wire.
const VIEW_ACTIVITY = 120;
const THREAD_ID = /^[\w:%.-]{8,200}$/;
const SHA = /\b[0-9a-f]{7,40}\b/;

const firstLine = (text, max = 140) =>
  String(text ?? "")
    .split("\n")[0]
    .trim()
    .slice(0, max);
const withText = (label, text) => (firstLine(text) ? `${label}: ${firstLine(text)}` : label);

/** The calling chat's thread id from a request body, when it is one. */
export function actorOf(body) {
  const actor = typeof body?.actor === "string" ? body.actor.trim() : "";
  return THREAD_ID.test(actor) ? actor : null;
}

export const ENVIRONMENTS = ["preview", "live"];

/** Which hub this is: HUB_ENV when set, else a hub mirroring another's chats is a preview. */
export function hubEnvironment(env) {
  if (ENVIRONMENTS.includes(env.HUB_ENV)) return env.HUB_ENV;
  return env.HUB_MIRROR_CHATS_FROM ? "preview" : "live";
}

/** The commit a hub runs, from HUB_BUILD or its hub-commit file; null when unknown. */
export function hubBuild(env, fileText) {
  const build = String(env.HUB_BUILD ?? fileText ?? "")
    .trim()
    .split("\n")[0];
  return /^[\w.+-]{4,80}$/.test(build) ? build : null;
}

/** The hub's own stamp on a write. `rigo` is true only for Rigo's signed-in browser. */
export function writeStamp(body, { rigo = false, environment, build = null }) {
  const chat = rigo ? null : actorOf(body);
  const actor = rigo ? "rigo" : chat ? "agent" : "unattributed";
  return { actor, chat, environment, build };
}

/** The Activity filter a stamped line belongs to, or null (unattributed, or from before #70). */
export function stampFilter(stamp) {
  if (!stamp || !ENVIRONMENTS.includes(stamp.environment)) return null;
  if (stamp.actor === "agent") return stamp.environment === "preview" ? "agent-testing" : null;
  if (stamp.actor === "rigo") return `rigo-${stamp.environment}`;
  return null;
}

// With one rolling release: the press and its changes, by the release's number.
const NEXT_WHAT = {
  "deploy-request": (_body, result) => `pressed Deploy on Release ${result?.deploy?.number ?? "?"}`,
  "deploy-cancel": (_body, result) => `undid Release ${result?.deploy?.number ?? "?"}`,
  "release-approve": (_body, result) => `approved Release ${result?.batch?.number ?? "?"}`,
  "release-decline": (_body, result) => `declined Release ${result?.batch?.number ?? "?"}`,
  "release-withdraw": (_body, result) => `took back Release ${result?.batch?.number ?? "?"}`,
  "release-leave-out": () => "left it out of the next release",
  "release-put-back": () => "put it back in the next release",
  "release-add": () => "added it to the next release",
  "release-propose": () => null,
};
const DEPLOY_WHAT = {
  "deploy-request": () => "asked for a deploy",
  "deploy-cancel": () => "cancelled the deploy",
  "deploy-start": (text) => withText("deploy started", text),
  "deploy-step": (text) => withText("deploy", text),
  "deploy-wait": (text) => withText("deploy held for Rigo", text),
  "deploy-rollback": (text) => withText("deploy rolled back", text),
  "deploy-done": (text) => withText("deployed", text),
  "deploy-failed": (text) => withText("deploy failed", text),
  "release-propose": () => "proposed a release batch",
  "release-approve": () => "approved a release batch",
  "release-decline": () => "declined a release batch",
  "release-withdraw": () => "withdrew a release batch",
  "release-override": (text) => withText("overrode the batch step", text),
};

const COMMENT_WHAT = {
  note: "note",
  test: "card posted",
  question: "asked",
  interpretation: "reading",
  shot: "picture",
  voice: "voice note",
  review: "mockup or sheet to mark",
};

/** What an op did, in a few words; null for ops that aren't worth an audit line (reads, snoozes). */
export function activityWhat(body, result) {
  const op = body?.op;
  // #89: Deploy anyway, Rigo's logged bypass of the must-pass gate.
  if (op === "deploy-request" && body.anyway)
    return withText("asked for a deploy anyway (bypass)", body.anyway.reason);
  if (op === "release-override" && body.bypass)
    return withText("approved a batch anyway (bypass)", body.reason);
  if (nextReleaseOn() && NEXT_WHAT[op]) return NEXT_WHAT[op](body, result);
  if (DEPLOY_WHAT[op]) return DEPLOY_WHAT[op](body.text ?? body.reason);
  const item = result?.item;
  switch (op) {
    case "create":
      return `added ${item?.type ?? "item"}: ${firstLine(item?.title)}`;
    case "update":
      return "edited";
    case "remove":
      return "removed";
    case "status":
      return body.outcome === "wontdo"
        ? withText("closed as won't do", body.reason)
        : withText(`status → ${body.status}`, body.reason);
    case "comment": {
      const label = COMMENT_WHAT[body.kind ?? "note"] ?? "note";
      return body.kind === "shot" || body.kind === "voice" ? label : withText(label, body.text);
    }
    case "result":
      return withText(body.outcome === "pass" ? "passed a card" : "failed a card", body.text);
    case "answer":
      return withText("answered", body.answer);
    case "progress": {
      const sha = body.stage === "merged" ? SHA.exec(String(body.text ?? ""))?.[0] : null;
      return sha ? `merged ${sha}` : withText(String(body.stage), body.text);
    }
    case "block":
      return body.clear === true
        ? "took down what it raised"
        : withText(`raised ${body.kind}`, body.text);
    case "replace-test":
      return "reworded a card";
    case "withdraw-test":
      return withText("withdrew a card", body.reason);
    case "withdraw-question":
      return withText("withdrew a question", body.reason);
    case "review-done":
      return withText("closed a mockup or sheet", body.reason);
    case "escalate":
      return "escalated a helper's question to Rigo";
    // #90: a question on the chat's pinned Agent asks entry (not about one item).
    case "ask-general":
      return withText(
        "asked on Agent asks",
        Array.isArray(body.questions) ? body.questions.join("; ") : body.text,
      );
    case "decided":
      return withText("Decided", body.text);
    case "foryou":
      return body.clear === true ? "cleared For you" : withText("set For you", body.next);
    case "kind":
      return `kind → ${body.kind}`;
    case "verify":
      return withText(`agent check at ${String(body.build ?? "").slice(0, 12)}`, body.text);
    case "audit-confirm":
      return withText("auditor confirmed the agent check", body.text);
    case "audit-dispute":
      return withText("auditor disputed the agent check", body.text);
    case "handback":
      return "handed back to the agent";
    case "flag":
      if ("stage" in body) return `release approved for ${body.stage}`;
      if ("flagged" in body) return body.flagged === true ? "flag on" : "flag off";
      return `flag named ${body.name ?? "none"}`;
    case "pin":
      return body.on === false ? "unpinned" : "pinned";
    case "stash":
      return body.on === false ? "unstashed" : "stashed";
    default:
      return null;
  }
}

/** The log line for an op that succeeded, or null when the op isn't logged. */
export function activityEntry(body, result, { at, by, actor = null, stamp = null }) {
  const what = activityWhat(body, result);
  if (!what) return null;
  const items = result?.deploy?.items ?? null;
  return {
    at,
    op: body.op,
    item: result?.item?.number ?? null,
    ...(items ? { items: [...items] } : {}),
    by,
    // Only an agent speaks for a chat: Rigo's windows send no actor.
    actor: stamp ? stamp.chat : by === "agent" ? actor : null,
    what: what.slice(0, 160),
    ...(stamp ? { stamp } : {}),
  };
}

/** Appends an entry to the chat's log (in place), keeping the newest MAX_ACTIVITY. */
export function recordActivity(state, entry) {
  if (!state || !entry) return state;
  state.activity = [...(state.activity ?? []), entry].slice(-MAX_ACTIVITY);
  return state;
}

/**
 * Who did it: "rigo", "dev" (the chat that owns the items), "helper" (another chat), "hub", "agent",
 * "auditor" (#80) or,
 * on a stamped line, "unattributed" (no sign-in and no chat: never Rigo).
 */
export function actorKind(entry, ownerThread) {
  if (entry.stamp) {
    if (entry.stamp.actor === "rigo") return "rigo";
    // #80: the auditor only reads and files findings; never Rigo, never the audited agent.
    if (entry.stamp.actor === "auditor") return "auditor";
    if (entry.stamp.actor !== "agent" || !entry.stamp.chat) return "unattributed";
    return entry.stamp.chat === ownerThread ? "dev" : "helper";
  }
  // #72: the hub's own lines (a wake it sent the dev thread).
  if (entry.by === "hub" && entry.op === "wake") return "hub";
  if (entry.by !== "agent") return "rigo";
  if (!entry.actor) return "agent";
  return entry.actor === ownerThread ? "dev" : "helper";
}

/** The chat's latest log lines, each with its actor kind: what the Work Items view sends. */
export function activityView(state, ownerThread, limit = VIEW_ACTIVITY, pastOwners = []) {
  // What the dev thread did before its items moved here is still the dev thread's.
  const past = new Set(pastOwners);
  const kindOf = (entry) =>
    past.has(entry.stamp?.chat ?? entry.actor) && actorKind(entry, ownerThread) === "helper"
      ? "dev"
      : actorKind(entry, ownerThread);
  return (state?.activity ?? []).slice(-limit).map((entry) => ({
    ...entry,
    kind: kindOf(entry),
    filter: stampFilter(entry.stamp),
  }));
}
