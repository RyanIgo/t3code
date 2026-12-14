import { describe, expect, it } from "vite-plus/test";

import type { UrgentRow } from "../phoneNow/phoneNowData";
import { compactNeed } from "./sidebarViews.logic";

const need = (kind: string, item: { number: number; title: string } | null) =>
  ({
    kind: "need",
    red: kind === "stuck",
    at: "2026-12-14T10:00:00.000Z",
    need: {
      kind,
      item: item ? { id: "i", ...item } : null,
      text: "Ship the header?",
      app: "Dev platform",
      chat: "Front-end",
    },
  }) as unknown as UrgentRow;

describe("compactNeed", () => {
  it("names a Work Item's need by its number and title, with the ask on hover", () => {
    expect(compactNeed(need("approval", { number: 22, title: "Batch" }))).toEqual({
      icon: "approval",
      title: "#22 Batch",
      hover: "Dev platform · Front-end\nShip the header?",
      red: false,
    });
  });

  it("uses the ask itself when there's no item, and a problem icon for stuck", () => {
    const row = compactNeed(need("stuck", null));
    expect(row).toMatchObject({ icon: "problem", title: "Ship the header?", red: true });
  });

  it("counts a chat's questions on hover", () => {
    const row = {
      kind: "asks",
      at: "x",
      chat: { threadId: "t", chat: "BizDev", app: "BizDev Leads", asks: [{}, {}] },
    } as unknown as UrgentRow;
    expect(compactNeed(row)).toMatchObject({
      icon: "question",
      title: "BizDev",
      hover: "BizDev Leads · 2 questions",
    });
  });
});
