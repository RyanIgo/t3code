// The global Needs you list (#27): everything agents raised to Rigo across every chat (an
// approval, a question, being stuck, an issue), release batches waiting for his approval (#68),
// failed deploys and (#84) deploys that went live, as an FYI that clears once seen; newest first. Normal
// back-and-forth stays on each chat's Work Items and never shows here.

import { projectApp } from "./chatSummary.mjs";
import { needsYouCount, testCardsWaiting } from "./oneAsk.mjs";
import { ROLE_NAMES } from "./projects.mjs";
import { passedAt } from "./releaseBatches.mjs";
import { releaseOfDeploy } from "./deployPick.mjs";
import { entryView } from "./entryHistory.mjs";
import { nextKey, nextReady, olderKey, olderWaits } from "./nextRelease.mjs";
import { byNeedOrder, itemLive, sameQuestion, typeOf } from "./needTypes.mjs";
import { releasePutAway, settleKeyOf, withSettleKeys } from "./settledAsks.mjs";
import { lastAgentAt, stallOf } from "./stalls.mjs";
import { HOLD_STATUSES, openChatAsks, withAsks, withDevThread } from "./workItems.mjs";

/** The chat's role key from its record ("developer"), else null. */
export const roleKey = (state) => String(state?.record ?? "").split("|")[1] || null;

/**
 * An entry carries its type (blocking, question, pre-release, post-release), the agent's why
 * and recommendation, and the chat's role for the order.
 */
/** Allow asks: links to the chat's Work Items a question names ("item #4"), opened in its chat. */
export function itemLinks(need, raised) {
  if (!Array.isArray(raised?.itemRefs) || !need.environmentId || !need.threadId) return [];
  const chat = `/${need.environmentId}/${encodeURIComponent(need.threadId)}`;
  return raised.itemRefs.map((n) => ({ label: `Item #${n}`, url: `${chat}?item=${n}` }));
}

function withType(need, type, raised) {
  need.type = type;
  if (raised?.why) need.why = raised.why;
  if (raised?.rec) need.rec = raised.rec;
  // Entry rules: what each choice does, and what the answer changes.
  if (Array.isArray(raised?.choices)) need.choices = raised.choices;
  if (raised?.changes) need.changes = raised.changes;
  if (Array.isArray(raised?.background)) need.background = raised.background;
  if (Array.isArray(raised?.steps)) need.steps = raised.steps;
  // Allow asks: the links to what it names (a commit, a page).
  const links = [...(Array.isArray(raised?.links) ? raised.links : []), ...itemLinks(need, raised)];
  if (links.length) need.links = links;
  return need;
}

/** Which of the repo's agents a chat is ("Front-end developer"), from its record; else null. */
export const agentName = (state) => ROLE_NAMES[String(state?.record ?? "").split("|")[1]] ?? null;

/**
 * The repo page a chat's Work Items belong to: its record's app, else the project name they were
 * saved with, resolved the way the repo pages resolve it (`apps` is chatSummary's projectApps).
 */
export function itemsApp(state, apps = new Map()) {
  const recordApp = String(state?.record ?? "").split("|")[0];
  return recordApp || projectApp(apps, state?.app);
}

/**
 * where an entry belongs on the one list: its repo (the chat's, else its ticket's or its dev
 * thread's) and its group inside the repo: the ticket a ticket chat works on, the dev thread a
 * helper works for, the repo agent asking, else the chat itself. `key` is stable across reads.
 */
export function needPlace(
  threadId,
  state,
  { workItems = {}, apps, tickets = [], parentOf, chats },
) {
  const ticket = tickets.find((entry) => entry?.agent === threadId && entry.state !== "closed");
  const parent = ticket ? null : (parentOf?.(threadId) ?? null);
  const parentState = parent ? workItems[parent] : null;
  const repo =
    itemsApp(state, apps) ||
    ticket?.app ||
    (parentState ? itemsApp(parentState, apps) : null) ||
    null;
  if (ticket)
    return {
      repo,
      group: { kind: "ticket", key: `ticket:${ticket.id}`, name: ticket.title, ticket: ticket.id },
    };
  if (parent)
    return {
      repo,
      group: {
        kind: "helper",
        key: `chat:${parent}`,
        name: agentName(parentState) ?? chats?.get(parent)?.title ?? parentState?.chatTitle ?? null,
        threadId: parent,
      },
    };
  const agent = agentName(state);
  if (agent) return { repo, group: { kind: "agent", key: `agent:${roleKey(state)}`, name: agent } };
  return {
    repo,
    group: {
      kind: "chat",
      key: `chat:${threadId}`,
      name: chats?.get(threadId)?.title ?? state?.chatTitle ?? null,
      threadId,
    },
  };
}

