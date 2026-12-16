// The web home screen (#16): where Rigo stands across every chat's Work Items, grouped by repo.
// Each chat shows its counts (needs you, in test, with the agent, ready to deploy), the items that
// need him, and its deploys. Built from the same documents as the Needs you list.

import { chatCrew, childThreads, parentChat } from "./chatCrew.mjs";
import { itemsApp } from "./needs.mjs";
import { passedWaiting } from "./releaseBatches.mjs";
import { itemSummary, waitingToDeploy } from "./workItems.mjs";

/** The most titles a chat lists per stage (in work, in test). */
export const MAX_TITLES = 3;
const MAX_TITLE = 70;
const short = (title) => (title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title);

const OPEN_DEPLOY = new Set(["requested", "running"]);

function why(summary) {
  if (summary.blocked) return summary.blocked;
  if (summary.toTest > 0) return `${summary.toTest} to test`;
  if (summary.questions > 0)
    return `${summary.questions} question${summary.questions > 1 ? "s" : ""}`;
  // marks to give (only needsYou with the flag on reaches here with these alone).
  if (summary.reviews > 0)
    return summary.reviews === 1 ? "a page to mark" : `${summary.reviews} pages to mark`;
  return "needs you";
}

const ms = (at) => {
  const parsed = typeof at === "string" ? Date.parse(at) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};

/**
 * Returns { repos: [{ app, chats }], totals }, repos with something for Rigo first. With `crew`
 * ({ threads, work, auditor }) each chat adds crew/moreCrew, inWork/inTest titles and, without a
 * repo, the dev thread it works for (`parent`); all capped.
 */

export function itemsHome(workItems, chats, nowMs = Date.now(), crew = null, options = {}) {
  // With the flag: the repo as Needs you names it, and how many questions each row holds.
  const clean = options.clean === true;
  const rows = [];
  const children = crew ? childThreads(crew.threads) : null;
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const items = (state?.items ?? []).filter((item) => !item.stashed);
    if (items.length === 0 && (state?.deploys ?? []).length === 0 && !state?.generalAsks) continue;
    const chat = chats.get(threadId) ?? null;
    const counts = {
      needsYou: 0,
      test: 0,
      agent: 0,
      added: 0,
      waiting: 0,
      parked: 0,
      done: 0,
      toDeploy: 0,
      // Passed and not live yet (the Deploys card's rule); toDeploy counts every undeployed Done.
      ready: 0,
    };
    const needsYou = [];
    const inWork = [];
    const inTest = [];
    let lastAt = state?.lastHumanAt ?? "";
    // The chat's real last activity: its own messages and runs, and any change to its items
    // (a progress note, a status, a block), not only comments.
    let activeMs = Math.max(ms(lastAt), ms(chat?.activeAt));
    for (const item of items) {
      const summary = itemSummary(item);
      // "In test" counts only what is Rigo's move; Test with nothing open is the agent's (#7).
      if (item.status === "done") counts.done += 1;
      else if (item.status === "waiting") counts.waiting += 1;
      else if (item.status === "parked") counts.parked += 1;
      else if (item.status === "test" && summary.move === "you") counts.test += 1;
      else if (item.status === "added" || item.status === "sorted") counts.added += 1;
      else counts.agent += 1;
      if (crew && item.status === "test" && summary.move === "you") inTest.push(item);
      else if (crew && item.status === "agent") inWork.push(item);
      const at = item.comments?.at(-1)?.at ?? item.createdAt ?? "";
      if (at > lastAt) lastAt = at;
      activeMs = Math.max(activeMs, ms(at), ms(item.updatedAt), ms(item.progress?.at));
      const snoozed = item.blocked?.snoozedUntil && Date.parse(item.blocked.snoozedUntil) > nowMs;
      if (summary.needsYou && !snoozed) {
        counts.needsYou += 1;
        needsYou.push({
          id: item.id,
          number: item.number,
          title: item.title,
          why: why(summary),
          urgent: Boolean(summary.blocked) && summary.blocked !== "issue",
          ...(clean ? { questions: Math.max(1, summary.questions ?? 0) } : {}),
        });
      }
    }
    // #90: the pinned Agent asks entry, when it holds a question for him (not a status count).
    const asks = state?.generalAsks ? itemSummary(state.generalAsks) : null;
    if (asks?.needsYou) {
      counts.needsYou += 1;
      needsYou.push({
        id: state.generalAsks.id,
        number: 0,
        title: state.generalAsks.title,
        general: true,
        why: why(asks),
        urgent: false,
        ...(clean ? { questions: Math.max(1, asks.questions ?? 0) } : {}),
      });
    }
    counts.toDeploy = waitingToDeploy(state ?? {}).length;
    counts.ready = passedWaiting(state ?? {}).length;
    const about =
      options.about && !chat?.title ? aboutItem(items, passedWaiting(state ?? {})) : null;
    const deploys = state?.deploys ?? [];
    const open = deploys.find((d) => OPEN_DEPLOY.has(d.status)) ?? null;
    const last = deploys.findLast((d) => d.status === "done" || d.status === "failed") ?? null;
    needsYou.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.number - b.number);
    rows.push({
      threadId,
      environmentId: chat?.environmentId ?? null,
      chat: chat?.title ?? null,
      ...(about ? { about } : {}),
      app: (clean ? itemsApp(state, options.apps) : state?.app) || null,
      counts,
      needsYou,
      deploy: open
        ? { status: open.status, urgency: open.urgency ?? "wait", at: open.requestedAt }
        : last
          ? { status: last.status, at: last.finishedAt ?? last.requestedAt }
          : null,
      lastAt: lastAt || null,
      activeAt: activeMs > 0 ? new Date(activeMs).toISOString() : null,
      ...(crew
        ? crewFields(threadId, state, inWork, inTest, { ...crew, children, workItems, nowMs })
        : {}),
    });
  }
  if (crew) noteHelperAsks(rows);
  const byApp = new Map();
  for (const row of rows) {
    const key = row.app ?? "";
    if (!byApp.has(key)) byApp.set(key, []);
    byApp.get(key).push(row);
  }
  const score = (list) => list.reduce((sum, row) => sum + row.counts.needsYou, 0);
  const latest = (list) =>
    list.reduce((max, row) => ((row.lastAt ?? "") > max ? row.lastAt : max), "");
  const repos = [...byApp.entries()]
    .map(([app, list]) => ({
      app: app || null,
      chats: list.sort(
        (a, b) =>
          b.counts.needsYou - a.counts.needsYou || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""),
      ),
    }))
    .sort(
      (a, b) =>
        Number(score(b.chats) > 0) - Number(score(a.chats) > 0) ||
        latest(b.chats).localeCompare(latest(a.chats)),
    );
  const totals = { needsYou: 0, test: 0, agent: 0, toDeploy: 0, ready: 0 };
  for (const row of rows) {
    totals.needsYou += row.counts.needsYou;
    totals.test += row.counts.test;
    totals.agent += row.counts.agent;
    totals.toDeploy += row.counts.toDeploy;
    totals.ready += row.counts.ready;
  }
  return { repos, totals };
}

