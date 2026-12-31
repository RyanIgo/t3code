import { describe, expect, it } from "vite-plus/test";

import {
  answeredGoAhead,
  auditMark,
  evaluatorBrief,
  flagMark,
  helperBrief,
  MODE_BANNERS,
  PLAN_MARK,
  planPrompt,
  withoutPlan,
  releaseBrief,
  releaseStepsFrom,
} from "./brief.mjs";

const item = {
  id: "wi_1",
  number: 9,
  type: "fix",
  title: "Header overlaps",
  flagged: false,
  images: [],
  comments: [{ by: "rigo", kind: "note", text: "still overlaps" }],
};
const chat = "mcp:launch:abc";

describe("helperBrief", () => {
  it("#214: has the helper record its code tests and an end-to-end run with pictures", () => {
    const text = helperBrief(item, { chat });
    expect(text).toContain(`items proof 9 code "<what the tests cover>"`);
    expect(text).toContain(
      `items proof 9 e2e "<the flow you walked and what you saw>" --image <file>`,
    );
    expect(text).toContain("never whether it works");
    // Plumbing has nothing to see: code tests only.
    expect(helperBrief({ ...item, kind: "plumbing" }, { chat })).not.toContain("proof 9 e2e");
  });

  it("has the helper merge into the named dev branch, with no deploy or test cards", () => {
    const text = helperBrief(item, { chat, branch: "helper/9", dev: "fleet/dev" });
    expect(text).toContain("Commit on branch helper/9");
    expect(text).toContain("merge it into the dev branch fleet/dev: pull, merge, push");
    expect(text).toContain("never force-push");
    expect(text).toContain("No deploy or release, and no test cards");
    expect(text).toContain(
      `items note 9 "Merged into the dev branch at <sha>: <what changed, what to look at>" --chat ${chat}`,
    );
    expect(text).not.toContain("Don't merge");
    expect(text).not.toContain("foryou");
  });

  it("falls back to the repo's own dev branch and the helper's own branch", () => {
    const text = helperBrief(item, { chat });
    expect(text).toContain("Commit on your own branch");
    expect(text).toContain(
      "the repo's dev branch (its CLAUDE.md or `desk.mjs records` says which)",
    );
  });

  it("#69: the flag is the default; off or unflaggable ships as is and blocks every batch", () => {
    const on = helperBrief({ ...item, flagged: true }, { chat });
    expect(on).toContain("Release flag: ON (the default for every item)");
    expect(on).toContain('"wi_1": { "stage": "dev"');
    expect(on).toContain(`items flag 9 none "<why>" --chat ${chat}`);
    expect(on).not.toContain("Ship the change as is");
    const off = helperBrief({ ...item, flagged: false, flagOff: "rigo" }, { chat });
    expect(off).toContain("Release flag: OFF (Rigo switched it off");
    expect(off).toContain("blocks every release batch until it passes or is reverted");
    const none = helperBrief(
      { ...item, flagged: true, unflaggable: { reason: "schema" } },
      { chat },
    );
    expect(none).toContain("Release flag: NONE (named by the dev thread: schema)");
  });

  it("#91: a legacy item with no flag change by Rigo says so, not that he switched it off", () => {
    const legacy = helperBrief({ ...item, flagged: false, flagOff: "legacy" }, { chat });
    expect(legacy).toContain("Release flag: NONE (the item was made before release flags existed)");
    expect(legacy).not.toContain("Rigo switched it off");
    expect(legacy).toContain("blocks every release batch until it passes or is reverted");
  });

  it("#91: the brief says how the item passes: ui by Rigo's card, plumbing by check + auditor", () => {
    expect(helperBrief({ ...item, flagged: true }, { chat })).toContain("Kind: UI.");
    const plumbing = helperBrief({ ...item, flagged: true, kind: "plumbing" }, { chat });
    expect(plumbing).toContain("Kind: PLUMBING (no card for Rigo)");
    expect(plumbing).toContain("Never record the check yourself");
  });

  it("#91: items show marks: legacy flag, plumbing audit states", () => {
    expect(flagMark({ id: "x", flagged: false, flagOff: "legacy" })).toBe(
      "no release flag (made before flags existed): blocks every batch until it passes or is reverted",
    );
    expect(flagMark({ id: "x", flagged: false, flagOff: "rigo" })).toMatch(
      /^flag switched off by Rigo/,
    );
    expect(flagMark({ id: "x", flagged: true })).toBe("flag #x");
    expect(auditMark({ status: "done", summary: { audit: "confirmed" } })).toContain(
      "auditor-confirmed",
    );
    expect(auditMark({ status: "done", summary: { audit: "checked" } })).toContain(
      "passed, checked by the agent",
    );
    expect(auditMark({ status: "agent", summary: { audit: "held" } })).toContain("NOT PASSED YET");
    expect(auditMark({ status: "agent", summary: { audit: "disputed" } })).toContain("DISPUTED");
    expect(auditMark({ status: "agent", summary: { audit: null } })).toContain("items verify");
  });

  it("keeps Rigo's feedback and the flag rule", () => {
    const text = helperBrief({ ...item, flagged: true }, { chat });
    expect(text).toContain("- still overlaps");
    expect(text).toContain('useReleaseFlag("wi_1")');
  });
});

