// Work Items: whether anything is really running for a chat's items right now (the chat itself and
// each item's helper chats), from the machines' thread reports. The list says "Agent working" only
// when one of these runs, not because an item sits in the agent's lane. Pure.

import { runOf } from "./chatCrew.mjs";

// A helper hand-off's progress line starts with the helper's thread id ("thread:…: what it does").
const PROGRESS_THREAD = /^(thread:\S+?):\s/;

/** The helper chats an item names: its helper(s) and a helper hand-off's progress line. */
export function helperThreads(item) {
  const ids = [item?.helper, ...(item?.helpers ?? [])]
    .map((entry) => entry?.thread)
    .filter((id) => typeof id === "string" && id);
  if (item?.progress?.stage === "helper") {
    const match = PROGRESS_THREAD.exec(item.progress.text ?? "");
    if (match) ids.push(match[1]);
  }
  return [...new Set(ids)];
}

/** One thread's state: working / waiting / idle / done and when it last ran; null if unreported. */
function runEntry(place) {
  const run = runOf(place);
  if (run === null) return null;
  const thread = place.thread;
  return { run, at: thread.latestRunCompletedAt ?? thread.updatedAt ?? null };
}

/**
 * `{ chat, threads }`: the chat's own state and each open item's helper chats, by thread id. A
 * chat no machine reports is left out (unknown, not idle). `threads` is threadIndex(reports).
 */
export function itemRuns(threadId, state, threads) {
  const out = {};
  for (const item of state?.items ?? []) {
    if (item.stashed || item.status === "done") continue;
    for (const id of helperThreads(item)) {
      if (id in out) continue;
      const entry = runEntry(threads?.get(id));
      if (entry) out[id] = entry;
    }
  }
  return { chat: runEntry(threads?.get(threadId)), threads: out };
}
