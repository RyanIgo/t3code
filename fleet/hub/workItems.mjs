// Work Items: a chat's bugs, fixes and features, each with its own comments; beside the Page.
// Stored as doc.workItems[threadId]. Pure (state, op, context) -> result, so the hub previews
// a change before saving it, like workPage.mjs.

export const ITEM_TYPES = ["bug", "fix", "feature"];
export const ITEM_STATUSES = ["added", "sorted", "agent", "test", "done"];
// Release stages of an item's code flag (the flag itself lives in the code and changes with a
// deploy): Dev builds only, then live for the hub owner only, then everyone.
export const FLAG_STAGES = ["dev", "me", "everyone"];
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
  return { nextNumber: 1, items: [], version: 0, humanVersion: 0, agentSeen: 0 };
}

function findItem(state, ref) {
  const key = String(ref ?? "").replace(/^#/, "");
  return state.items.find((item) => item.id === key || String(item.number) === key) ?? null;
}

/** The latest result of each test card in an item: Map<commentId, "pass" | "fail">. */
export function testResults(item) {
  const results = new Map();
  for (const comment of item.comments) {
    if (comment.kind === "test" && !results.has(comment.id)) results.set(comment.id, null);
    if (comment.kind === "result" && results.has(comment.testId))
      results.set(comment.testId, comment.outcome);
  }
  return results;
}

/** Open questions: question cards nobody has answered. */
const openQuestions = (item) =>
  item.comments.filter((c) => c.kind === "question" && !c.answer).length;

/** A short view of an item for lists: counts that say whether it needs Rigo. */
export function itemSummary(item) {
  const results = [...testResults(item).values()];
  return {
    tests: results.length,
    toTest: results.filter((r) => r === null).length,
    failed: results.filter((r) => r === "fail").length,
    questions: openQuestions(item),
    needsYou:
      item.status !== "done" && (results.some((r) => r === null) || openQuestions(item) > 0),
  };
}

// Status follows the cards: a new test card puts the item in Test, a fail sends it back to its
// agent, and all tests passed with no open question makes it Done.
function settleStatus(item) {
  const results = [...testResults(item).values()];
  if (results.length === 0) return;
  if (results.some((r) => r === "fail")) item.status = "agent";
  else if (results.some((r) => r === null)) item.status = "test";
  else item.status = openQuestions(item) === 0 ? "done" : "test";
}

function touch(state, item, at, by) {
  state.version += 1;
  if (!isAgent(by)) state.humanVersion = state.version;
  if (item) {
    item.updatedAt = at;
    item.updatedBy = by;
  }
}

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
      status: "added",
      createdAt: at,
      createdBy: by,
      updatedAt: at,
      updatedBy: by,
      comments: [],
    };
    state.nextNumber += 1;
    state.items.push(item);
    touch(state, null, at, by);
    return { state, item };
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
    touch(state, item, at, by);
    return { state, item };
  }
  if (op === "status") {
    if (!ITEM_STATUSES.includes(body.status))
      return { error: `status is one of ${ITEM_STATUSES.join(", ")}` };
    item.status = body.status;
    touch(state, item, at, by);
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
    touch(state, item, at, by);
    return { state, item, comment };
  }
  if (op === "result") {
    if (isAgent(by)) return { error: "Only Rigo passes or fails a check." };
    const test = item.comments.find((c) => c.id === body.test && c.kind === "test");
    if (!test) return { error: "No such check on this item." };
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
    touch(state, item, at, by);
    return { state, item, comment };
  }
  if (op === "answer") {
    const question = item.comments.find((c) => c.id === body.question && c.kind === "question");
    if (!question) return { error: "No such question on this item." };
    const answer = clip(body.answer, MAX.field);
    if (!answer) return { error: "An answer needs text." };
    question.answer = { text: answer, by, at };
    settleStatus(item);
    touch(state, item, at, by);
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
    if ("stage" in body) {
      if (isAgent(by)) return { error: "Only Rigo approves a release stage." };
      if (!FLAG_STAGES.includes(body.stage))
        return { error: `stage is one of ${FLAG_STAGES.join(", ")}` };
      if (item.stashed && body.stage !== "dev")
        return { error: "Unstash the item before approving its release." };
      flag.approved = body.stage;
      flag.approvedAt = at;
    }
    item.flag = flag;
    touch(state, item, at, by);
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
    touch(state, item, at, by);
    return { state, item };
  }
  return {
    error: "op is create, update, status, comment, result, answer, flag, pin, stash or remove",
  };
}

/** The list view: items newest-active first within status groups, each with its summary. */
export function itemsView(state) {
  const current = state ?? emptyItems();
  return {
    version: current.version ?? 0,
    humanVersion: current.humanVersion ?? 0,
    agentSeen: current.agentSeen ?? 0,
    items: (current.items ?? []).map((item) => ({ ...item, summary: itemSummary(item) })),
  };
}
