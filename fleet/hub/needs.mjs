// The global Needs you list (#27): everything agents raised to Rigo across every chat (an
// approval, a question, being stuck, an issue), release batches waiting for his approval (#68),
// failed deploys and (#84) deploys that went live, as an FYI that clears once seen; newest first. Normal
// back-and-forth stays on each chat's Work Items and never shows here.

import { projectApp } from "./chatSummary.mjs";
import { needsYouCount, testCardsWaiting } from "./oneAsk.mjs";
import { ROLE_NAMES } from "./projects.mjs";
import { byNeedOrder, itemLive, typeOf } from "./needTypes.mjs";
import { lastAgentAt, stallOf } from "./stalls.mjs";
import { HOLD_STATUSES, openChatAsks, withAsks, withDevThread } from "./workItems.mjs";

/** The chat's role key from its record ("developer"), else null. */
export const roleKey = (state) => String(state?.record ?? "").split("|")[1] || null;

/**
 * An entry carries its type (blocking, question, pre-release, post-release), the agent's why
 * and recommendation, and the chat's role for the order.
 */
function withType(need, type, raised) {
  need.type = type;
  if (raised?.why) need.why = raised.why;
  if (raised?.rec) need.rec = raised.rec;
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
export function needsList(workItems, chats, nowMs, apps = new Map(), extra = []) {
  // Typed entries, post-release ones held until live, in NEED_ORDER.
  // #80: the auditor's contract breaks and false claims (accountabilityNeeds), already shaped.
  const needs = extra.map((need) => withType({ ...need }, typeOf(need, "blocking"), need));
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
    };
    for (const item of state?.items ?? []) {
      const raised = item.blocked;
      // Waiting and Parked fold away with their reason (#7); what was raised before waits too.
      if (!raised || raised.answeredAt || item.stashed || HOLD_STATUSES.includes(item.status))
        continue;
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
            options: raised.options ?? [],
            at: raised.at,
          },
          raisedType,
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
            item: null,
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
        ),
        ask.snoozedUntil,
      );
    }
    // #68: a release batch the dev thread proposed waits on Rigo's Approve, on the phone too.
    for (const batch of state?.batches ?? []) {
      if (batch.status !== "proposed") continue;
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
            text: `Release batch #${batch.number} waiting for your approval: ${batch.summary} (${batch.items.map((n) => `#${n}`).join(", ")}).${unpassed}`,
            options: ["Approve", "Decline"],
            at: batch.proposedAt,
          },
          "pre-release",
        ),
        batch.snoozedUntil,
      );
    }
    for (const deploy of state?.deploys ?? []) {
      // Rigo, 2026-12-14: a status-only update (a deploy that went live) stays in the chat,
      // off Needs you and the phone.
      if (deploy.status !== "failed" || deploy.ackedAt) continue;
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
            text: `Deploy #${deploy.number} failed${deploy.summary ? `: ${deploy.summary}` : ""}`,
            options: [],
            at: deploy.finishedAt ?? deploy.requestedAt,
          },
          "blocking",
        ),
        deploy.snoozedUntil,
      );
    }
  }
  // In NEED_ORDER (needTypes.mjs).
  needs.sort(byNeedOrder);
  // soonest back first.
  later.sort((a, b) => a.until.localeCompare(b.until));
  // #95: the one Needs you number (with its groups), the same on every screen.
  return {
    needs,
    snoozed: later.length,
    later,
    count: needsYouCount(needs, testCardsWaiting(workItems)),
  };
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
