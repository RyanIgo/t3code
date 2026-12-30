// Asks with a checklist, and "Already answered": an entry leaves Rigo's list with no choice picked.
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { stepList } from "../skills/dev-desk/flagArgs.mjs";
import { setDeployNext, setRollingSince } from "./deployPick.mjs";
import { findEntry } from "./entryHistory.mjs";
import { hubFlags } from "./hubFlags.mjs";
import { needsList, twinSettles } from "./needs.mjs";
import { needsView } from "./phoneNow.mjs";
import { tagMaybeSettled } from "./staleAsks.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";
import { checkOp } from "./whoMay.mjs";

const DEV = "dev-thread-0191";
const t = (minute) => `2026-12-17T10:${String(minute).padStart(2, "0")}:00.000Z`;
let count = 0;
const write = (state, body, by = "agent") =>
  changeItems(state, body, {
    at: t((count += 1)),
    by,
    id: `x${count}`,
    actor: DEV,
    owner: DEV,
  });
const ok = (...args) => {
  const result = write(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const ask = {
  type: "question",
  options: ["Blue: paints it blue", "Red: paints it red"],
  rec: "Blue",
  changes: "The button's color",
};
const start = () => ok(emptyItems(), { op: "create", title: "Button" }, "Rigo");
const question = (extra = {}) => ({
  op: "comment",
  kind: "question",
  item: "#1",
  text: "Which color for the save button on checkout?",
  ...ask,
  ...extra,
});
const approval = (extra = {}) => ({
  op: "block",
  kind: "approval",
  item: "#1",
  text: "Drop the old color column?",
  ...ask,
  type: "blocking",
  ...extra,
});
const now = Date.parse("2026-12-17T12:00:00.000Z");
const view = (workItems) =>
  needsView(workItems, new Map(), [], now, {}, new Map(), [], {
    clean: true,
    rules: true,
  });
const needs = (state) => view({ [DEV]: state }).needs;
const settle = (state, entry, by = "Rigo") => write(state, { op: "ask-settled", entry }, by);

beforeEach(() => {
  count = 0;
  setRollingSince("2026-12-17T09:00:00.000Z");
  setDeployNext(true);
});
afterEach(() => {
  setRollingSince(null);
  setDeployNext(false);
});

describe("steps on an ask", () => {
  const steps = [
    { text: "Open the sheet", url: "https://t3-hub.example/a/1a2b3c" },
    { text: "Press Pass" },
  ];

  it("reads the desk's --steps", () => {
    expect(stepList("Open the sheet https://t3-hub.example/a/1a2b3c | Press Pass |")).toEqual(
      steps,
    );
  });

  it("goes on a question, a block and Agent asks, through the list and the phone", () => {
    let state = ok(start(), question({ steps }));
    state = ok(state, approval({ steps }));
    state = ok(state, { op: "ask-general", text: "Push to main tonight?", ...ask, steps });
    const { needs: listed, asks } = view({ [DEV]: state });
    expect(listed.map((need) => need.steps)).toEqual([steps, steps, steps]);
    expect(asks.map((entry) => entry.steps)).toEqual([steps, steps]);
  });

  it("refuses a link that isn't http(s), and more than ten", () => {
    const state = start();
    const bad = [{ text: "Open", url: "javascript:alert(1)" }];
    expect(write(state, question({ steps: bad })).error).toMatch(/http/);
    const many = Array.from({ length: 11 }, (_, n) => ({ text: `Step ${n}` }));
    expect(write(state, question({ steps: many })).error).toMatch(/At most 10/);
  });
});

describe("every step outside the hub carries its link (#248)", () => {
  const linked = (state, body, by = "agent") =>
    changeItems(state, body, {
      at: t((count += 1)),
      by,
      id: `x${count}`,
      actor: DEV,
      owner: DEV,
      hubFlags: { stepLinks: true },
    });
  const reset = [
    { text: "Open the database's users page", url: "https://cloud.digitalocean.com/databases" },
    { text: "Reset the doadmin password" },
    { text: "Paste it into Doppler", url: "https://dashboard.doppler.com/" },
  ];

  it("refuses a step with no link, naming the step and what to add", () => {
    const state = start();
    for (const body of [
      question({ steps: reset }),
      approval({ steps: reset }),
      { op: "ask-general", text: "Reset the database password?", ...ask, steps: reset },
    ]) {
      const { error } = linked(state, body);
      expect(error).toMatch(/^Step 2 \("Reset the doadmin password"\) has no link/);
      expect(error).toMatch(/https:\/\//);
    }
  });

  it("refuses it on a rewritten question too", () => {
    const state = ok(start(), question());
    const [need] = needs(state);
    const { error } = linked(state, {
      op: "reask",
      item: "#1",
      entry: need.settleKey,
      text: "Which color for the save button on checkout?",
      ...ask,
      steps: reset,
    });
    expect(error).toMatch(/^Step 2 /);
  });

  it("lets a step on the hub itself go without a link", () => {
    const steps = [reset[0], { text: "Press Approve on the hub" }, reset[2]];
    expect(linked(start(), question({ steps })).error).toBeUndefined();
  });

  it("changes nothing with the flag off", () => {
    expect(write(start(), question({ steps: reset })).error).toBeUndefined();
  });

  it("is on in the preview and dark on live until released", () => {
    expect(hubFlags({ environment: "preview" }).stepLinks).toBe(true);
    expect(hubFlags({ flags: { flags: {} } }).stepLinks).toBe(false);
  });
});

describe("Already answered", () => {
  it("closes a question with no answer recorded, writes History and tells the agent", () => {
    const state = ok(start(), question());
    const [need] = needs(state);
    const after = settle(state, need.settleKey).state;
    expect(needs(after)).toEqual([]);
    const [card, line] = after.items[0].comments;
    expect(card.answer).toBeNull();
    expect(line).toMatchObject({ kind: "info", by: "Rigo" });
    expect(after.items[0].comments.some((c) => c.kind === "decided")).toBe(false);
    expect(after.phoneWakes.at(-1).text).toMatch(/not an approval/);
  });

  it("takes a raised approval down without approving it, and leaves the item's question", () => {
    const state = ok(ok(start(), question()), approval());
    const block = needs(state).find((need) => need.kind === "approval");
    const after = settle(state, `${DEV}:${block.settleKey}`).state;
    expect(after.items[0].blocked).toBeUndefined();
    expect(needs(after).map((need) => need.kind)).toEqual(["question"]);
    // and the other way: settling the question never answers the approval beside it.
    const other = needs(state).find((need) => need.kind === "question");
    expect(settle(state, other.settleKey).state.items[0].blocked.answeredAt).toBeNull();
  });

  it("never runs an Allow ask", () => {
    const state = changeItems(
      start(),
      { op: "remove", item: "#1", why: "A duplicate" },
      { at: t(20), by: "agent", id: "a", actor: DEV, owner: DEV, role: "dev" },
    ).state;
    const [need] = needs(state);
    const after = settle(state, need.settleKey).state;
    expect(after.items).toHaveLength(1);
    expect(needs(after)).toEqual([]);
  });

  it("is refused on a held deploy and offered no key there", () => {
    const state = ok(start(), approval());
    state.items[0].blocked.text = "Go-ahead to deploy: drops a column";
    expect(needs(state)[0].settleKey).toBeUndefined();
    expect(settle(state, `b-${state.items[0].blocked.at}`).error).toMatch(/Approve or Decline/);
  });

  it("hides a release until what it ships changes, and never approves it", () => {
    const passed = (number) => ({
      id: `wi_${number}`,
      number,
      title: `Item ${number}`,
      status: "done",
      flagged: true,
      comments: [
        { id: `t${number}`, kind: "test", by: "agent", at: t(0), text: "Look" },
        {
          id: `r${number}`,
          kind: "result",
          by: "Rigo",
          at: t(1),
          testId: `t${number}`,
          outcome: "pass",
        },
      ],
    });
    const state = { ...emptyItems(), items: [passed(1)] };
    const [need] = needs(state);
    expect(need.release.items.map((item) => item.number)).toEqual([1]);
    const after = settle(state, need.settleKey).state;
    expect(needs(after)).toEqual([]);
    expect(after.batches ?? []).toEqual([]);
    expect(after.deploys ?? []).toEqual([]);
    expect(needs({ ...after, items: [passed(1), passed(2)] })).toHaveLength(1);
  });

  it("is Rigo's alone", () => {
    const state = ok(start(), question());
    expect(settle(state, needs(state)[0].settleKey, "agent").error).toMatch(/Only Rigo/);
    for (const role of ["dev", "helper", "release", "auditor"])
      expect(checkOp(role, { op: "ask-settled" })?.error).toBeTruthy();
  });

  it("puts away the same question another chat asked", () => {
    const OTHER = "dev-thread-0192";
    const same = (id) => ({ ...ok(start(), question()), record: `app|${id}`, app: "app" });
    const listed = needsList(
      { [DEV]: same("developer"), [OTHER]: same("maintenance") },
      new Map(),
      now,
      new Map(),
      [],
      { clean: true, rules: true },
    ).needs;
    expect(listed).toHaveLength(1);
    const [first] = listed;
    const twins = twinSettles(listed, first.threadId, { entry: first.settleKey });
    expect(twins).toEqual([
      {
        threadId: first.alsoFrom[0].threadId,
        body: { op: "ask-settled", entry: `q-${first.alsoFrom[0].question}` },
      },
    ]);
  });
});

it("finds a raised entry by its own key, which holds a time", () => {
  const state = ok(start(), approval());
  const key = `b-${state.items[0].blocked.at}`;
  expect(findEntry(state, key)?.key).toBe(key);
  expect(findEntry(state, `${DEV}:${key}`)?.key).toBe(key);
});

it("tags a release ask as maybe settled once Rigo wrote after it", () => {
  const entry = { threadId: DEV, item: null, batch: "next-3", at: t(1) };
  const threads = new Map([[DEV, { latestUserAuthoredMessageAt: t(5) }]]);
  expect(tagMaybeSettled([entry], threads)[0].maybeSettled).toBe(true);
  expect(tagMaybeSettled([entry], new Map())[0].maybeSettled).toBe(false);
});