describe("MODE_BANNERS", () => {
  it("tells a Realtime dev thread helpers merge, it posts cards on its preview, deploys batch", () => {
    expect(MODE_BANNERS.realtime).toContain("helpers who merge into your dev branch");
    expect(MODE_BANNERS.realtime).toContain("post the test cards on it");
    expect(MODE_BANNERS.realtime).toContain("deploy only a release batch Rigo approved");
  });

  it("#68: says the same as the hub's Realtime and Later wake text", async () => {
    const { MODE_ASK } = await import("../../hub/workItems.mjs");
    for (const mode of ["realtime", "later"])
      for (const words of [
        "merge into your dev branch",
        "a small UI change on one screen you make yourself",
        "post the test cards on it",
        "release batch Rigo approved",
      ]) {
        expect(MODE_BANNERS[mode], `${mode} banner`).toContain(words);
        expect(MODE_ASK[mode], `${mode} hub text`).toContain(words);
      }
  });
});

describe("#84: the release helper's brief", () => {
  const batch = {
    id: "b-handed",
    number: 4,
    status: "approved",
    summary: "Header and footer",
    items: [61, 62],
    release: { branch: "release/b4-handed", commit: "feed1234beef", flags: ["wi_61"] },
  };

  it("names the batch, its release branch and commit, the steps, and what it must never do", () => {
    const text = releaseBrief(batch, {
      chat,
      steps: "cut the batch's release branch … the hub deploy script with `--batch <id>` …",
      worktree: "/w/release-b4",
    });
    expect(text).toContain("release batch #4 (id b-handed)");
    expect(text).toContain("release branch release/b4-handed at feed1234beef");
    expect(text).toContain("git worktree add /w/release-b4 release/b4-handed");
    expect(text).toContain("the hub deploy script with `--batch <id>`");
    expect(text).toContain("Every release script takes --batch b-handed");
    expect(text).toContain(`items deploy start "<first step>" --batch b-handed --chat ${chat}`);
    expect(text).toContain(`items deploy done "<one line: what went out>" --chat ${chat}`);
    expect(text).toMatch(
      /Never: deploy anything but this batch, change code.*merge anything.*ask Rigo to approve anything/,
    );
  });

  it("a staged cut: the brief names each flag that ships at dev or me, and its stage", () => {
    const staged = {
      ...batch,
      release: { ...batch.release, stages: { wi_61: "everyone", wi_62: "dev" } },
    };
    const text = releaseBrief(staged, { chat });
    expect(text).toContain("flags on: wi_61");
    expect(text).toContain("not on for everyone: wi_62 at dev (dark on live)");
    expect(releaseBrief(batch, { chat })).not.toContain("staged rollout");
  });

  it("reads the repo's release steps from its AGENTS.md line", () => {
    expect(
      releaseStepsFrom(
        "# x\n- Preview: y. Its production is z, so one release is: cut it, deploy it.\n- other",
      ),
    ).toBe("Preview: y. Its production is z, so one release is: cut it, deploy it.");
    expect(releaseStepsFrom("nothing here")).toBeNull();
  });

  it("tells the helper to rebuild the machines' server program when server code changed", () => {
    const text = releaseBrief(batch, { chat });
    expect(text).toContain("fleet/build-server.sh");
    expect(text).toContain("apps/server or packages");
  });

  it("says Rigo's answered go-ahead covers the critical change, so the helper doesn't stop again (release 111)", () => {
    const hold = (answer) => ({
      items: [
        {
          number: 61,
          blocked: {
            kind: "approval",
            deployHold: "d1",
            text: "Go-ahead to deploy: Release 4 adds a migration",
            answeredAt: "2026-12-31T15:00:00.000Z",
            ...(answer ? { answer } : {}),
          },
        },
      ],
    });
    const goAhead = answeredGoAhead(hold(), batch);
    expect(goAhead).toMatchObject({ item: 61, answer: "Approve" });
    expect(releaseBrief(batch, { chat, goAhead })).toContain("already gave the go-ahead");
    expect(answeredGoAhead(hold("Decline"), batch)).toBeNull();
    expect(
      answeredGoAhead({ items: [{ number: 61, blocked: { deployHold: "d1" } }] }, batch),
    ).toBeNull();
    expect(releaseBrief(batch, { chat })).not.toContain("already gave the go-ahead");
  });

  it("puts the server build in this repo's own release steps", async () => {
    const { readFileSync } = await import("node:fs");
    const agents = readFileSync(new URL("../../../AGENTS.md", import.meta.url), "utf8");
    expect(releaseStepsFrom(agents)).toContain("fleet/build-server.sh --batch <id>");
  });
});

