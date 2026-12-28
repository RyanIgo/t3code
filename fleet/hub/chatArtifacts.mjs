// A chat's Artifacts pop-up: charter sets (the charter Work Item, its milestones as plan and
// schedule, its definitions) and pages published from the chat, each with a status on its ladder,
// kept per chat in the notes' chatArtifacts section. Rigo's private notes live in myNotes.mjs. Pure.

import { CHARTER_MARK, isCharter, milestonesOf } from "./charters.mjs";

export const DROPPED_CHARTER_MARK = "CHARTER (dropped)";

/** A charter set's steps; the last three are Inactive. */
export const CHARTER_STATUSES = [
  "draft",
  "for-review",
  "reviewed",
  "in-progress",
  "done",
  "replaced",
  "dropped",
];
/** A feature write-up's: Reviewed is the record (Inactive), Dropped won't be built. */
export const WRITEUP_STATUSES = ["draft", "for-review", "reviewed", "dropped"];
const INACTIVE = new Set(["done", "replaced", "dropped"]);

/** An artifact nobody gave a status, untouched this long, waits under Inactive. */
export const UNMARKED_ACTIVE_MS = 14 * 86_400_000;

/** Only Rigo marks a charter or write-up Reviewed (his approval). */
export const RIGO_ONLY_STATUSES = new Set(["reviewed"]);

export const isActive = (group, status) => {
  if (status === null) return false;
  if (group === "short" && status === "reviewed") return false;
  return !INACTIVE.has(status);
};

const LABELS = {
  outcome: /^outcome$/i,
  inScope: /^in scope$/i,
  outOfScope: /^out of scope$/i,
  milestones: /^milestones$/i,
  risks: /^(?:assumptions, concerns, clarifications|risks(?: and concerns)?)$/i,
  definitions: /^definitions$/i,
};

/** A charter's details as its labelled parts ("Outcome: …", "In scope: …"), text kept as written. */
export function charterParts(details) {
  const parts = {};
  let current = null;
  for (const raw of String(details ?? "").split("\n")) {
    const line = raw.trim();
    if (line === CHARTER_MARK || line === DROPPED_CHARTER_MARK) continue;
    const head = line.match(/^([A-Za-z][A-Za-z ,]{1,48}):\s*(.*)$/);
    const key = head ? Object.keys(LABELS).find((name) => LABELS[name].test(head[1].trim())) : null;
    if (key) {
      current = key;
      parts[key] = head[2];
    } else if (current && line) parts[current] = `${parts[current]}\n${line}`;
  }
  return parts;
}

/** Splits on `separator` outside parentheses, so "a (b; c); d" is two entries. */
function splitOutside(text, separator) {
  const pieces = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(separator, at)) {
      pieces.push(text.slice(start, at));
      start = at + separator.length;
    }
  }
  pieces.push(text.slice(start));
  return pieces;
}

/** Lines starting "- ", else "a | b", else "a; b" (outside parentheses), as a list. */
export function listOf(text) {
  if (!text) return [];
  const byLine = String(text)
    .split("\n")
    .map((line) => line.replace(/^[-•]\s*/, "").trim())
    .filter(Boolean);
  const whole = byLine.join(" ");
  const pieces =
    byLine.length > 1 ? byLine : splitOutside(whole, whole.includes(" | ") ? " | " : "; ");
  return pieces.map((piece) => piece.trim()).filter(Boolean);
}

/** "Term: meaning | Rule · old tables: …" as terms and meanings. */
export function definitionsOf(text) {
  return listOf(text).map((entry) => {
    const at = entry.indexOf(": ");
    return at > 0
      ? { term: entry.slice(0, at).trim(), meaning: entry.slice(at + 2).trim() }
      : { term: entry, meaning: "" };
  });
}

/** "M1 Where the split stands (~2h)" → its label, name and estimate. */
function plannedMilestones(text) {
  return listOf(text).map((entry) => {
    const match = entry.match(/^(M\d+)\s+(.*?)(?:\s*\((~?[\d.]+\s*h)[^)]*\))?$/i);
    return match
      ? { label: match[1].toUpperCase(), title: match[2].trim(), estimate: match[3] ?? null }
      : { label: null, title: entry, estimate: null };
  });
}