/**
 * What names a chat whose title no machine reports any more (archived, deleted or old): its item
 * waiting for a release, else its newest open one, else its newest.
 */
function aboutItem(items, ready) {
  const newest = items.toSorted((a, b) => b.number - a.number);
  const item =
    newest.find((entry) => ready.includes(entry.number)) ??
    newest.find((entry) => entry.status !== "done") ??
    newest[0];
  return item ? { number: item.number, title: short(item.title) } : null;
}

// Building first (a helper on it), then the rest with the agent; newest first within each.
const BUILDING = new Set(["helper", "building"]);
const titles = (items) =>
  items
    .toSorted(
      (a, b) =>
        Number(BUILDING.has(b.progress?.stage)) - Number(BUILDING.has(a.progress?.stage)) ||
        b.number - a.number,
    )
    .slice(0, MAX_TITLES)
    .map((item) => ({ number: item.number, title: short(item.title) }));

function crewFields(threadId, state, inWork, inTest, context) {
  const { crew, more } = chatCrew({ threadId, state, ...context });
  const fields = {};
  if (crew.length > 0) fields.crew = crew;
  if (more > 0) fields.moreCrew = more;
  if (inWork.length > 0) fields.inWork = titles(inWork);
  if (inTest.length > 0) fields.inTest = titles(inTest);
  if (!state?.app) {
    const parent = parentChat(threadId, context);
    if (parent) fields.parent = parent;
  }
  return fields;
}

/** A helper chat's own questions for Rigo show on its line in its dev thread's crew. */
function noteHelperAsks(rows) {
  const asks = new Map(
    rows.filter((row) => row.counts.needsYou > 0).map((row) => [row.threadId, row.counts.needsYou]),
  );
  if (asks.size === 0) return;
  for (const row of rows)
    for (const member of row.crew ?? []) {
      const count = asks.get(member.thread);
      if (count) member.asks = count;
    }
}