/** an item approval that only says "approve batch #n", next to batch #n's own entry. */
export function echoesBatch(raised, state) {
  if (raised?.kind !== "approval") return false;
  const named = /\bbatch #?(\d+)\b/i.exec(String(raised.text ?? ""));
  return Boolean(named) && (state?.batches ?? []).some((b) => b.number === Number(named[1]));
}

/** a deploy hold ("Go-ahead to deploy: …") offers Approve and Decline. */
export const isDeployHold = (raised) =>
  Boolean(raised?.deployHold) || /^Go-ahead to deploy:/.test(String(raised?.text ?? ""));
const holdOptions = (raised) =>
  isDeployHold(raised) && !(raised.options ?? []).length
    ? ["Approve", "Decline"]
    : (raised.options ?? []);

/** a deploy that changed nothing isn't a failure ("No change made: …"). */
export const noChangeDeploy = (deploy) => /^\s*no change\b/i.test(String(deploy?.summary ?? ""));

const URGENT = new Set(["approval", "question", "stuck"]);
const PHONE = new Set(["approval", "question"]);

/** Whether Rigo can act on what was raised from his phone (#2): the agent's say, else derived. */
export function whereFor(raised) {
  if (raised.notPhoneAt) return "computer";
  if (raised.where === "phone" || raised.where === "computer") return raised.where;
  return PHONE.has(raised.kind) ? "phone" : "computer";
}

/**
 * `chats` maps a thread id to what the machines reported about it ({ environmentId, title,
 * machine }); `apps` names each project's repo page (chatSummary's projectApps); `extra` are
 * entries raised outside a chat's Work Items (the auditor's findings, #80).
 * Returns the alerts showing now, how many are snoozed, and (#95) the one Needs you count.
 */
