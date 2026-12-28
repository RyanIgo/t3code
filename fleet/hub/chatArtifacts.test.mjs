import { describe, expect, it } from "vite-plus/test";

import {
  charterParts,
  listOf,
  charterStatus,
  chatArtifacts,
  chatDoc,
  derivedCharterStatus,
  isActive,
  setArtifactStatus,
} from "./chatArtifacts.mjs";

const DETAILS = [
  "CHARTER (feature)",
  "Outcome: Estimators use the new Precon at precon.cfevans.com.",
  "In scope: a reader for bids; Farmington signed off; one joint cutover",
  "Out of scope: new features (feature hold); dropping old tables",
  "Milestones: M1 Where the split stands (~2h) | M2 The new Precon reads its own bids (~4h) | M3 Cutover (~3h, a window with Rigo)",
  "Assumptions, concerns, clarifications: Precon waits on Drawings. | The deploy settings name the old repo.",
  "Definitions: Cutover: the moment the new app runs | Rule · old tables: dropped 30 days after cutover",
].join("\n");

const charter = (extra = {}) => ({
  id: "c8",
  number: 8,
  title: "Charter: Precon split to production",
  status: "agent",
  details: DETAILS,
  link: "https://hub.example/a/61a2b5341a70",
  comments: [],
  ...extra,
});
const milestone = (number, label, status) => ({
  id: `m${number}`,
  number,
  title: `${label} milestone`,
  status,
  details: `Charter: #8\nwhat it delivers`,
});

describe("charter sets (#216)", () => {
  it("reads the charter's parts as written, with definitions as terms", () => {
    const parts = charterParts(DETAILS);
    expect(parts.outcome).toBe("Estimators use the new Precon at precon.cfevans.com.");
    const view = chatArtifacts({
      state: { items: [charter(), milestone(9, "M1", "done"), milestone(10, "M2", "agent")] },
      artifacts: [],
      stored: {},
      nowMs: Date.parse("2026-12-26T12:00:00Z"),
    });
    const [set] = view.charters;
    expect(set.title).toBe("Precon split to production");
    expect(set.page).toBe("61a2b5341a70");
    expect(set.inScope).toEqual([
      "a reader for bids",
      "Farmington signed off",
      "one joint cutover",
    ]);
    expect(set.risks).toEqual([
      "Precon waits on Drawings.",
      "The deploy settings name the old repo.",
    ]);
    expect(set.definitions).toEqual([
      { term: "Cutover", meaning: "the moment the new app runs" },
      { term: "Rule · old tables", meaning: "dropped 30 days after cutover" },
    ]);
    expect(set.milestones).toEqual([
      {
        label: "M1",
        title: "Where the split stands",
        estimate: "~2h",
        number: 9,
        state: "done",
      },
      {
        label: "M2",
        title: "The new Precon reads its own bids",
        estimate: "~4h",
        number: 10,
        state: "in-progress",
      },
      { label: "M3", title: "Cutover", estimate: "~3h", number: null, state: "planned" },
    ]);
    expect(set.status).toBe("in-progress");
  });

  it("moves through the ladder from the Work Items; a way out set on the hub wins", () => {
    const open = { kind: "question", text: "Approve the charter?" };
    expect(derivedCharterStatus(charter(), [])).toBe("draft");
    expect(derivedCharterStatus(charter({ comments: [open] }), [])).toBe("for-review");
    expect(derivedCharterStatus(charter({ comments: [{ kind: "decided" }] }), [])).toBe("reviewed");
    expect(derivedCharterStatus(charter(), [milestone(9, "M1", "done")])).toBe("done");
    expect(
      derivedCharterStatus(charter({ details: DETAILS.replace("(feature)", "(dropped)") }), []),
    ).toBe("dropped");
    expect(charterStatus("reviewed", "in-progress")).toBe("in-progress");
    expect(charterStatus("reviewed", "draft")).toBe("reviewed");
    expect(charterStatus("replaced", "in-progress")).toBe("replaced");
  });
});

