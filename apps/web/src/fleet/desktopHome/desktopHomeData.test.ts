import { describe, expect, it } from "vite-plus/test";

import type { Need } from "../needs/needsData";
import type { UrgentRow } from "../phoneNow/phoneNowData";
import type { Agent } from "../phoneRepos/phoneReposData";
import {
  agentsAtWork,
  forYouGroups,
  orderRepos,
  repoInitials,
  splitSteer,
} from "./desktopHomeData";

const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const recent = "2026-12-08T11:58:00.000Z";

const need = (id: string, kind: Need["kind"], at: string, deploy?: string): UrgentRow => ({
  kind: "need",
  red: true,
  at,
  need: {
    id,
    threadId: "t",
    environmentId: null,
    chat: "c",
    app: "Precon",
    item: null,
    kind,
    urgent: true,
    text: "x",
    options: [],
    at,
    ...(deploy ? { deploy } : {}),
  },
});

const agent = (role: Agent["role"], state: string, on: string | null = null): Agent => ({
  role,
  name: role,
  threadId: `${role}-t`,
  state,
  waitingFor: null,
  on,
  next: null,
  ask: null,
  chats: [
    {
      threadId: `${role}-t`,
      state,
      waitingFor: null,
      on,
      next: null,
      ask: state === "waiting" ? "OK the new legend?" : null,
      seenAt: recent,
    },
  ],
});

describe("desktop home (#11)", () => {
  it("splits For you into Urgent and Answers, oldest first in each", () => {
    const rows = [
      need("late-stuck", "stuck", "2026-12-08T11:00:00.000Z"),
      need("question", "question", "2026-12-08T09:00:00.000Z"),
      need("early-approval", "approval", "2026-12-08T08:00:00.000Z"),
      // A failed deploy raised as a question is still urgent, not an answer.
      need("deploy", "question", "2026-12-08T10:00:00.000Z", "d1"),
    ];
    const groups = forYouGroups(rows);
    const ids = (list: ReadonlyArray<UrgentRow>) =>
      list.map((row) => (row.kind === "need" ? row.need.id : row.kind));
    expect(ids(groups.urgent)).toEqual(["early-approval", "deploy", "late-stuck"]);
    expect(ids(groups.answers)).toEqual(["question"]);
  });

  it("orders repos busiest first and folds the quiet ones", () => {
    const repos = [
      { app: "Materials", roster: [agent("developer", "idle")] },
      { app: "Dev platform", roster: [agent("developer", "working", "phone Now")] },
      { app: "Precon", roster: [agent("frontend", "waiting")] },
      { app: "SharePoint", roster: [] },
    ];
    const waiting = new Map([
      ["Precon", { total: 3, red: 1 }],
      ["SharePoint", { total: 1, red: 1 }],
    ]);
    const { busy, quiet } = orderRepos(
      repos,
      (repo) => waiting.get(repo.app) ?? { total: 0, red: 0 },
      NOW,
    );
    expect(busy.map((repo) => repo.app)).toEqual(["Precon", "SharePoint", "Dev platform"]);
    expect(quiet.map((repo) => repo.app)).toEqual(["Materials"]);
  });

  it("lists agents at work by repo, what each is on, and who waits on Rigo", () => {
    const groups = agentsAtWork(
      [
        {
          app: "Precon",
          roster: [
            agent("frontend", "waiting"),
            agent("developer", "working", "alternates export"),
            agent("maintenance", "idle"),
          ],
        },
        { app: "Materials", roster: [agent("developer", "idle")] },
      ],
      NOW,
    );
    expect(groups).toEqual([
      {
        app: "Precon",
        agents: [
          expect.objectContaining({ role: "frontend", on: "OK the new legend?", waiting: true }),
          expect.objectContaining({ role: "developer", on: "alternates export", waiting: false }),
        ],
      },
    ]);
  });

  it("makes two-letter repo badges", () => {
    expect(repoInitials("Precon")).toBe("PC");
    expect(repoInitials("Materials")).toBe("MT");
    expect(repoInitials("BizDev Leads")).toBe("BL");
    expect(repoInitials("Data warehouse")).toBe("DW");
    expect(repoInitials("cfe-custom")).toBe("CC");
    expect(repoInitials("BizDev")).toBe("BD");
    expect(repoInitials("t3code (fleet fork)")).toBe("T3");
  });

  it("splits one Steer box across the repos it names", () => {
    const apps = ["Precon", "BizDev Leads", "Data warehouse"];
    expect(
      splitSteer(
        "Precon: vendor history next. Park drawing compare until Union County is live. BizDev, ship the Union map.",
        apps,
        null,
      ),
    ).toEqual([
      {
        app: "Precon",
        text: "vendor history next. Park drawing compare until Union County is live.",
      },
      { app: "BizDev Leads", text: "ship the Union map." },
    ]);
  });

  it("keeps words that name no repo for the picker, or the picked repo", () => {
    expect(splitSteer("Ship it", ["Precon"], null)).toEqual([{ app: null, text: "Ship it." }]);
    expect(splitSteer("Precon: ship it", ["Precon"], "BizDev Leads")).toEqual([
      { app: "BizDev Leads", text: "Precon: ship it" },
    ]);
    expect(splitSteer("   ", ["Precon"], null)).toEqual([]);
    // A short first word ("Data") doesn't pick a repo on its own; the full name does.
    expect(splitSteer("Load the data nightly", ["Data warehouse"], null)).toEqual([
      { app: null, text: "Load the data nightly." },
    ]);
    expect(splitSteer("Data warehouse: load it nightly", ["Data warehouse"], null)).toEqual([
      { app: "Data warehouse", text: "load it nightly." },
    ]);
  });
});