export function needsList(workItems, chats, nowMs, apps = new Map(), extra = [], options = {}) {
  // With the flag: stale and duplicate entries stay off, and each entry says its repo and group.
  const clean = options.clean === true;
  // With the entry rules: built batch entries, and the same question from two chats is one entry.
  const rules = options.rules === true;
  // A release ask he put away ("Already answered") stays off until it changes.
  const putAway = (state, batch, release) =>
    options.settles === true && releasePutAway(state, batch, release);
  // Typed entries, post-release ones held until live, in NEED_ORDER.
  // #80: the auditor's contract breaks and false claims (accountabilityNeeds), already shaped.
  // With the option: an auditor's finding counts under its audited chat's repo, as Me counts it.
  const placed = (need) => {
    if (!options.findingRepo || !need.auditedChat) return need;
    const state = workItems?.[need.auditedChat];
    const place = needPlace(need.auditedChat, state, { ...options, workItems, apps, chats });
    return place.repo ? { ...need, repo: place.repo, app: place.repo } : need;
  };
  const needs = extra.map((need) => withType({ ...placed(need) }, typeOf(need, "blocking"), need));
  // what Rigo put off with Later, each with when it comes back (the phone's snoozed count).
  const later = [];
  /** Lists `need`, or holds it in `later` while its snooze runs. */
  const put = (need, snoozedUntil) => {
    if (snoozedUntil && Date.parse(snoozedUntil) > nowMs)
      later.push({ ...need, until: new Date(Date.parse(snoozedUntil)).toISOString() });
    else needs.push(need);
  };
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const chat = chats.get(threadId) ?? null;
    const where = {
      threadId,
      environmentId: chat?.environmentId ?? null,
      // #98 gap 7: the chat's last known name once its machine stops reporting it.
      chat: chat?.title ?? state?.chatTitle ?? null,
      app: itemsApp(state, apps),
      // Which of the repo's agents is asking ("Front-end developer"), from the chat's record.
      agent: agentName(state),
      // The machine the chat runs on (#13): every chat link in the panel names it.
      machine: chat?.machine ?? null,
      // The role key, for the order (developer and maintenance first within a type).
      role: roleKey(state),
      ...(clean ? needPlace(threadId, state, { ...options, workItems, apps, chats }) : {}),
    };
    // a ticket's or helper's chat with no repo of its own takes its ticket's or dev thread's.
    if (clean && where.repo) where.app = where.repo;
    for (const item of state?.items ?? []) {
      const raised = item.blocked;
      // Waiting and Parked fold away with their reason (#7); what was raised before waits too.
      if (!raised || raised.answeredAt || item.stashed || HOLD_STATUSES.includes(item.status))
        continue;
      // a Done item needs nothing more, and an approval echoing a batch is the batch's.
      if (clean && (item.status === "done" || echoesBatch(raised, state))) continue;
      if (rules && item.status === "done") continue;
      // #74: a helper's question waits on its dev thread until escalated.
      if (withDevThread(raised)) continue;
      // A post-release ask waits, unseen, until its item's deploy is live.
      const raisedType = typeOf(raised, "blocking");
      if (raisedType === "post-release" && !itemLive(state, item)) continue;
      put(
        withType(
          {
            id: `${threadId}:${item.id}`,
            ...where,
            item: { id: item.id, number: item.number, title: item.title },
            kind: raised.kind,
            urgent: URGENT.has(raised.kind),
            where: whereFor(raised),
            text: raised.text,
            options: clean ? holdOptions(raised) : (raised.options ?? []),
            at: raised.at,
          },
          clean && isDeployHold(raised) ? "pre-release" : raisedType,
          raised,
        ),
        raised.snoozedUntil,
      );
    }
    // #68: a helper still quiet 20 minutes after its dev thread was woken about it.
    for (const item of state?.items ?? []) {
      if (stallOf(item, nowMs) !== "flag") continue;
      const quiet = Math.round((nowMs - Date.parse(lastAgentAt(item))) / 60_000);
      put(
        withType(
          {
            id: `${threadId}:${item.id}:stall-${item.stallWokeAt}`,
            ...where,
            item: { id: item.id, number: item.number, title: item.title },
            stalled: true,
            kind: "stuck",
            urgent: true,
            where: "computer",
            text: `Stalled: the helper on #${item.number} hasn't checked in for ${quiet} min, and the dev thread didn't move it after being told${item.progress?.text ? ` (last: ${item.progress.text})` : ""}. To move it: open the dev thread and have it restart the helper or hand the item to a new one.`,
            options: [],
            at: item.stallWokeAt,
          },
          "blocking",
        ),
        item.stallSnoozedUntil,
      );
    }
    // Questions the agent asked on a Work Item (`items ask`), or on the chat's pinned Agent asks
    // entry (`items ask-general`, #90): each one is his to answer.
    for (const item of withAsks(state)) {
      if (item.stashed || item.status === "done") continue;
      for (const card of item.comments ?? []) {
        if (card.kind !== "question" || card.answer || card.withdrawnAt) continue;
        if (withDevThread(card)) continue;
        if ((card.escalatedAt ?? card.at) <= (item.handedBackAt ?? "")) continue;
        // A held item's questions wait with it (Everything else), as its block does: counted
        // only where they are listed.
        if (HOLD_STATUSES.includes(item.status)) continue;
        const cardType = typeOf(card, "question");
        if (cardType === "post-release" && !itemLive(state, item)) continue;
        put(
          withType(
            {
              id: `${threadId}:${item.id}:q-${card.id}`,
              ...where,
              item: item.general
                ? { id: item.id, number: item.number, title: item.title, general: true }
                : { id: item.id, number: item.number, title: item.title },
              question: card.id,
              kind: "question",
              urgent: true,
              where: card.notPhoneAt ? "computer" : "phone",
              text: card.text,
              options: card.options ?? [],
              at: card.at,
            },
            cardType,
            card,
          ),
          card.snoozedUntil,
        );
      }
    }
    // #54: questions the agent left only in its chat reply.
    for (const ask of openChatAsks(state)) {
      put(
        withType(
          {
            id: `${threadId}:chat-${ask.id}`,
            ...where,
            // An Allow ask names the item it is about, so the entry links it.
            item: ask.item ?? null,
            chatAsk: ask.id,
            kind: "question",
            urgent: true,
            where: "phone",
            text: ask.text,
            // #93: an op waiting on Rigo's OK offers Allow / Decline.
            options: ask.options ?? [],
            at: ask.at,
          },
          "question",
          ask,
        ),
        ask.snoozedUntil,
      );
    }
    // #68: a release batch the dev thread proposed waits on Rigo's Approve, on the phone too.
    const next = nextReady(state ?? {});
    if (next && !putAway(state, nextKey(next.number), next))
      put(
        withType(
          {
            id: `${threadId}:release-${next.number}`,
            ...where,
            item: null,
            batch: nextKey(next.number),
            ...releaseEntry(state, next.number, next.items),
            at: next.items
              .map((n) => passedAt(state.items.find((entry) => entry.number === n)))
              .reduce((a, b) => (a > b ? a : b), ""),
          },
          "pre-release",
        ),
        state.nextRelease?.snoozedUntil,
      );
    for (const batch of state?.batches ?? []) {
      if (batch.status !== "proposed") continue;
      if (!batch.notPassed?.length) {
        const waits = olderWaits(state, batch);
        if (waits.unpassed.length || waits.blockers.length) continue;
        if (putAway(state, olderKey(batch.id), batch)) continue;
        put(
          withType(
            {
              id: `${threadId}:batch-${batch.id}`,
              ...where,
              item: null,
              // Not the batch's own id: a page from before the flag sends Deploy as a decline.
              batch: olderKey(batch.id),
              ...releaseEntry(state, batch.number, batch.items),
              at: batch.proposedAt,
            },
            "pre-release",
          ),
          batch.snoozedUntil,
        );
        continue;
      }
      if (putAway(state, batch.id, batch)) continue;
      const unpassed = batch.notPassed?.length
        ? ` ${batch.notPassed.map((n) => `#${n}`).join(", ")} hasn't passed.`
        : "";
      put(
        withType(
          {
            id: `${threadId}:batch-${batch.id}`,
            ...where,
            item: null,
            batch: batch.id,
            kind: "approval",
            urgent: true,
            where: "phone",
            text: `Release ${batch.number} waiting for your approval: ${batch.summary} (${batch.items.map((n) => `#${n}`).join(", ")}).${unpassed}`,
            options: ["Approve", "Decline"],
            at: batch.proposedAt,
          },
          "pre-release",
          rules ? batchFields(batch, state) : null,
        ),
        batch.snoozedUntil,
      );
    }
    for (const deploy of state?.deploys ?? []) {
      // Rigo, 2026-12-14: a status-only update (a deploy that went live) stays in the chat,
      // off Needs you and the phone.
      if (deploy.status !== "failed" || deploy.ackedAt) continue;
      if (clean && noChangeDeploy(deploy)) continue;
      put(
        withType(
          {
            id: `${threadId}:deploy-${deploy.id}`,
            ...where,
            item: null,
            deploy: deploy.id,
            kind: "issue",
            urgent: false,
            where: "computer",
            text: `${releaseOfDeploy(state, deploy) !== null ? `Release ${releaseOfDeploy(state, deploy)}` : `Deploy #${deploy.number}`} failed${deploy.summary ? `: ${deploy.summary}` : ""}`,
            options: [],
            at: deploy.finishedAt ?? deploy.requestedAt,
          },
          "blocking",
        ),
        deploy.snoozedUntil,
      );
    }
  }
  // Entry rules: a chat blocked on a prompt in T3 itself (an approval or a question there), with
  // nothing else on the list: it waits for him in the chat.
  if (rules)
    for (const wait of options.waiting ?? []) {
      if ([...needs, ...later].some((need) => need.threadId === wait.threadId)) continue;
      const state = workItems?.[wait.threadId];
      const chat = chats.get(wait.threadId) ?? null;
      const place = clean
        ? needPlace(wait.threadId, state, { ...options, workItems, apps, chats })
        : {};
      const app = place.repo || itemsApp(state, apps) || wait.app || null;
      put(
        withType(
          {
            id: `${wait.threadId}:waiting-${wait.requestId}`,
            threadId: wait.threadId,
            environmentId: chat?.environmentId ?? null,
            chat: chat?.title ?? state?.chatTitle ?? wait.title ?? null,
            agent: agentName(state),
            machine: chat?.machine ?? null,
            role: roleKey(state),
            ...place,
            app,
            ...(clean ? { repo: app } : {}),
            item: null,
            chatWaiting: wait.requestId,
            kind: "stuck",
            urgent: true,
            where: "phone",
            text:
              wait.kind === "user_input"
                ? "Waiting in the chat for your answer"
                : "Waiting in the chat for your approval",
            options: [],
            at: wait.at,
          },
          "blocking",
        ),
        null,
      );
    }
  if (rules) mergeTwins(needs);
  // Entry history: each entry's stable id, its history, and whether it is being rewritten.
  if (options.history === true) withHistory(needs, workItems);
  if (options.settles === true) withSettleKeys(needs);
  // In NEED_ORDER (needTypes.mjs).
  needs.sort(byNeedOrder);
  // soonest back first.
  later.sort((a, b) => a.until.localeCompare(b.until));
  // #95: the one Needs you number (with its groups), the same on every screen.
  const count = needsYouCount(needs, testCardsWaiting(workItems));
  // the same count per repo, every chat of it included (tickets, helpers, extra dev chats).
  if (clean) count.byRepo = countByRepo(needs, workItems, apps, options);
  return { needs, snoozed: later.length, later, count };
}

