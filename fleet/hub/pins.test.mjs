import { expect, it } from "vite-plus/test";

import { changePins, pinsOf } from "./pins.mjs";

const a = { environmentId: "e1", threadId: "t-a" };
const b = { environmentId: "e1", threadId: "t-b" };
const c = { environmentId: "e2", threadId: "t-c" };
const refs = (pins) => pins.map((pin) => pin.threadId);

it("keeps each person's pins apart, in the order pinned", () => {
  const doc = {};
  changePins(doc, "rigo@x", { action: "pin", ref: a }, "t1");
  changePins(doc, "rigo@x", { action: "pin", ref: b }, "t2");
  changePins(doc, "ann@x", { action: "pin", ref: c }, "t3");
  expect(refs(pinsOf(doc, "rigo@x"))).toEqual(["t-a", "t-b"]);
  expect(refs(pinsOf(doc, "ann@x"))).toEqual(["t-c"]);
  expect(pinsOf(doc, "nobody@x")).toEqual([]);
});

it("pinning twice keeps one pin in its first place; unpin removes it", () => {
  const doc = {};
  changePins(doc, "r", { action: "pin", ref: a }, "t1");
  changePins(doc, "r", { action: "pin", ref: b }, "t2");
  changePins(doc, "r", { action: "pin", ref: a }, "t3");
  expect(refs(pinsOf(doc, "r"))).toEqual(["t-a", "t-b"]);
  changePins(doc, "r", { action: "unpin", ref: a }, "t4");
  expect(refs(pinsOf(doc, "r"))).toEqual(["t-b"]);
});

it("reorders by the refs named and keeps the rest after them", () => {
  const doc = {};
  for (const ref of [a, b, c]) changePins(doc, "r", { action: "pin", ref }, "t");
  const result = changePins(doc, "r", { action: "reorder", order: [c, a, c, { x: 1 }] }, "t");
  expect(refs(result.pins)).toEqual(["t-c", "t-a", "t-b"]);
});

it("refuses agents, bad refs and unknown actions, and leaves other notes alone", () => {
  const doc = { tickets: { x: {} }, people: { r: { other: 1 } } };
  expect(changePins(doc, "r", { action: "pin", ref: a, by: "agent" }, "t").error).toBeTruthy();
  expect(changePins(doc, "r", { action: "pin", ref: { threadId: "t" } }, "t").error).toBeTruthy();
  expect(changePins(doc, "r", { action: "sort" }, "t").error).toBeTruthy();
  changePins(doc, "r", { action: "pin", ref: a }, "t");
  expect(doc.tickets).toEqual({ x: {} });
  expect(doc.people.r.other).toBe(1);
});
