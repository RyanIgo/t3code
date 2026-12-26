import { describe, expect, it } from "vite-plus/test";

import { activeReminders, changeReminder } from "./reminders.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems } from "./workItems.mjs";

let n = 0;
const apply = (state, body, by = "Rigo") => {
  n += 1;
  const result = changeItems(state, body, {
    at: `2026-12-07T10:${String(n).padStart(2, "0")}:00Z`,
    by,
    id: `c${n}`,
  });
  if (result.error) throw new Error(result.error);
  return result;
};

function chatWithCheck() {
  let state = apply(emptyItems(), { op: "create", title: "Export" }).state;
  const posted = apply(
    state,
    {
      op: "comment",
      item: 1,
      kind: "test",
      build: "abc1234",
      preview: "http://localhost:5173/",
      text: "Open the Excel file",
    },
    "agent",
  );
  state = posted.state;
  return { state, item: state.items[0], test: posted.comment };
}

const checkReminder = (item, test) => ({
  key: `check:a:${item.id}:${test.id}`,
  kind: "check",
  threadId: "a",
  itemId: item.id,
  testId: test.id,
  number: item.number,
  title: item.title,
  text: test.text,
  app: "Precon",
});

describe("remind me at my computer", () => {
  it("saves a reminder for an open check and lists it with its chat's machine", () => {
    const { state, item, test } = chatWithCheck();
    const doc = { workItems: { a: state } };
    const result = changeReminder(doc, checkReminder(item, test), "2026-12-07T11:00:00Z");
    expect(result.error).toBeUndefined();
    const listed = activeReminders(doc, new Map([["a", { environmentId: "e1" }]]));
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      kind: "check",
      number: 1,
      text: "Open the Excel file",
      environmentId: "e1",
    });
  });

  it("drops the reminder once the check is passed or failed", () => {
    const { state, item, test } = chatWithCheck();
    const doc = { workItems: { a: state } };
    changeReminder(doc, checkReminder(item, test), "2026-12-07T11:00:00Z");
    doc.workItems.a = apply(state, { op: "result", item: 1, test: test.id, outcome: "pass" }).state;
    expect(activeReminders(doc)).toEqual([]);
  });

  it("drops a need's reminder once what was raised is answered", () => {
    let state = apply(emptyItems(), { op: "create", title: "Datto" }).state;
    state = apply(
      state,
      { op: "block", type: "blocking", item: 1, kind: "stuck", text: "Reboot it" },
      "agent",
    ).state;
    const doc = { workItems: { a: state } };
    const item = state.items[0];
    changeReminder(
      doc,
      { key: `need:a:${item.id}`, kind: "need", threadId: "a", itemId: item.id, text: "Reboot it" },
      "2026-12-07T11:00:00Z",
    );
    expect(activeReminders(doc)).toHaveLength(1);
    doc.workItems.a = apply(state, { op: "block-answer", item: 1, answer: "done" }).state;
    expect(activeReminders(doc)).toEqual([]);
  });

  it("clears one by hand, and keeps a closed item's reminder out", () => {
    const { state, item, test } = chatWithCheck();
    const doc = { workItems: { a: state } };
    changeReminder(doc, checkReminder(item, test), "2026-12-07T11:00:00Z");
    changeReminder(
      doc,
      { key: checkReminder(item, test).key, clear: true },
      "2026-12-07T11:01:00Z",
    );
    expect(activeReminders(doc)).toEqual([]);
    changeReminder(doc, checkReminder(item, test), "2026-12-07T11:02:00Z");
    doc.workItems.a = apply(state, { op: "status", item: 1, status: "done" }).state;
    expect(activeReminders(doc)).toEqual([]);
  });

  it("refuses agents, a missing key, an unknown kind and an empty text", () => {
    const doc = { workItems: {} };
    const at = "2026-12-07T11:00:00Z";
    expect(changeReminder(doc, { by: "agent", key: "k", kind: "need", text: "x" }, at).error).toBe(
      "Only Rigo sets reminders.",
    );
    expect(changeReminder(doc, { kind: "need", text: "x" }, at).error).toMatch(/key/);
    expect(changeReminder(doc, { key: "k", kind: "todo", text: "x" }, at).error).toMatch(/kind/);
    expect(changeReminder(doc, { key: "k", kind: "need", text: " " }, at).error).toMatch(/what/);
  });
});
