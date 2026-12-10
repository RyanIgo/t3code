/**
 * Fleet hub: the fleet audit (#31). Checks the repo pages' way of working: every open chat is one
 * of a repo's agents (or a ticket's), every repo with agents has a home machine, nightly runs don't
 * pile up chats, Work Items keep moving. Also the GitHub tidying the hub does itself.
 * Pure: takes the desk notes and the machines' open chats, returns findings and changes.
 */

const DAY = 86_400_000;
const AGENT_ROLES = new Set([
  "frontend",
  "developer",
  "maintenance",
  "support",
  "project",
  "monitoring",
]);
const SUPPORT_DAYS = 7;
const OLD_ROLES = new Set(["planner", "work", "helper"]);
const NIGHTLY = /nightly[ -]sync/i;
const QUIET_DAYS = 3;
const STASH_DAYS = 14;
const HELD = new Set(["waiting", "parked", "done"]);

function days(at, now) {
  const ms = Date.parse(at ?? "");
  return Number.isFinite(ms) ? (now - ms) / DAY : null;
}

export function refOf(url) {
  const match = String(url ?? "").match(/github\.com\/[^/]+\/([^/]+)\/(?:issues|pull)\/(\d+)/);
  return match ? `${match[1]}#${match[2]}` : null;
}

function openSpan(work) {
  return (work.items ?? []).findLast((span) => span.until === null)?.url ?? null;
}

/** The app each repo's items carry, when (nearly) all of them agree: for items with none set. */
export function repoApps(items) {
  const counts = new Map();
  for (const item of items) {
    if (!item.app || !item.repo) continue;
    const byApp = counts.get(item.repo) ?? new Map();
    byApp.set(item.app, (byApp.get(item.app) ?? 0) + 1);
    counts.set(item.repo, byApp);
  }
  const apps = new Map();
  for (const [repo, byApp] of counts) {
    const total = [...byApp.values()].reduce((sum, count) => sum + count, 0);
    const [app, count] = [...byApp].toSorted((a, b) => b[1] - a[1])[0];
    if (count / total >= 0.9) apps.set(repo, app);
  }
  return apps;
}

/** Field changes the hub makes itself: an app from the repo, In Progress once a chat leads it. */
export function tidyChanges(view, notes) {
  const items = view.items ?? [];
  const apps = repoApps(items);
  const led = new Set(
    Object.values(notes?.work ?? {})
      .filter((work) => work.role !== "planner" && work.role !== "helper")
      .map(openSpan)
      .filter(Boolean),
  );
  const changes = [];
  for (const item of items) {
    if (item.state !== "open") {
      if (item.status && item.status !== "Done") {
        changes.push({ itemId: item.itemId, field: "Status", value: "Done", url: item.url });
      }
      continue;
    }
    if (!item.app && apps.has(item.repo)) {
      changes.push({
        itemId: item.itemId,
        field: "App",
        value: apps.get(item.repo),
        url: item.url,
      });
    }
    if (item.status === "Todo" && led.has(item.url)) {
      changes.push({ itemId: item.itemId, field: "Status", value: "In Progress", url: item.url });
    }
  }
  return changes;
}

/**
 * Every rule break, as { kind, app, rule, detail, threadId?, fix }. `kind` is what was checked
 * (Chat, Agent, Nightly, Work item, Decision); `fix` says who fixes it and how.
 * `chats` are the open chats the machines report ({ threadId, title, app, machine }); `presence`
 * is every chat the machines have reported, archived ones included (chatPresence).
 */
