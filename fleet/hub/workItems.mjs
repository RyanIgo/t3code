// Work Items: a chat's bugs, fixes and features, each with its own comments; beside the Page.
// Stored as doc.workItems[threadId]. Pure (state, op, context) -> result, so the hub previews
// a change before saving it, like workPage.mjs.

export const ITEM_TYPES = ["bug", "fix", "feature"];
export const ITEM_STATUSES = ["added", "sorted", "agent", "test", "done"];
// Release stages of an item's code flag (the flag itself lives in the code and changes with a
// deploy): Dev builds only, then live for the hub owner only, then everyone.
export const FLAG_STAGES = ["dev", "me", "everyone"];
// How the chat's agent works the list: hands-on (itself, in the chat), realtime (background
// helpers, told right away) or later (saved; nothing is sent until Rigo hands it over, or the
// daily pickup at `laterTime` does).
export const WORK_MODES = ["handson", "realtime", "later"];
const OLD_MODES = { interactive: "handson", async: "realtime", queue: "later" };
export const DEFAULT_LATER_TIME = "19:00";
// Where the agent is with an item, between picking it up and handing it back as test cards.
export const PROGRESS_STAGES = ["planned", "helper", "building", "merged"];
// What the agent (or its helper) raises to Rigo when it can't go on alone.
export const BLOCK_KINDS = ["stuck", "approval", "question"];
const LATER_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const modeOf = (mode) => (WORK_MODES.includes(mode) ? mode : (OLD_MODES[mode] ?? "handson"));
const MAX_CHANGES = 8;
const FLAG_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

// What each side may post in an item's comments. Rigo's input is raw data (notes, shots, voice,
// pass/fail, answers); the agent answers only with checks to test, questions with choices, and
// its reading of the review.
const HUMAN_KINDS = ["note", "shot", "voice"];
const AGENT_KINDS = ["test", "question", "interpretation", "note"];

const MAX = {
  title: 200,
  text: 4000,
  field: 1000,
  images: 12,
  options: 6,
  option: 120,
  items: 500,
};

const clip = (value, max) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
const optional = (value, max) => {
  const text = clip(value, max);
  return text === "" ? null : text;
};
const IMAGE_ID = /^[a-f0-9]{24}\.(png|jpg|gif|webp)$/;
const images = (list) =>
  Array.isArray(list)
    ? [...new Set(list.map(String).filter((id) => IMAGE_ID.test(id)))].slice(0, MAX.images)
    : [];
const isAgent = (by) => by === "agent";

export function emptyItems() {
  return {
    nextNumber: 1,
    items: [],
    version: 0,
    humanVersion: 0,
    agentSeen: 0,
    mode: "handson",
    laterTime: DEFAULT_LATER_TIME,
    lastPickupAt: null,
  };
}