/** Entry history: adds entryId, history and rewriting to each entry that has them. */
export function withHistory(entries, workItems) {
  for (const entry of entries) {
    const view = entryView(workItems, entry);
    if (view) Object.assign(entry, view);
  }
  return entries;
}

/** One press ships it: every item listed, sent back with the press (checkPress refuses a change). */
function releaseEntry(state, number, items) {
  const title = (n) => (state?.items ?? []).find((item) => item.number === n)?.title ?? "";
  return {
    release: { number, items: items.map((n) => ({ number: n, title: title(n) })) },
    kind: "approval",
    urgent: false,
    where: "phone",
    text: `Release ${number} is ready to deploy`,
    options: ["Deploy"],
  };
}

/** Entry rules: a release batch's entry, built from the batch: what each answer does and ships. */
function batchFields(batch, state) {
  const titled = (batch.items ?? []).map((n) => {
    const title = (state?.items ?? []).find((item) => item.number === n)?.title;
    return title ? `#${n} ${title}` : `#${n}`;
  });
  const unpassed = batch.notPassed?.length
    ? `${batch.notPassed.map((n) => `#${n}`).join(", ")} hasn't passed its test card yet.`
    : null;
  return {
    choices: [
      { label: "Approve", does: "the dev thread cuts the batch and its release helper deploys it" },
      { label: "Decline", does: "nothing ships; the items stay on the dev branch" },
    ],
    changes: `Goes live: ${titled.join(", ")}`.slice(0, 300),
    ...(unpassed ? { why: unpassed } : {}),
  };
}