const OPEN_AT_RIGO = (item) =>
  (item.comments ?? []).some((c) => c.kind === "question" && !c.answer && !c.withdrawnAt) ||
  Boolean(item.blocked && !item.blocked.answeredAt);
const STARTED = new Set(["agent", "test", "done", "waiting"]);

/** Where a charter set stands from its Work Items alone. */
export function derivedCharterStatus(charter, milestones) {
  if (String(charter.details ?? "").includes(DROPPED_CHARTER_MARK)) return "dropped";
  if (milestones.length > 0 && milestones.every((m) => m.status === "done")) return "done";
  if (milestones.some((m) => STARTED.has(m.status))) return "in-progress";
  if (OPEN_AT_RIGO(charter)) return "for-review";
  if ((charter.comments ?? []).some((c) => c.kind === "decided")) return "reviewed";
  return "draft";
}

/**
 * The status shown: a way out (Replaced, Dropped) set on the hub wins; otherwise the further of
 * what was set and what the Work Items show, so a set marked Reviewed moves on to In progress.
 */
export function charterStatus(stored, derived) {
  if (stored === "replaced" || stored === "dropped") return stored;
  if (derived === "dropped") return derived;
  if (!stored) return derived;
  const rank = (status) => CHARTER_STATUSES.indexOf(status);
  return rank(stored) >= rank(derived) ? stored : derived;
}

const titleOf = (item) =>
  String(item.title ?? "")
    .split("\n")[0]
    .replace(CHARTER_MARK, "")
    .trim();
const artifactIdIn = (text) => String(text ?? "").match(/\/a\/([a-z0-9]{12})\b/)?.[1] ?? null;

function milestoneState(milestone, firstOpen) {
  if (!milestone) return "planned";
  if (milestone.status === "done") return "done";
  if (milestone.status === "test") return "at-your-test";
  if (milestone.status === "waiting" || milestone.status === "parked") return "waiting";
  if (milestone.status === "agent") return "in-progress";
  return milestone === firstOpen ? "next" : "planned";
}

/** One charter set as the pop-up shows it. */
export function charterSet(charter, items, stored) {
  const parts = charterParts(charter.details);
  const milestones = milestonesOf(charter, items);
  const planned = plannedMilestones(parts.milestones);
  const firstOpen = milestones.find((m) => m.status !== "done") ?? null;
  // The plan is the charter's milestone list, each matched to its Work Item by its "M<n>" label.
  const byLabel = (label) =>
    label
      ? milestones.find((m) => new RegExp(`^${label}\\b`, "i").test(String(m.title ?? "")))
      : undefined;
  const rows = planned.map((plan) => {
    const item = byLabel(plan.label);
    return {
      label: plan.label,
      title: plan.title,
      estimate: plan.estimate,
      number: item?.number ?? null,
      state: milestoneState(item, firstOpen),
    };
  });
  for (const item of milestones) {
    if (rows.some((row) => row.number === item.number)) continue;
    rows.push({
      label: null,
      title: titleOf(item),
      estimate: null,
      number: item.number,
      state: milestoneState(item, firstOpen),
    });
  }
  const derived = derivedCharterStatus(charter, milestones);
  return {
    number: charter.number,
    title: titleOf(charter).replace(/^Charter:\s*/i, ""),
    status: charterStatus(stored?.status ?? null, derived),
    page: artifactIdIn(charter.link),
    outcome: parts.outcome?.trim() ?? "",
    inScope: listOf(parts.inScope),
    outOfScope: listOf(parts.outOfScope),
    risks: listOf(parts.risks),
    definitions: definitionsOf(parts.definitions),
    milestones: rows,
    updatedAt: charter.updatedAt ?? null,
  };
}