describe("artifact pages (#216)", () => {
  const nowMs = Date.parse("2026-12-26T12:00:00Z");
  const page = (id, title, updatedAt) => ({ id, title, updatedAt, kind: "html" });

  it("leaves a charter's page in its set, groups the rest, and finds the items linking to them", () => {
    const view = chatArtifacts({
      state: {
        items: [
          charter(),
          { id: "i10", number: 10, title: "M2", details: "See /a/aaaaaaaaaaaa for the write-up" },
        ],
      },
      artifacts: [
        page("61a2b5341a70", "Charter: Precon split to production", "2026-12-22T10:00:00Z"),
        page("aaaaaaaaaaaa", "The new Precon reads its own bids", "2026-12-25T10:00:00Z"),
        page("bbbbbbbbbbbb", "Charter: an older plan", "2026-11-01T10:00:00Z"),
      ],
      stored: { artifacts: { bbbbbbbbbbbb: { status: "replaced" } } },
      nowMs,
    });
    expect(view.artifacts).toEqual([
      {
        id: "aaaaaaaaaaaa",
        title: "The new Precon reads its own bids",
        updatedAt: "2026-12-25T10:00:00Z",
        group: "short",
        status: "draft",
        items: [10],
      },
      {
        id: "bbbbbbbbbbbb",
        title: "Charter: an older plan",
        updatedAt: "2026-11-01T10:00:00Z",
        group: "long",
        status: "replaced",
        items: [],
      },
    ]);
  });

  it("puts an old page nobody gave a status under Inactive, and a Reviewed write-up too", () => {
    const view = chatArtifacts({
      state: { items: [] },
      artifacts: [page("cccccccccccc", "Old mockup", "2026-10-01T00:00:00Z")],
      stored: {},
      nowMs,
    });
    expect(view.artifacts[0]?.status).toBeNull();
    expect(isActive("short", null)).toBe(false);
    expect(isActive("short", "reviewed")).toBe(false);
    expect(isActive("long", "reviewed")).toBe(true);
    expect(isActive("short", "for-review")).toBe(true);
  });
});

describe("setting a status (#216)", () => {
  const at = "2026-12-26T12:00:00Z";
  it("keeps it per chat, checks the ladder, and leaves Reviewed to Rigo", () => {
    const doc = { workItems: { t1: { items: [charter()] } } };
    expect(
      setArtifactStatus(
        doc,
        { thread: "t1", artifact: "aaaaaaaaaaaa", status: "for-review" },
        {
          rigo: false,
          by: "agent",
          at,
        },
      ),
    ).toBeNull();
    expect(doc.chatArtifacts.t1.artifacts.aaaaaaaaaaaa).toEqual({
      status: "for-review",
      at,
      by: "agent",
    });
    expect(
      setArtifactStatus(
        doc,
        { thread: "t1", artifact: "aaaaaaaaaaaa", status: "reviewed" },
        {
          rigo: false,
          by: "agent",
          at,
        },
      ),
    ).toBe("Only Rigo marks it Reviewed.");
    expect(
      setArtifactStatus(
        doc,
        { thread: "t1", artifact: "aaaaaaaaaaaa", status: "in-progress" },
        {
          rigo: true,
          by: "Rigo",
          at,
        },
      ),
    ).toMatch(/^Status must be one of/);
    expect(
      setArtifactStatus(
        doc,
        { thread: "t1", charter: 8, status: "replaced" },
        {
          rigo: true,
          by: "Rigo",
          at,
        },
      ),
    ).toBeNull();
    expect(
      setArtifactStatus(
        doc,
        { thread: "t1", charter: 99, status: "done" },
        {
          rigo: true,
          by: "Rigo",
          at,
        },
      ),
    ).toBe("No charter #99 in this chat.");
  });
});

describe("charter lists (#216)", () => {
  it("splits on | first, else on ; outside parentheses", () => {
    expect(listOf("a reader (proves it; then redo); settings; a plan")).toEqual([
      "a reader (proves it; then redo)",
      "settings",
      "a plan",
    ]);
    expect(listOf("Decided: one cutover; a window | Reader on WSL")).toEqual([
      "Decided: one cutover; a window",
      "Reader on WSL",
    ]);
  });
});

describe("the chat's living doc (#237)", () => {
  const thread = { environmentId: "e1", threadId: "t1" };
  const doc = (id, createdAt, extra = {}) => ({
    id,
    kind: "doc",
    title: `Doc ${id}`,
    thread,
    version: 3,
    createdAt,
    updatedAt: "2026-12-28T10:00:00.000Z",
    tabs: [
      { key: "charter", title: "Charter", version: 1 },
      { key: "plan", title: "Plan", version: 3 },
    ],
    ...extra,
  });

  it("is the newest doc published from the chat, with each tab's last-changed version", () => {
    const view = chatDoc(
      [
        doc("aaaaaaaaaaaa", "2026-12-20T10:00:00.000Z"),
        doc("bbbbbbbbbbbb", "2026-12-27T10:00:00.000Z"),
        doc("cccccccccccc", "2026-12-28T10:00:00.000Z", {
          thread: { environmentId: "e1", threadId: "other" },
        }),
        { id: "dddddddddddd", kind: "html", title: "A page", thread, createdAt: "2026-12-29" },
      ],
      "t1",
    );
    expect(view).toEqual({
      id: "bbbbbbbbbbbb",
      title: "Doc bbbbbbbbbbbb",
      version: 3,
      updatedAt: "2026-12-28T10:00:00.000Z",
      tabs: [
        { key: "charter", title: "Charter", version: 1 },
        { key: "plan", title: "Plan", version: 3 },
      ],
    });
  });

  it("is null for a chat with no doc", () => {
    expect(chatDoc([doc("aaaaaaaaaaaa", "2026-12-20")], "t2")).toBeNull();
  });
});