// What Rigo answers with: a question card, a chat ask, or what an item raised.
const ANSWERABLE = new Set(["question", "approval"]);

const twinnable = (need) =>
  ANSWERABLE.has(need.kind) &&
  need.batch === undefined &&
  need.deploy === undefined &&
  !need.stalled &&
  !(typeof need.chatAsk === "string" && /^Allow\? /.test(need.text ?? ""));

/**
 * Entry rules: the same question asked by two chats of one repo is one entry, the first asked;
 * the others ride on it as `alsoFrom` (answering it answers them too: twinAnswers).
 */
function mergeTwins(needs) {
  const kept = [];
  for (const need of [...needs].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    if (!twinnable(need)) continue;
    const first = kept.find(
      (other) =>
        other.threadId !== need.threadId &&
        (other.repo ?? other.app) === (need.repo ?? need.app) &&
        (need.repo ?? need.app) &&
        sameQuestion(other.text, need.text),
    );
    if (!first) {
      kept.push(need);
      continue;
    }
    first.alsoFrom = [
      ...(first.alsoFrom ?? []),
      {
        id: need.id,
        threadId: need.threadId,
        chat: need.chat,
        agent: need.agent,
        item: need.item,
        ...(need.question !== undefined ? { question: need.question } : {}),
        ...(need.chatAsk !== undefined ? { chatAsk: need.chatAsk } : {}),
        text: need.text,
        at: need.at,
      },
    ];
    needs.splice(needs.indexOf(need), 1);
  }
}