function findItem(state, ref) {
  const key = String(ref ?? "").replace(/^#/, "");
  return state.items.find((item) => item.id === key || String(item.number) === key) ?? null;
}

/** The latest result of each test card in an item: Map<commentId, "pass" | "fail">. */
export function testResults(item) {
  const results = new Map();
  for (const comment of item.comments) {
    // A withdrawn card is history, not a check: it doesn't count either way.
    if (comment.kind === "test" && !comment.withdrawnAt && !results.has(comment.id))
      results.set(comment.id, null);
    if (comment.kind === "result" && results.has(comment.testId))
      results.set(comment.testId, comment.outcome);
  }
  return results;
}

/** Open questions: question cards nobody has answered. */
/** A test card by id, or by a unique prefix of at least 4 characters. */
function findTest(item, ref) {
  const key = String(ref ?? "").trim();
  const tests = item.comments.filter((c) => c.kind === "test");
  const exact = tests.find((c) => c.id === key);
  if (exact) return { test: exact };
  const matches = key.length >= 4 ? tests.filter((c) => c.id.startsWith(key)) : [];
  if (matches.length === 1) return { test: matches[0] };
  return {
    error:
      matches.length > 1
        ? `More than one check starts with ${key}.`
        : "No such check on this item.",
  };
}

/** Whether Rigo has passed or failed this card. */
const hasResult = (item, test) =>
  item.comments.some((c) => c.kind === "result" && c.testId === test.id);

// Rigo's "Back to agent" parks what was waiting on him then: untested checks and open questions
// posted before it no longer count as his, until the agent posts something new.
const afterHandBack = (item, comment) => comment.at > (item.handedBackAt ?? "");

const openQuestions = (item) =>
  item.comments.filter((c) => c.kind === "question" && !c.answer && afterHandBack(item, c)).length;

/** Untested checks still waiting on Rigo (not withdrawn, not parked by "Back to agent"). */
function pendingTests(item) {
  const results = testResults(item);
  return item.comments.filter(
    (c) => c.kind === "test" && results.get(c.id) === null && afterHandBack(item, c),
  );
}

/** A short view of an item for lists: counts that say whether it needs Rigo. */
export function itemSummary(item) {
  const results = [...testResults(item).values()];
  const toTest = pendingTests(item).length;
  const questions = openQuestions(item);
  const blocked = item.blocked && !item.blocked.answeredAt ? item.blocked.kind : null;
  return {
    tests: results.length,
    toTest,
    failed: results.filter((r) => r === "fail").length,
    questions,
    blocked,
    needsYou: item.status !== "done" && (toTest > 0 || questions > 0 || Boolean(blocked)),
  };
}

// Status follows the cards: a new test card puts the item in Test (even after an older fail), a
// fail with nothing newer sends it back to its agent, parked checks leave it with the agent, and
// all tests passed with no open question makes it Done.
function settleStatus(item) {
  const results = testResults(item);
  if (results.size === 0) return;
  const lastFailAt = item.comments
    .filter((c) => c.kind === "result" && c.outcome === "fail" && results.get(c.testId) === "fail")
    .reduce((latest, c) => (c.at > latest ? c.at : latest), "");
  const pending = pendingTests(item);
  const outcomes = [...results.values()];
  if (lastFailAt && pending.some((c) => c.at > lastFailAt)) item.status = "test";
  else if (outcomes.includes("fail")) item.status = "agent";
  else if (pending.length > 0) item.status = "test";
  else if (outcomes.includes(null)) item.status = "agent";
  else item.status = openQuestions(item) === 0 ? "done" : "test";
}

// `what` is a short line for the agent ("failed: header overlaps"); Rigo's changes are kept on
// the item until the agent reads them, so the chat can be told exactly what changed.
function touch(state, item, at, by, what) {
  state.version += 1;
  if (!isAgent(by)) {
    state.humanVersion = state.version;
    state.lastHumanAt = at;
  }
  if (item) {
    item.updatedAt = at;
    item.updatedBy = by;
    if (!isAgent(by) && what) {
      item.lastHumanAt = at;
      // Rigo answered on the item: whatever was raised to him is his to have seen.
      if (item.blocked) item.blocked = { ...item.blocked, answeredAt: at };
    }
    // A switch flipped twice (flag, pin, stash) reads as its latest position, not both.
    const toggle = (text) =>
      /^(flag o|pinned|unpinned|stashed|unstashed)/.exec(text)?.[1]?.replace(/^un/, "");
    if (!isAgent(by) && what)
      item.changes = [
        ...(item.changes ?? []).filter(
          (change) => toggle(what) === undefined || toggle(change.what) !== toggle(what),
        ),
        { version: state.version, what: clip(what, 160) },
      ]
        .filter((change) => change.version > seenOf(state, item))
        .slice(-MAX_CHANGES);
  }
}
/** The last change version the agent has read on this item. */
const seenOf = (state, item) => item.agentSeen ?? state.agentSeen ?? 0;
const firstLine = (text) => String(text ?? "").split("\n")[0];

/**
 * One change to a chat's items: create, update, status, comment, result (pass/fail a test card),
 * answer (a question card) or remove. Returns { state, item?, comment? } or { error }.
 */
export function changeItems(current, body, { at, by, id }) {
  const state = structuredClone(current ?? emptyItems());
  state.items ??= [];
  const op = body?.op;
  if (op === "create") {
    const title = clip(body.title, MAX.title);
    if (!title) return { error: "A work item needs a title." };
    if (state.items.length >= MAX.items) return { error: "This chat has too many items." };
    const type = ITEM_TYPES.includes(body.type) ? body.type : "bug";
    const item = {
      id,
      number: state.nextNumber,
      type,
      title,
      details: optional(body.details, MAX.text),
      area: optional(body.area, 60)?.replace(/^@/, "") ?? null,
      link: optional(body.link, MAX.field),
      right: optional(body.right, MAX.field),
      images: images(body.images),
      urgent: body.urgent === true,
      // Features ship behind their release flag by default; Rigo switches it per item.
      flagged: typeof body.flagged === "boolean" ? body.flagged : type === "feature",
      status: "added",
      createdAt: at,
      createdBy: by,
      updatedAt: at,
      updatedBy: by,
      comments: [],
    };
    state.nextNumber += 1;
    state.items.push(item);
    touch(state, item, at, by, "new item");
    return { state, item };
  }

  if (op === "later") {
    if (isAgent(by)) return { error: "Only Rigo sets when Later is picked up." };
    if (!LATER_TIME.test(String(body.time ?? ""))) return { error: "time is HH:MM (24-hour)" };
    state.laterTime = body.time;
    if (body.zone !== undefined) {
      if (!validZone(body.zone)) return { error: "zone is a time zone like America/New_York" };
      state.laterZone = body.zone;
    }
    touch(state, null, at, by);
    return { state };
  }
  if (op === "handover") {
    // Rigo hands saved (Later) feedback to the agent: one item, or all of it (`item` omitted).
    if (isAgent(by)) return { error: "Only Rigo hands feedback over." };
    const targets = body.item
      ? [findItem(state, body.item)].filter(Boolean)
      : state.items.filter((entry) => unreadChanges(entry, seenOf(state, entry)).length > 0);
    if (body.item && targets.length === 0)
      return { error: `No work item ${body.item} in this chat.` };
    for (const entry of targets) entry.handedAt = at;
    if (!body.item) state.lastPickupAt = at;
    state.version += 1;
    state.humanVersion = state.version;
    return { state, handed: targets.map((entry) => entry.number) };
  }
  if (op === "told") {
    // A window told the agent about changes up to `version` itself, so the hub doesn't again.
    if (isAgent(by)) return { error: "Only Rigo's windows record what the agent was told." };
    const version = Number(body.version);
    if (!Number.isInteger(version) || version < 0) return { error: "version is a number" };
    state.toldVersion = Math.max(state.toldVersion ?? 0, Math.min(version, state.version));
    return { state };
  }
  if (op === "mode") {
    if (isAgent(by)) return { error: "Only Rigo switches how the agent works." };
    if (!WORK_MODES.includes(body.mode)) return { error: `mode is ${WORK_MODES.join(", ")}` };
    state.mode = body.mode;
    touch(state, null, at, by);
    return { state };
  }

  const item = findItem(state, body?.item);
  if (!item) return { error: `No work item ${body?.item ?? ""} in this chat.` };

  if (op === "update") {
    if ("title" in body) {
      const title = clip(body.title, MAX.title);
      if (!title) return { error: "A work item needs a title." };
      item.title = title;
    }
    if ("type" in body) {
      if (!ITEM_TYPES.includes(body.type)) return { error: "type is bug, fix or feature" };
      item.type = body.type;
    }
    for (const [field, max] of [
      ["details", MAX.text],
      ["link", MAX.field],
      ["right", MAX.field],
    ])
      if (field in body) item[field] = optional(body[field], max);
    if ("area" in body) item.area = optional(body.area, 60)?.replace(/^@/, "") ?? null;
    if ("urgent" in body) item.urgent = body.urgent === true;
    if ("images" in body) item.images = images(body.images);
    touch(state, item, at, by, "edited");
    return { state, item };
  }
  if (op === "status") {
    if (!ITEM_STATUSES.includes(body.status))
      return { error: `status is one of ${ITEM_STATUSES.join(", ")}` };
    item.status = body.status;
    touch(state, item, at, by, `moved to ${body.status}`);
    return { state, item };
  }
  if (op === "remove") {
    state.items = state.items.filter((other) => other !== item);
    touch(state, null, at, by);
    return { state, item };
  }
  if (op === "comment") {
    const allowed = isAgent(by) ? AGENT_KINDS : HUMAN_KINDS;
    const kind = body.kind ?? "note";
    if (!allowed.includes(kind))
      return { error: `${isAgent(by) ? "Agents" : "You"} can post ${allowed.join(", ")}.` };
    const text = clip(body.text, MAX.text);
    const pictures = images(body.images);
    if (!text && pictures.length === 0) return { error: "A comment needs text or a picture." };
    const comment = { id, kind, by, at, text, images: pictures };
    if (kind === "question") {
      const options = Array.isArray(body.options)
        ? body.options
            .map((o) => clip(o, MAX.option))
            .filter(Boolean)
            .slice(0, MAX.options)
        : [];
      if (options.length < 2) return { error: "A question needs at least two options." };
      comment.options = options;
      comment.answer = null;
    }
    if (kind === "test" && !text) return { error: "A test card needs what to check." };
    if (kind === "test") comment.pass = optional(body.pass, MAX.field);
    item.comments.push(comment);
    settleStatus(item);
    touch(state, item, at, by, `${kind}: ${firstLine(text) || "a picture"}`);
    return { state, item, comment };
  }
  if (op === "result") {
    if (isAgent(by)) return { error: "Only Rigo passes or fails a check." };
    const test = item.comments.find((c) => c.id === body.test && c.kind === "test");
    if (!test) return { error: "No such check on this item." };
    if (test.withdrawnAt) return { error: "That check was withdrawn." };
    if (body.outcome !== "pass" && body.outcome !== "fail")
      return { error: "outcome is pass or fail" };
    const comment = {
      id,
      kind: "result",
      by,
      at,
      testId: test.id,
      outcome: body.outcome,
      text: clip(body.text, MAX.text),
      images: images(body.images),
    };
    item.comments.push(comment);
    settleStatus(item);
    touch(
      state,
      item,
      at,
      by,
      `${body.outcome === "pass" ? "passed" : "failed"} "${firstLine(test.text)}"${comment.text ? `: ${firstLine(comment.text)}` : ""}`,
    );
    return { state, item, comment };
  }
  if (op === "answer") {
    const question = item.comments.find((c) => c.id === body.question && c.kind === "question");
    if (!question) return { error: "No such question on this item." };
    const answer = clip(body.answer, MAX.field);
    if (!answer) return { error: "An answer needs text." };
    question.answer = { text: answer, by, at };
    settleStatus(item);
    touch(state, item, at, by, `answered "${firstLine(question.text)}": ${answer}`);
    return { state, item, comment: question };
  }
  if (op === "flag") {
    // The agent names the flag it put the work behind; only Rigo approves a stage.
    const flag = { name: item.flag?.name ?? null, approved: item.flag?.approved ?? "dev" };
    if ("name" in body) {
      const name = body.name === null || body.name === "" ? null : String(body.name).trim();
      if (name !== null && !FLAG_NAME.test(name))
        return { error: "A flag name is lowercase letters, digits and dashes." };
      flag.name = name;
    }
    let what = null;
    if ("flagged" in body) {
      if (isAgent(by)) return { error: "Only Rigo decides whether an item ships behind a flag." };
      item.flagged = body.flagged === true;
      what = item.flagged
        ? "flag on: build it behind its release flag"
        : "flag off: no release flag";
    }
    if ("stage" in body) {
      if (isAgent(by)) return { error: "Only Rigo approves a release stage." };
      if (!FLAG_STAGES.includes(body.stage))
        return { error: `stage is one of ${FLAG_STAGES.join(", ")}` };
      if (item.stashed && body.stage !== "dev")
        return { error: "Unstash the item before approving its release." };
      flag.approved = body.stage;
      flag.approvedAt = at;
      what = `release approved for ${body.stage}`;
    }
    item.flag = flag;
    touch(state, item, at, by, what);
    return { state, item };
  }
  if (op === "progress") {
    if (!isAgent(by)) return { error: "Progress is the agent's report." };
    if (!PROGRESS_STAGES.includes(body.stage))
      return { error: `stage is one of ${PROGRESS_STAGES.join(", ")}` };
    const text = clip(body.text, MAX.field);
    item.progress = { stage: body.stage, text, at };
    if (item.status === "added" || item.status === "sorted") item.status = "agent";
    if (text)
      item.comments.push({ id, kind: "note", by, at, text: `${body.stage}: ${text}`, images: [] });
    touch(state, item, at, by);
    return { state, item };
  }
  if (op === "block") {
    // The agent or a helper raises something it can't settle alone; `clear` takes it down.
    if (!isAgent(by)) return { error: "Only the agent raises a block." };
    if (body.clear === true) {
      delete item.blocked;
      touch(state, item, at, by);
      return { state, item };
    }
    if (!BLOCK_KINDS.includes(body.kind))
      return { error: `kind is one of ${BLOCK_KINDS.join(", ")}` };
    const text = clip(body.text, MAX.field);
    if (!text) return { error: "Say what you need." };
    item.blocked = { kind: body.kind, text, at, answeredAt: null };
    item.comments.push({ id, kind: "note", by, at, text: `${body.kind}: ${text}`, images: [] });
    touch(state, item, at, by);
    return { state, item };
  }
  if (op === "replace-test" || op === "withdraw-test") {
    // The agent fixes or takes back a check it posted, until Rigo has tested it. The old wording
    // is kept on the card (`history`); a withdrawn card stays, struck through, out of the count.
    if (!isAgent(by)) return { error: "Only the agent changes the checks it posted." };
    const found = findTest(item, body.test);
    if (found.error) return { error: found.error };
    const { test } = found;
    if (test.withdrawnAt) return { error: "That check was already withdrawn." };
    if (hasResult(item, test))
      return { error: "Rigo already tested that check; post a new one instead." };
    if (op === "withdraw-test") {
      test.withdrawnAt = at;
      test.withdrawReason = optional(body.reason, MAX.field);
    } else {
      const text = "text" in body ? clip(body.text, MAX.text) : test.text;
      if (!text) return { error: "A test card needs what to check." };
      test.history = [
        ...(test.history ?? []),
        { at: test.editedAt ?? test.at, text: test.text, pass: test.pass ?? null },
      ].slice(-10);
      test.text = text;
      if ("pass" in body) test.pass = optional(body.pass, MAX.field);
      test.editedAt = at;
    }
    settleStatus(item);
    touch(state, item, at, by);
    return { state, item, comment: test };
  }
  if (op === "handback") {
    // Rigo has nothing more on this item for now: it leaves Needs you and goes to the agent.
    if (isAgent(by)) return { error: "Only Rigo hands an item back." };
    item.handedBackAt = at;
    if (item.status !== "done") item.status = "agent";
    touch(
      state,
      item,
      at,
      by,
      "back to you: Rigo is done reviewing this for now. Act on his results and notes; the checks he didn't test are parked, so post new or replaced cards when there's something for him to look at",
    );
    return { state, item };
  }
  if (op === "seen") {
    // Rigo opened the item: the agent's replies so far are read. Not a change for the agent.
    if (isAgent(by)) return { error: "Only Rigo marks agent replies read." };
    item.rigoSeenAt = at;
    return { state, item };
  }
  if (op === "pin" || op === "stash") {
    if (isAgent(by)) return { error: "Only Rigo pins or stashes an item." };
    const on = body.on !== false;
    if (op === "pin") item.pinned = on;
    else {
      item.stashed = on;
      // A stashed item can't ship by accident: its release goes back to Dev.
      if (on) {
        item.pinned = false;
        if (item.flag) item.flag = { ...item.flag, approved: "dev", approvedAt: at };
      }
    }
    touch(
      state,
      item,
      at,
      by,
      op === "pin" ? (on ? "pinned" : "unpinned") : on ? "stashed" : "unstashed",
    );
    return { state, item };
  }
  return {
    error:
      "op is create, update, status, comment, result, answer, flag, pin, stash, remove, mode, later, handover, progress, block, seen, handback, replace-test or withdraw-test",
  };
}

/** Rigo's changes to an item the agent hasn't read yet, oldest first. */
export function unreadChanges(item, agentSeen) {
  return (item.changes ?? []).filter((change) => change.version > (agentSeen ?? 0));
}

/**
 * The agent read the list. In Later mode it has read only what Rigo handed over; the rest stays
 * saved (and unread) until he does. Returns whether anything changed.
 */
export function markAgentRead(state, at = new Date().toISOString()) {
  if (!state) return false;
  const later = modeOf(state.mode) === "later";
  let changed = false;
  for (const item of state.items ?? []) {
    if (later && !item.handedAt) {
      // Keep this item's saved feedback unread; pin its seen mark so the chat-wide one can move.
      if (item.agentSeen === undefined) item.agentSeen = state.agentSeen ?? 0;
      continue;
    }
    if (item.agentSeen !== state.version || item.handedAt) changed = true;
    if (unreadChanges(item, seenOf(state, item)).length > 0) item.pickedUpAt = at;
    item.agentSeen = state.version;
    delete item.handedAt;
  }
  if ((state.agentSeen ?? 0) !== state.version) changed = true;
  state.agentSeen = state.version;
  return changed;
}

/** The list view: each item with its summary, whether it ships flagged, and what's unread. */
/** Where Later's daily pickup runs when the browser never said (Rigo's office). */
export const DEFAULT_LATER_ZONE = "America/New_York";
/** How long Rigo's changes must sit still before the agent is woken, so a burst is one message. */
const WAKE_QUIET_MS = 10_000;

function validZone(zone) {
  if (typeof zone !== "string" || zone === "" || zone.length > 64) return false;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}

// How far `zone`'s wall clock is ahead of UTC at instant `ms`.
function zoneOffsetMs(zone, ms) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, Number(part.value)]),
  );
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return wall - Math.floor(ms / 1000) * 1000;
}

