import { expect, it } from "vite-plus/test";

import { createTools } from "./connectorTools.mjs";

function setup(doc = { apps: { Precon: {}, "BizDev Leads": {} } }) {
  let stored = structuredClone(doc);
  const tools = createTools({
    readNotes: async () => structuredClone(stored),
    changeNotes: async (change) => {
      const next = structuredClone(stored);
      change(next, "2026-12-01T12:00:00.000Z");
      stored = next;
    },
  });
  const call = (name, args = {}) => tools.byName.get(name).run(args, "rigo");
  return { call, stored: () => stored };
}

it("adds to a repo's backlog by a partial name and counts a repeat", async () => {
  const { call, stored } = setup();
  expect(await call("backlog_add", { app: "bizdev", title: "Saved views lose sort" })).toMatch(
    /^Added to BizDev Leads's backlog as \w+ \(next\)\.$/,
  );
  expect(
    await call("backlog_add", { app: "BizDev Leads", title: "saved views lose sort!" }),
  ).toMatch(/now seen 2x/);
  expect(Object.values(stored().backlog)).toHaveLength(1);
  await expect(call("backlog_add", { app: "Warehouse", title: "x" })).rejects.toThrow(
    /No repo "Warehouse"\. Repos: .*Precon/,
  );
});

it("refuses a bad change without saving it", async () => {
  const { call, stored } = setup();
  await expect(call("backlog_move", { id: "nope", lane: "now" })).rejects.toThrow("no such item");
  expect(stored().backlog).toBeUndefined();
});

it("opens a ticket, takes the person's reply and closes it, and shows what waits on Rigo", async () => {
  const { call, stored } = setup();
  await call("ticket_open", {
    app: "Precon",
    type: "hotfix",
    title: "Export drops alternates",
    who: "Maddy",
    said: "Missing alternates",
  });
  const [ticket] = Object.values(stored().tickets);
  expect(await call("tickets")).toContain("Maddy: Missing alternates");
  await call("ticket_update", { id: ticket.id, heard: "Still missing on Harbor Point" });
  expect(stored().tickets[ticket.id].messages.map((m) => m.text)).toEqual([
    "Missing alternates",
    "Still missing on Harbor Point",
  ]);
  expect(await call("ticket_update", { id: ticket.id, close: "Shipped the fix" })).toMatch(
    /closed\.$/,
  );
  expect(await call("repos_overview")).toContain("## Precon");
});