export function auditDesk(notes, chats = [], presence = new Map(), now = Date.now()) {
  const work = notes?.work ?? {};
  const projects = notes?.projects ?? {};
  const findings = [];
  const add = (finding) => findings.push({ app: null, detail: "", ...finding });
  const ticketChats = new Set(
    Object.values(notes?.tickets ?? {})
      .filter((t) => t.agent && t.state !== "closed")
      .map((t) => t.agent),
  );

  // Chats: each open chat on a repo is one of its agents or a ticket's.
  for (const chat of chats) {
    const role = work[chat.threadId]?.role ?? null;
    const base = { app: chat.app ?? null, threadId: chat.threadId, detail: chat.title ?? "" };
    if (NIGHTLY.test(chat.title ?? "")) continue;
    if (role && OLD_ROLES.has(role)) {
      add({
        ...base,
        kind: "Chat",
        rule: `Old-flow ${role} chat still open on ${chat.machine ?? "a machine"}`,
        fix: "Rigo: archive it in T3 once its work is on the repo page",
      });
    } else if (chat.app && !role && !ticketChats.has(chat.threadId)) {
      add({
        ...base,
        kind: "Chat",
        rule: "Chat with no agent type",
        fix: "Rigo: give it a type on the repo page (Support for a one-off fix), or archive it",
      });
    } else if (role === "support") {
      const open = days(work[chat.threadId].supportSince, now);
      if (open !== null && open > SUPPORT_DAYS) {
        add({
          ...base,
          kind: "Chat",
          rule: `Support chat open ${Math.floor(open)} days`,
          fix: "Its agent: fold what's left into the backlog; Rigo: archive it",
        });
      }
    }
  }

  // Agents: a repo with agents has a home machine; an agent's chat isn't archived.
  const appsWithAgents = new Set();
  for (const [threadId, entry] of Object.entries(work)) {
    if (!AGENT_ROLES.has(entry?.role) || !entry.app) continue;
    appsWithAgents.add(entry.app);
    // Support and Project chats end (a fix, a go-live); an archived one is finished, not a problem.
    if (!["support", "project"].includes(entry.role) && presence.get(threadId)?.archived) {
      add({
        kind: "Agent",
        app: entry.app,
        threadId,
        rule: `${entry.role} agent's chat is archived`,
        fix: "Rigo: clear its type on the repo page, or reopen the chat",
      });
    }
  }
  for (const app of [...appsWithAgents].toSorted()) {
    if (!projects[app]?.machine) {
      add({
        kind: "Agent",
        app,
        rule: "Repo has agents but no home machine",
        fix: "Agent: desk.mjs page set machine <name>",
      });
    }
  }

  // Nightly: one chat per machine, not one per run.
  const nightly = new Map();
  for (const chat of chats) {
    if (!NIGHTLY.test(chat.title ?? "")) continue;
    const key = chat.machine ?? "unknown machine";
    nightly.set(key, [...(nightly.get(key) ?? []), chat]);
  }
  for (const [machine, list] of nightly) {
    if (list.length <= 1) continue;
    add({
      kind: "Nightly",
      rule: `${list.length} nightly-sync chats open on ${machine}`,
      detail: list.map((chat) => chat.title).join(" · "),
      fix: "Bind the nightly task to one chat with no new workspace, then archive the rest",
    });
  }

  // Work Items: open ones keep moving; a stash is looked at within two weeks.
  for (const [threadId, state] of Object.entries(notes?.workItems ?? {})) {
    for (const item of state?.items ?? []) {
      const base = {
        kind: "Work item",
        app: state.app ?? null,
        threadId,
        detail: `#${item.number} ${item.title}`,
      };
      const quiet = days(item.updatedAt ?? item.createdAt, now);
      if (item.stashed) {
        if (quiet !== null && quiet > STASH_DAYS) {
          add({
            ...base,
            rule: `Stashed and untouched ${Math.floor(quiet)} days`,
            fix: "Rigo: unstash it or close it",
          });
        }
        continue;
      }
      if (HELD.has(item.status)) continue;
      if (quiet !== null && quiet > QUIET_DAYS) {
        add({
          ...base,
          rule: `No update in ${Math.floor(quiet)} days`,
          fix: "Its agent: post progress, or park it with a reason",
        });
      }
    }
  }

  // Decisions: an open one gets answered or retired.
  for (const [id, decision] of Object.entries(notes?.decisions ?? {})) {
    if (decision.answer) continue;
    const waited = days(decision.createdAt, now);
    if (waited !== null && waited > 2) {
      add({
        kind: "Decision",
        app: decision.app,
        detail: decision.question,
        threadId: decision.threadId,
        rule: `Unanswered ${Math.floor(waited)} days`,
        fix: `Rigo: answer, or its agent: retire ${id}`,
      });
    }
  }
  return findings;
}
