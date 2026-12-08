import { describe, expect, it } from "vite-plus/test";

import type { PhoneNow } from "../phoneNow/phoneNowData";
import {
  appFromPath,
  moved,
  shortTitle,
  sortRepos,
  ticketFromPath,
  ticketInSource,
  waitingFor,
} from "./phoneReposData";

const where = { threadId: "t", environmentId: null, chat: "c", app: "Precon" };
const item = { id: "i", number: 1, title: "x" };
const phone: PhoneNow = {
  needs: [
    {
      id: "n1",
      ...where,
      item,
      kind: "approval",
      urgent: true,
      text: "go?",
      options: [],
      at: "2026-12-07T10:00:00.000Z",
    },
    {
      id: "n2",
      ...where,
      app: "BizDev Leads",
      item,
      kind: "approval",
      urgent: true,
      text: "go?",
      options: [],
      at: "2026-12-07T10:00:00.000Z",
    },
  ],
  snoozed: 0,
  snoozedNeeds: [],
  asks: [
    {
      id: "a1",
      ...where,
      item,
      question: "q",
      text: "?",
      options: [],
      at: "2026-12-07T10:00:00.000Z",
    },
  ],
  hotfixes: [],
  toTest: [{ id: "x", ...where, item, toTest: 3 }],
};

describe("phone Repos (#8)", () => {
  it("says what waits on Rigo in a repo", () => {
    const precon = waitingFor("Precon", phone, {
      tickets: [
        {
          id: "k",
          app: "Precon",
          type: "question",
          title: "t",
          who: "Maddy",
          state: "you",
          waitingFor: null,
          agent: null,
          createdAt: "",
          updatedAt: "",
        },
      ],
      roster: [],
    });
    expect(precon.chips.map((chip) => chip.label)).toEqual([
      "1 approval",
      "1 question",
      "3 checks to test",
      "1 ticket: Maddy",
    ]);
    expect(precon).toMatchObject({ total: 6, red: 1 });
    expect(waitingFor("Data warehouse", phone, undefined)).toEqual({ chips: [], total: 0, red: 0 });
  });

  it("sorts repos red first, then by how much waits, then by name", () => {
    const counts: Record<string, { total: number; red: number }> = {
      A: { total: 0, red: 0 },
      B: { total: 5, red: 0 },
      C: { total: 1, red: 1 },
      D: { total: 0, red: 0 },
    };
    expect(
      sortRepos(
        [{ app: "D" }, { app: "A" }, { app: "B" }, { app: "C" }],
        (r) => counts[r.app]!,
      ).map((r) => r.app),
    ).toEqual(["C", "B", "A", "D"]);
  });

  it("moves an item within a lane", () => {
    expect(moved(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moved(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });

  it("reads the app from a repo page path", () => {
    expect(appFromPath("/fleet/project?app=BizDev%20Leads#ticket-x")).toBe("BizDev Leads");
    expect(appFromPath("/fleet/repos")).toBeNull();
    expect(appFromPath(undefined)).toBeNull();
  });

  it("finds the ticket a backlog row came from and the one an older link names (#17)", () => {
    expect(ticketInSource("Ticket 972b352e · Blake")).toBe("972b352e");
    expect(ticketInSource("Weekly review")).toBeNull();
    expect(ticketInSource(null)).toBeNull();
    expect(ticketFromPath("/fleet/project?app=Custom%20portal#ticket-972b352e")).toBe("972b352e");
    expect(ticketFromPath("/fleet/project?app=Custom%20portal")).toBeNull();
    expect(ticketFromPath("/fleet/repos#ticket-972b352e")).toBeNull();
    expect(ticketFromPath(undefined)).toBeNull();
  });

  it("titles a message by its first sentence", () => {
    expect(shortTitle("After the alternates column, do vendor history next. Skip the rest.")).toBe(
      "After the alternates column, do vendor history next",
    );
  });
});
