import { describe, expect, it } from "vite-plus/test";

import type { Need } from "../needs/needsData";
import type { Hotfix, UrgentRow } from "../phoneNow/phoneNowData";
import { needType, ROW_TYPES, ticketType, urgentRowType } from "./rowTypes";

const need = (over: Partial<Need>): Need =>
  ({
    id: "n1",
    threadId: "t1",
    environmentId: null,
    chat: "A chat",
    app: "Precon",
    item: null,
    kind: "issue",
    text: "Something",
    options: [],
    urgent: true,
    at: "2026-12-08T10:00:00.000Z",
    ...over,
  }) as Need;

const hotfix: Hotfix = {
  id: "h1",
  app: "Precon",
  title: "Login broken",
  who: null,
  state: "open",
  waitingFor: null,
  at: "2026-12-08T10:00:00.000Z",
};

describe("row types", () => {
  it("has the one set, each with a label and an icon", () => {
    expect(Object.keys(ROW_TYPES).toSorted()).toEqual(
      [
        "approval",
        "deploy",
        "deployed",
        "hotfix",
        "issue",
        "question",
        "stuck",
        "test",
        "ticket",
      ].toSorted(),
    );
    expect(ROW_TYPES.hotfix.label).toBe("Hot fix");
    expect(ROW_TYPES.test.label).toBe("Ready to test");
    for (const look of Object.values(ROW_TYPES)) expect(look.icon).toBeTruthy();
    // #84: a deploy that went live is its own row type, apart from a failed one.
    expect(needType(need({ deployed: "d1" }))).toBe("deployed");
    expect(needType(need({ deploy: "d1" }))).toBe("deploy");
  });

  it("types a raised need by its kind, a failed deploy as Deploy", () => {
    expect(needType(need({ kind: "stuck" }))).toBe("stuck");
    expect(needType(need({ kind: "approval" }))).toBe("approval");
    expect(needType(need({ kind: "question" }))).toBe("question");
    expect(needType(need({ kind: "issue" }))).toBe("issue");
    expect(needType(need({ kind: "issue", deploy: "d1" }))).toBe("deploy");
  });

  it("types every Urgent row kind", () => {
    const rows: Array<[UrgentRow, string]> = [
      [{ kind: "need", need: need({ kind: "stuck" }), red: true, at: "" }, "stuck"],
      [{ kind: "hotfix", ticket: hotfix, at: "" }, "hotfix"],
      [
        {
          kind: "asks",
          chat: { threadId: "t1", chat: null, app: null, asks: [] },
          at: "",
        },
        "question",
      ],
      [
        {
          kind: "chat",
          key: "k",
          threadId: "t1",
          environmentId: "e1",
          title: "A chat",
          reason: "approval",
          app: null,
          at: "",
        },
        "approval",
      ],
      [
        {
          kind: "chat",
          key: "k",
          threadId: "t1",
          environmentId: "e1",
          title: "A chat",
          reason: "question",
          app: null,
          at: "",
        },
        "question",
      ],
    ];
    for (const [row, type] of rows) expect(urgentRowType(row)).toBe(type);
  });

  it("types repo tickets: hot fix, question, issue keep theirs, the rest are Tickets", () => {
    expect(ticketType("hotfix")).toBe("hotfix");
    expect(ticketType("question")).toBe("question");
    expect(ticketType("issue")).toBe("issue");
    expect(ticketType("request")).toBe("ticket");
    expect(ticketType(undefined)).toBe("ticket");
  });
});