/** Today's pickup slot (laterTime on today's date in Rigo's zone), as epoch ms. */
export function pickupSlot(laterTime, zone, nowMs) {
  const where = validZone(zone) ? zone : DEFAULT_LATER_ZONE;
  const [hours, minutes] = (LATER_TIME.test(laterTime ?? "") ? laterTime : DEFAULT_LATER_TIME)
    .split(":")
    .map(Number);
  const today = new Date(nowMs + zoneOffsetMs(where, nowMs));
  const wall = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
    hours,
    minutes,
  );
  return wall - zoneOffsetMs(where, wall - zoneOffsetMs(where, nowMs));
}

const MODE_ASK = {
  handson:
    "Hands-on: work the top item yourself, here in the chat, and wait for Rigo's answer when you ask.",
  later:
    "Later: Rigo saved this feedback and is handing over only the items above; he may not be watching. Leave his other saved feedback alone until it's handed over. Plan these items, hand items (or groups of related items) to background helpers in their own worktrees, skip items blocked on a question, stop each at Test (never production, never Done), and finish with one summary note on the top item.",
  realtime:
    "Realtime: Rigo keeps giving feedback while you work. Plan, post the plan on the items, hand each item (or group of related items) to a background helper in its own worktree, and reply in a line or two so you're free for his next message. Results come back on the items as test cards; stop each at Test (never production, never Done).",
};