describe("#85: the fix brief after a failed card", () => {
  const failedItem = {
    ...item,
    helper: { thread: "helper-builder-5" },
    pastHelpers: [{ thread: "helper-old-2" }],
    comments: [
      {
        by: "agent",
        kind: "note",
        at: "2026-12-10T09:40:00Z",
        text: "Merged into the dev branch at abc1234: header",
      },
      {
        id: "t1",
        by: "agent",
        kind: "test",
        text: "Open Home; the header sits above the list",
        pass: "No overlap",
      },
      {
        id: "r1",
        by: "rigo",
        kind: "result",
        testId: "t1",
        outcome: "fail",
        text: "Still overlaps.\nOn the phone.",
        images: ["0123456789abcdef01234567.png"],
      },
    ],
  };

  it("carries the failure, the card, what passing looks like, the helper and the history", () => {
    const text = helperBrief(failedItem, { chat, fix: true });
    expect(text.startsWith("FIX: Rigo failed a check on #9.")).toBe(true);
    expect(text).toContain("The check: Open Home; the header sits above the list");
    expect(text).toContain("Passing looks like: No overlap");
    expect(text).toContain("His failure note (whole): Still overlaps.\nOn the phone.");
    expect(text).toContain("0123456789abcdef01234567.png");
    expect(text).toContain("Built by helper chat helper-builder-5 (before it: helper-old-2)");
    expect(text).toContain("Merged into the dev branch at abc1234: header");
    // The usual rules follow.
    expect(text).toContain("No deploy or release, and no test cards");
  });

  it("is the usual brief without --fix, or with no failed card", () => {
    expect(helperBrief(failedItem, { chat })).not.toContain("FIX:");
    expect(helperBrief(item, { chat, fix: true })).not.toContain("FIX:");
  });
});

describe("#98: the fix brief after the auditor disputed a check", () => {
  it("carries the check, the auditor's reason and the helper that built it", () => {
    const item = {
      number: 7,
      type: "fix",
      title: "Guard wakes",
      kind: "plumbing",
      flagged: true,
      helper: { thread: "thread:helper-9" },
      check: {
        build: "abc1234",
        what: "guard refuses a push",
        audit: { outcome: "disputed", text: "fails at the head", at: "2026-12-10T10:00:00.000Z" },
      },
      comments: [],
    };
    const brief = helperBrief(item, { chat: "thread:dev-1", fix: true });
    expect(brief).toContain("FIX: the auditor disputed the agent check on #7");
    expect(brief).toContain("The check (at abc1234): guard refuses a push");
    expect(brief).toContain("Why it doesn't hold (the auditor, whole): fails at the head");
    expect(brief).toContain("Built by helper chat thread:helper-9");
  });
});

