import { describe, expect, it } from "vite-plus/test";

import { homeWalk, rowKey } from "../desktopHome/desktopHomeData";
import type { Ask, Need, NeedType } from "./needsData";
import { rowNeedType, typeGroups } from "./needTypes";
import type { UrgentRow } from "../phoneNow/phoneNowData";

const ORDER: ReadonlyArray<NeedType> = ["blocking", "question", "pre-release", "post-release"];
const FIRST = ["developer", "maintenance"];

const need = (id: string, at: string, extra: Partial<Need>): UrgentRow => ({
  kind: "need",
  red: true,
  at,
  need: {
    id,
    threadId: `t-${id}`,
    environmentId: null,
    chat: null,
    app: "Precon",
    item: null,
    kind: "stuck",
    urgent: true,
    text: id,
    options: [],
    at,
    ...extra,
  },
});
const ask = (id: string, type: NeedType | undefined, role: string | null): Ask => ({
  id,
  threadId: "chat",
  environmentId: null,
  chat: "Chat",
  app: "Precon",
  item: { id, number: 1, title: "Item" },
  question: id,
  text: id,
  options: ["A", "B"],
  at: "2026-12-14T10:00:00Z",
  ...(type ? { type } : {}),
  role,
});
const asks = (at: string, list: ReadonlyArray<Ask>): UrgentRow => ({
  kind: "asks",
  at,
  chat: { threadId: list[0]!.threadId, chat: "Chat", app: "Precon", asks: list },
});

describe("Needs you by type", () => {
  it("groups in the hub's order, developer and maintenance first, then oldest", () => {
    const rows = [
      need("front-q", "2026-12-14T09:00:00Z", { type: "question", role: "frontend" }),
      need("batch", "2026-12-14T09:01:00Z", { kind: "approval", batch: "b1" }),
      need("dev-q", "2026-12-14T09:30:00Z", { type: "question", role: "developer" }),
      need("stuck", "2026-12-14T09:40:00Z", {}),
      { kind: "hotfix", at: "2026-12-14T09:50:00Z", ticket: { id: "h" } } as unknown as UrgentRow,
    ];
    const groups = typeGroups(rows, ORDER, FIRST);
    expect(groups.map((group) => [group.type, group.rows.map(rowKey)])).toEqual([
      ["blocking", ["need:stuck", "hotfix:h"]],
      ["question", ["need:dev-q", "need:front-q"]],
      ["pre-release", ["need:batch"]],
    ]);
  });

  it("gives a chat's questions their highest type, and counts each question", () => {
    const row = asks("2026-12-14T10:00:00Z", [
      ask("a", undefined, null),
      ask("b", "blocking", "maintenance"),
      ask("c", "post-release", null),
    ]);
    expect(rowNeedType(row, ORDER)).toBe("blocking");
    const [group] = typeGroups([row], ORDER, FIRST);
    expect(group).toMatchObject({ type: "blocking", count: 3 });
  });

  it("walks the home list in type order when the types are on, else Urgent then Answers", () => {
    const rows = [
      need("q", "2026-12-14T09:00:00Z", { kind: "question", type: "question" }),
      need("stuck", "2026-12-14T09:10:00Z", { type: "blocking" }),
    ];
    const typed = homeWalk(rows, [], { order: ORDER, firstRoles: FIRST });
    expect(typed.listed.map(rowKey)).toEqual(["need:stuck", "need:q"]);
    expect(typed.groups.typed?.map((group) => group.type)).toEqual(["blocking", "question"]);
    expect(homeWalk(rows, []).groups.typed).toBeNull();
  });
});