/** The message that tells the chat's agent what Rigo changed (same words as the web's). */
export function itemsChangedMessage(items, mode) {
  const changed = items.filter((item) => item.unread.length > 0);
  if (changed.length === 0) return null;
  const lines = changed.map(
    (item) =>
      `- #${item.number} ${item.title}${item.stashed ? " (stashed)" : ""}: ${item.unread.join("; ")}`,
  );
  return [
    "Rigo updated this chat's Work Items:",
    ...lines,
    "",
    MODE_ASK[mode],
    "Read the list with `node ~/.claude/skills/dev-desk/desk.mjs items show`, then follow the Work Items loop in the dev-desk skill.",
  ].join("\n");
}

/**
 * Whether the hub should wake this chat's agent now: Rigo's changes have sat still for 10 s and
 * nobody told the agent (Hands-on, Realtime), or Later's daily pickup is due with feedback saved.
 */
export function wakeDue(state, nowMs) {
  if (!state?.items) return null;
  const mode = modeOf(state.mode);
  if (mode === "later") {
    const saved = state.items.some(
      (item) => !item.handedAt && unreadChanges(item, seenOf(state, item)).length > 0,
    );
    if (!saved) return null;
    const slot = pickupSlot(state.laterTime, state.laterZone, nowMs);
    const ran = state.lastPickupAt && Date.parse(state.lastPickupAt) >= slot;
    return slot <= nowMs && !ran ? "pickup" : null;
  }
  const told = Math.max(state.agentSeen ?? 0, state.toldVersion ?? 0);
  if ((state.humanVersion ?? 0) <= told) return null;
  // Only changes made since the hub started keeping time; older unread changes wait for a window.
  if (!state.lastHumanAt) return null;
  const quietFor = nowMs - Date.parse(state.lastHumanAt);
  return quietFor >= WAKE_QUIET_MS ? "changes" : null;
}

