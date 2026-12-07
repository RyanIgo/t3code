import { describe, expect, it } from "vite-plus/test";

import {
  type Ask,
  asksByChat,
  phoneSnoozeTimes,
  rowSnoozeKey,
  shortLinks,
  titleFromSaid,
  type UrgentRow,
  withoutSnoozedRows,
} from "./phoneNowData";

const ask = (id: string, threadId: string): Ask => ({
  id,
  threadId,
  environmentId: null,
  chat: threadId,
  app: null,
  item: { id: "i", number: 1, title: "t" },
  question: null,
  text: id,
  options: [],
  at: "2026-12-07T10:00:00Z",
});

describe("phone Now", () => {
  it("snoozes 1 hour, 3 hours or until 7 am tomorrow", () => {
    const now = new Date(2026, 11, 7, 22, 30);
    expect(phoneSnoozeTimes(now).map((t) => [t.label, t.until.getTime()])).toEqual([
      ["1 h", new Date(2026, 11, 7, 23, 30).getTime()],
      ["3 h", new Date(2026, 11, 8, 1, 30).getTime()],
      ["Tomorrow 7 am", new Date(2026, 11, 8, 7, 0).getTime()],
    ]);
  });

  it("keeps each chat's questions together for the Answer tab", () => {
    const chats = asksByChat([ask("a1", "a"), ask("a2", "a"), ask("b1", "b")]);
    expect(chats.map((chat) => [chat.threadId, chat.asks.map((x) => x.id)])).toEqual([
      ["a", ["a1", "a2"]],
      ["b", ["b1"]],
    ]);
  });

  it("fills a ticket title from the first sentence of what they said", () => {
    expect(
      titleFromSaid(
        '"The safety report for Lexington didn\'t come through this morning, can you check it before the 10am meeting?"',
      ),
    ).toBe("The safety report for Lexington didn't come through this morning");
    expect(titleFromSaid("Map is blank. Since Monday.")).toBe("Map is blank");
    expect(titleFromSaid("   ")).toBe("");
  });

  it("shows links in a row as short labels, not raw URLs", () => {
    expect(
      shortLinks(
        "Merge PR #308 (https://github.com/cfevans/cfe-data-warehouse/pull/308), then close",
      ),
    ).toBe("Merge PR #308, then close");
    expect(shortLinks("See https://github.com/cfevans/t3code/issues/12 first")).toBe(
      "See Issue #12 first",
    );
    expect(shortLinks("Merge it (https://github.com/a/b/pull/7)")).toBe("Merge it (PR #7)");
    expect(shortLinks("Docs at https://www.example.com/a/b?c=1.")).toBe("Docs at example.com.");
    expect(shortLinks("No links here")).toBe("No links here");
  });
});

describe("snoozed Urgent rows", () => {
  const chatRow: UrgentRow = {
    kind: "chat",
    key: "e1:a",
    threadId: "a",
    environmentId: "e1",
    title: "Precon",
    reason: "approval",
    app: "Precon",
    at: "2026-12-07T10:00:00Z",
  };
  const ticketRow: UrgentRow = {
    kind: "hotfix",
    ticket: {
      id: "t1",
      app: "Precon",
      title: "Export",
      who: null,
      state: "open",
      waitingFor: null,
      at: "2026-12-07T09:00:00Z",
    },
    at: "2026-12-07T09:00:00Z",
  };
  const snooze = {
    key: "chat:e1:a",
    until: "2026-12-07T11:00:00Z",
    rowAt: "2026-12-07T10:00:00Z",
    title: "Precon",
    detail: "Approval",
  };

  it("keys only the rows the hub keeps no record of", () => {
    expect(rowSnoozeKey(chatRow)).toBe("chat:e1:a");
    expect(rowSnoozeKey(ticketRow)).toBeNull();
  });

  it("hides a snoozed row until it moves on", () => {
    const { shown, hidden } = withoutSnoozedRows([chatRow, ticketRow], [snooze]);
    expect(shown).toEqual([ticketRow]);
    expect(hidden).toEqual([snooze]);
    const moved = { ...chatRow, at: "2026-12-07T10:30:00Z" };
    expect(withoutSnoozedRows([moved], [snooze])).toEqual({ shown: [moved], hidden: [] });
  });
});
