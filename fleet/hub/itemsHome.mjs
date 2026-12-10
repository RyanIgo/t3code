// The web home screen (#16): where Rigo stands across every chat's Work Items, grouped by repo.
// Each chat shows its counts (needs you, in test, with the agent, ready to deploy), the items that
// need him, and its deploys. Built from the same documents as the Needs you list.

import { itemSummary, waitingToDeploy } from "./workItems.mjs";

const OPEN_DEPLOY = new Set(["requested", "running"]);

function why(summary) {
  if (summary.blocked) return summary.blocked;
  if (summary.toTest > 0) return `${summary.toTest} to test`;
  if (summary.questions > 0)
    return `${summary.questions} question${summary.questions > 1 ? "s" : ""}`;
  return "needs you";
}

/**
 * `chats` maps a thread id to what the machines reported about it ({ environmentId, title }).
 * Returns { repos: [{ app, chats: [...] }], totals }, repos with something for Rigo first.
 */
export function itemsHome(workItems, chats, nowMs = Date.now()) {
  const rows = [];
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
    };
    const needsYou = [];
    let lastAt = state?.lastHumanAt ?? "";
    for (const item of items) {
      const summary = itemSummary(item);
      // "In test" counts only what is Rigo's move; Test with nothing open is the agent's (#7).
      if (item.status === "done") counts.done += 1;
      else if (item.status === "waiting") counts.waiting += 1;
      else if (item.status === "parked") counts.parked += 1;
      else if (item.status === "test" && summary.move === "you") counts.test += 1;
      else if (item.status === "added" || item.status === "sorted") counts.added += 1;
      else counts.agent += 1;
      const at = item.comments?.at(-1)?.at ?? item.createdAt ?? "";
      if (at > lastAt) lastAt = at;
      const snoozed = item.blocked?.snoozedUntil && Date.parse(item.blocked.snoozedUntil) > nowMs;
      if (summary.needsYou && !snoozed) {
        counts.needsYou += 1;
        needsYou.push({
          id: item.id,
          number: item.number,
          title: item.title,
          why: why(summary),
          urgent: Boolean(summary.blocked) && summary.blocked !== "issue",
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
      });
    }
    counts.toDeploy = waitingToDeploy(state ?? {}).length;
    const deploys = state?.deploys ?? [];
    const open = deploys.find((d) => OPEN_DEPLOY.has(d.status)) ?? null;
    const last = deploys.findLast((d) => d.status === "done" || d.status === "failed") ?? null;
    needsYou.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.number - b.number);
    rows.push({
      threadId,
      environmentId: chat?.environmentId ?? null,
      chat: chat?.title ?? null,
      app: state?.app ?? null,
      counts,
      needsYou,
      deploy: open
        ? { status: open.status, urgency: open.urgency ?? "wait", at: open.requestedAt }
        : last
          ? { status: last.status, at: last.finishedAt ?? last.requestedAt }
          : null,
      lastAt: lastAt || null,
    });
  }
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
  const totals = { needsYou: 0, test: 0, agent: 0, toDeploy: 0 };
  for (const row of rows) {
    totals.needsYou += row.counts.needsYou;
    totals.test += row.counts.test;
    totals.agent += row.counts.agent;
    totals.toDeploy += row.counts.toDeploy;
  }
  return { repos, totals };
}