describe("planned items", () => {
  const planned = {
    ...item,
    details: `Header overlaps on phones.\n\n${PLAN_MARK}, 2026-12-21\nD1 Fix header: one line\n   Check: vp test run header -> passes`,
  };

  it("planPrompt asks for deliverables with runnable checks, Rigo's questions first, saved below his text", () => {
    const text = planPrompt(item, { chat });
    expect(text).toContain("Plan Work Item #9 (fix): Header overlaps");
    expect(text).toContain("checks a machine can run");
    expect(text).toContain(`items ask 9 "<question>"`);
    expect(text).toContain(
      `items update 9 --details "<Details now, a blank line, then the plan>" --chat ${chat}`,
    );
    expect(text).toContain(`${PLAN_MARK}, `);
    expect(text).toContain("Rigo's latest feedback:\n- still overlaps");
    expect(text).not.toContain("already has a plan");
  });

  it("planPrompt revises an existing plan instead of adding a second", () => {
    expect(planPrompt(planned, { chat })).toContain("already has a plan: revise it in place");
  });

  it("a planned item's brief tells the helper to work it to the end on its own checks", () => {
    const text = helperBrief(planned, { chat });
    expect(text).toContain("AUTONOMOUS RUN");
    expect(text).toContain(
      `items progress 9 building "D<n> passes: <check> -> <what it showed>" --chat ${chat}`,
    );
    expect(text).toContain("Never drop or weaken a check to hide a failure");
    expect(text).toContain("Check changed: <old> -> <new>");
    expect(text).toContain("go on with the deliverables that don't depend on the answer");
    expect(text).not.toContain("Then stop and report back; don't guess.");
  });

  it("withoutPlan drops the plan and keeps Rigo's text; no plan leaves it as is", () => {
    expect(withoutPlan(planned.details)).toBe("Header overlaps on phones.");
    expect(withoutPlan("just text")).toBe("just text");
    expect(withoutPlan(undefined)).toBe("");
    expect(
      helperBrief({ ...planned, details: withoutPlan(planned.details) }, { chat }),
    ).not.toContain("AUTONOMOUS RUN");
  });

  it("evaluatorBrief reruns the plan's checks read-only at the build and records one note", () => {
    const text = evaluatorBrief(
      {
        ...planned,
        comments: [{ by: "agent", kind: "note", text: "Check changed: a -> b, because c" }],
      },
      { chat, build: "abc123", dev: "fleet/dev" },
    );
    expect(text).toContain("You did not build it");
    expect(text).toContain("Build to check: at abc123 on fleet/dev.");
    expect(text).toContain("Read-only: no commits, no merges, no pushes.");
    expect(text).toContain("- Check changed: a -> b, because c");
    expect(text).toContain(`items note 9 "Evaluator at abc123: D1 pass`);
    expect(text).toContain("never record items verify");
    expect(text).toContain("D1 Fix header");
  });

  it("an item without a plan keeps the usual brief", () => {
    const text = helperBrief(item, { chat });
    expect(text).not.toContain("AUTONOMOUS RUN");
    expect(text).toContain("Then stop and report back; don't guess.");
  });
});

describe("#245: the brief's flag after the item's first one shipped", () => {
  const flagged = { ...item, id: "e3c5fc2a027f-ok", number: 239, flagged: true };

  it("names the follow-up flag and the command that records it first", () => {
    const text = helperBrief(flagged, {
      chat,
      flagShipped: { next: "e3c5fc2a027f-ok-2", shippedIn: 105 },
    });
    expect(text).toContain(`Its flag "e3c5fc2a027f-ok" already shipped in batch #105`);
    expect(text).toContain(`items flag 239 name e3c5fc2a027f-ok-2 --chat ${chat}`);
    expect(text).toContain(`Put the whole change behind flag "e3c5fc2a027f-ok-2"`);
    expect(text).toContain("items flag 239 name <flag>");
  });

  it("an unshipped flag keeps the item's own, with the record line", () => {
    const text = helperBrief(flagged, { chat, flagShipped: {} });
    expect(text).toContain(`Put the whole change behind flag "e3c5fc2a027f-ok"`);
    expect(text).not.toContain("already shipped");
    expect(text).toContain("items flag 239 name <flag>");
  });

  it("with its flag off (an older hub) the brief is as before", () => {
    const text = helperBrief(flagged, { chat });
    expect(text).not.toContain("name <flag>");
    expect(text).not.toContain("already shipped");
  });
});