/** The Work Items that link to an artifact page (its link or details), by number. */
function itemsLinking(items, id) {
  const pattern = new RegExp(`/a/${id}\\b`);
  return items
    .filter((item) => pattern.test(String(item.link ?? "")) || pattern.test(item.details ?? ""))
    .map((item) => item.number)
    .toSorted((a, b) => a - b);
}

/**
 * A chat's Artifacts pop-up: its charter sets and its artifact pages (a charter's own page is
 * part of its set; any other page whose title starts "Charter" is long term too).
 */
export function chatArtifacts({ state, artifacts, stored, nowMs }) {
  const items = (state?.items ?? []).filter((item) => !item.stashed);
  const charterItems = items.filter(
    (item) => isCharter(item) || String(item.details ?? "").includes(DROPPED_CHARTER_MARK),
  );
  const charters = charterItems
    .map((item) => charterSet(item, items, stored?.charters?.[item.number]))
    .toSorted((a, b) => b.number - a.number);
  const charterPages = new Set(charters.map((set) => set.page).filter(Boolean));
  const pages = (artifacts ?? [])
    .filter((artifact) => !charterPages.has(artifact.id))
    .map((artifact) => {
      const group = /^charter\b/i.test(artifact.title ?? "") ? "long" : "short";
      const set = stored?.artifacts?.[artifact.id]?.status ?? null;
      const fresh = nowMs - Date.parse(artifact.updatedAt ?? "") < UNMARKED_ACTIVE_MS;
      return {
        id: artifact.id,
        title: artifact.title,
        updatedAt: artifact.updatedAt ?? null,
        group,
        status: set ?? (fresh ? "draft" : null),
        items: itemsLinking(items, artifact.id),
      };
    })
    .toSorted((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { charters, artifacts: pages };
}

/**
 * Sets a status in the notes (doc.chatArtifacts[thread]); answers an error or null. `rigo`: the
 * request is Rigo's own signed-in page.
 */
export function setArtifactStatus(doc, body, { rigo, by, at }) {
  const thread = typeof body?.thread === "string" ? body.thread.slice(0, 200) : "";
  if (!thread) return "Name the chat (thread).";
  const status = String(body?.status ?? "");
  const artifact =
    typeof body?.artifact === "string" && /^[a-z0-9]{12}$/.test(body.artifact)
      ? body.artifact
      : null;
  const charter = Number.isInteger(body?.charter) ? body.charter : null;
  if ((artifact === null) === (charter === null)) return "Name one artifact or one charter.";
  const ladder = charter !== null || body?.group === "long" ? CHARTER_STATUSES : WRITEUP_STATUSES;
  if (!ladder.includes(status)) return `Status must be one of: ${ladder.join(", ")}.`;
  if (RIGO_ONLY_STATUSES.has(status) && !rigo) return "Only Rigo marks it Reviewed.";
  if (charter !== null) {
    const state = doc.workItems?.[thread];
    if (!(state?.items ?? []).some((item) => item.number === charter && isCharter(item)))
      return `No charter #${charter} in this chat.`;
  }
  doc.chatArtifacts ??= {};
  const entry = (doc.chatArtifacts[thread] ??= {});
  const section = charter !== null ? (entry.charters ??= {}) : (entry.artifacts ??= {});
  section[charter ?? artifact] = { status, at, by };
  return null;
}

/**
 * The chat's living doc: the newest doc published from it (its charter and plan), as the chat's
 * doc button shows it, with each tab's key, title and the version that last changed it. Null: none.
 */
export function chatDoc(summaries, thread) {
  const docs = (summaries ?? []).filter(
    (summary) => summary.kind === "doc" && summary.thread?.threadId === thread,
  );
  const newest = docs.toSorted((a, b) =>
    String(b.createdAt ?? b.updatedAt ?? "").localeCompare(
      String(a.createdAt ?? a.updatedAt ?? ""),
    ),
  )[0];
  if (!newest) return null;
  return {
    id: newest.id,
    title: newest.title,
    version: newest.version,
    updatedAt: newest.updatedAt ?? null,
    tabs: (newest.tabs ?? []).map(({ key, title, version }) => ({ key, title, version })),
  };
}
