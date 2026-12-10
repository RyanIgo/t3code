// Fleet hub (#67): who did what on each Work Item. Every op a chat's items take is logged with its
// actor: Rigo, the chat that owns the items (its dev thread) or another chat (a helper). Stored as
// state.activity on the chat's Work Items, newest last. Records from before #67 have no actor and
// read as "agent". Pure.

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
};

const COMMENT_WHAT = {
  note: "note",
  test: "card posted",
  question: "asked",
  interpretation: "reading",
  shot: "picture",
  voice: "voice note",
};

/** What an op did, in a few words; null for ops that aren't worth an audit line (reads, snoozes). */
export function activityWhat(body, result) {
  const op = body?.op;
  if (DEPLOY_WHAT[op]) return DEPLOY_WHAT[op](body.text);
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
    case "foryou":
      return body.clear === true ? "cleared For you" : withText("set For you", body.next);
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
export function activityEntry(body, result, { at, by, actor = null }) {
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
    actor: by === "agent" ? actor : null,
    what: what.slice(0, 160),
  };
}

/** Appends an entry to the chat's log (in place), keeping the newest MAX_ACTIVITY. */
export function recordActivity(state, entry) {
  if (!state || !entry) return state;
  state.activity = [...(state.activity ?? []), entry].slice(-MAX_ACTIVITY);
  return state;
}

/** Who did it: "rigo", "dev" (the chat that owns the items), "helper" (another chat) or "agent". */
export function actorKind(entry, ownerThread) {
  if (entry.by !== "agent") return "rigo";
  if (!entry.actor) return "agent";
  return entry.actor === ownerThread ? "dev" : "helper";
}

/** The chat's latest log lines, each with its actor kind: what the Work Items view sends. */
export function activityView(state, ownerThread, limit = VIEW_ACTIVITY) {
  return (state?.activity ?? [])
    .slice(-limit)
    .map((entry) => ({ ...entry, kind: actorKind(entry, ownerThread) }));
}

/**
 * GET /fleet/audit: the chat's actor-tagged log since a time (all of it without one), oldest
 * first, each line with its item's number and title.
 */
export function auditActivity(state, ownerThread, since = null) {
  const from = since ? Date.parse(since) : Number.NaN;
  const titles = new Map((state?.items ?? []).map((item) => [item.number, item.title]));
  return (state?.activity ?? [])
    .filter((entry) => !Number.isFinite(from) || Date.parse(entry.at) >= from)
    .map((entry) => ({
      ...entry,
      kind: actorKind(entry, ownerThread),
      title: entry.item === null ? null : (titles.get(entry.item) ?? null),
    }));
}