/**
 * Does the wake on the chat's state: hands saved Later feedback over, writes the message as a
 * pending wake (`state.wake`, collected by the chat's machine) and records what the agent was
 * told. Returns the state, or null when nothing was due.
 */
export function planWake(state, threadId, at) {
  const nowMs = Date.parse(at);
  const due = wakeDue(state, nowMs);
  if (due === null) return null;
  let current = state;
  if (due === "pickup") {
    current = changeItems(state, { op: "handover" }, { at, by: "hub", id: "pickup" }).state;
  }
  const view = itemsView(current);
  const items =
    view.mode === "later" ? view.items.filter((item) => item.handedAt !== null) : view.items;
  const text = itemsChangedMessage(items, view.mode);
  current.toldVersion = current.humanVersion;
  if (text !== null)
    current.wake = { id: `fleet-wake:${threadId}:${current.humanVersion}`, text, at };
  return current;
}

export function itemsView(state) {
  const current = state ?? emptyItems();
  const agentSeen = current.agentSeen ?? 0;
  return {
    version: current.version ?? 0,
    humanVersion: current.humanVersion ?? 0,
    agentSeen,
    mode: modeOf(current.mode),
    laterTime: LATER_TIME.test(current.laterTime ?? "") ? current.laterTime : DEFAULT_LATER_TIME,
    laterZone: validZone(current.laterZone) ? current.laterZone : DEFAULT_LATER_ZONE,
    toldVersion: current.toldVersion ?? 0,
    lastPickupAt: current.lastPickupAt ?? null,
    items: (current.items ?? []).map((item) => {
      const { changes: _changes, agentSeen: _seen, ...rest } = item;
      return {
        ...rest,
        handedAt: item.handedAt ?? null,
        flagged: typeof item.flagged === "boolean" ? item.flagged : item.type === "feature",
        summary: itemSummary(item),
        unread: unreadChanges(item, item.agentSeen ?? agentSeen).map((change) => change.what),
      };
    }),
  };
}