/** The Work Items write that answers `need` with `answer` (as Rigo's Needs you sends it). */
export function needAnswerBody(need, answer) {
  if (typeof need?.chatAsk === "string")
    return { op: "chat-ask-answer", chatAsk: need.chatAsk, answer };
  const item = need?.item?.id ?? need?.item ?? undefined;
  if (typeof need?.question === "string")
    return { op: "answer", item, question: need.question, answer };
  return { op: "block-answer", item, answer };
}

const ANSWER_OPS = new Set(["answer", "block-answer", "chat-ask-answer"]);

/** The twins "Already answered" on one entry also puts away: [{ threadId, body }]. */
export function twinSettles(needs, threadId, body) {
  const need = (needs ?? []).find(
    (entry) =>
      entry.threadId === threadId && entry.settleKey && entry.settleKey === String(body?.entry),
  );
  return (need?.alsoFrom ?? [])
    .map((twin) => ({ threadId: twin.threadId, entry: settleKeyOf(twin) }))
    .filter((twin) => twin.entry)
    .map((twin) => ({ threadId: twin.threadId, body: { op: "ask-settled", entry: twin.entry } }));
}

/**
 * Entry rules: the twins Rigo's answer in chat `threadId` also answers: [{ threadId, body }].
 * A skip or snooze isn't an answer, so it answers nothing else.
 */
export function twinAnswers(needs, threadId, body) {
  if (!ANSWER_OPS.has(body?.op)) return [];
  const answer = String(body.answer ?? "").trim();
  if (!answer || /^skip\b/i.test(answer)) return [];
  const asked = (need) => {
    const target = needAnswerBody(need, answer);
    return (
      need.threadId === threadId &&
      target.op === body.op &&
      String(target.item ?? "") === String(body.item ?? "") &&
      String(target.question ?? "") === String(body.question ?? "") &&
      String(target.chatAsk ?? "") === String(body.chatAsk ?? "")
    );
  };
  const need = (needs ?? []).find(asked);
  return (need?.alsoFrom ?? []).map((twin) => ({
    threadId: twin.threadId,
    body: needAnswerBody(twin, answer),
  }));
}

/** { repo: count } in needsYouCount's shape, test cards by their chat's repo. */
function countByRepo(needs, workItems, apps, options) {
  const byRepo = {};
  const tests = {};
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const { repo } = needPlace(threadId, state, { ...options, workItems, apps });
    const cards = testCardsWaiting({ [threadId]: state });
    if (repo && cards) tests[repo] = (tests[repo] ?? 0) + cards;
  }
  const repos = new Set([...needs.map((need) => need.repo).filter(Boolean), ...Object.keys(tests)]);
  for (const repo of repos)
    byRepo[repo] = needsYouCount(
      needs.filter((need) => need.repo === repo),
      tests[repo] ?? 0,
    );
  return byRepo;
}

const SNOOZE_OPS = new Set([
  "snooze",
  "question-snooze",
  "chat-ask-snooze",
  "release-snooze",
  "deploy-snooze",
]);

/** #99: whether a Work Items write is a snooze, which goes through POST /fleet/snooze instead. */
export const isSnoozeWrite = (body) =>
  SNOOZE_OPS.has(body?.op) || (body?.op === "stall-ack" && body?.until != null);

/**
 * #99: the Work Items change that snoozes a Needs you entry until a time (POST /fleet/snooze
 * { need }): a stall, a chat's question, an item's question card, a release batch or a
 * failed deploy, else what was raised.
 */
export function needSnoozeBody(need, until) {
  const item = need?.item?.id ?? need?.item ?? undefined;
  if (need?.stalled === true) return { op: "stall-ack", item, until };
  if (typeof need?.batch === "string") return { op: "release-snooze", batch: need.batch, until };
  if (typeof need?.deploy === "string") return { op: "deploy-snooze", deploy: need.deploy, until };
  if (typeof need?.chatAsk === "string")
    return { op: "chat-ask-snooze", chatAsk: need.chatAsk, until };
  if (typeof need?.question === "string")
    return { op: "question-snooze", item, question: need.question, until };
  return { op: "snooze", item, until };
}
