import { describe, expect, it } from "vite-plus/test";

import {
  CHARTER_MARK,
  charterPrompt,
  charterStatus,
  dropCharter,
  isCharter,
  milestoneTimes,
  milestonesOf,
  skepticBrief,
} from "./charter.mjs";

const chat = "mcp:launch:abc";
const charter = {
  id: "c",
  number: 4,
  title: "Charter: Precon split",
  status: "sorted",
  details: `${CHARTER_MARK}\nOutcome: Precon runs on its own.`,
  comments: [{ kind: "question", text: "Approve?", at: "2026-12-21T10:00:00Z" }],
};
const m1 = {
  id: "m1",
  number: 5,
  title: "M1 Status and ingest check",
  status: "test",
  details: "Charter: #4\\nWhere the split stands",
  comments: [
    { by: "agent", kind: "note", text: "building: start", at: "2026-12-21T10:00:00Z" },
    {
      by: "agent",
      kind: "note",
      text: "Merged into the dev branch at abc: x",
      at: "2026-12-21T12:30:00Z",
    },
    { by: "agent", kind: "test", id: "t1", text: "check", at: "2026-12-21T13:00:00Z" },
    { by: "rigo", kind: "result", testId: "t1", outcome: "pass", at: "2026-12-21T14:00:00Z" },
  ],
};
const other = { id: "o", number: 40, title: "Other", status: "added", details: "Charter: #44" };

describe("charters", () => {
  it("finds a charter and its milestones, and not another charter's", () => {
    expect(isCharter(charter)).toBe(true);
    expect(isCharter(m1)).toBe(false);
    expect(milestonesOf(charter, [charter, m1, other]).map((m) => m.number)).toEqual([5]);
  });

  it("off changes only the mark, so it stops being a charter", () => {
    const off = dropCharter(charter.details);
    expect(off).toContain("Outcome: Precon runs on its own.");
    expect(isCharter({ details: off })).toBe(false);
  });

  it("the prompt cuts work into 2-3 hour milestones Rigo can check, in plain words", () => {
    const text = charterPrompt("Precon split", { chat });
    expect(text).toContain("about 2-3 hours of agent work");
    expect(text).toContain("no file names, commands or code");
    expect(text).toContain(`items add feature "Charter: Precon split"`);
    expect(text).toContain(`items skeptic <charter number> --chat ${chat}`);
    expect(text).toContain("Assumptions, concerns, clarifications:");
  });

  it("measures agent time to the merge and review time from card to result", () => {
    expect(milestoneTimes(m1)).toEqual({ agent: 2.5, review: 1 });
    expect(milestoneTimes({ comments: [] })).toEqual({ agent: null, review: null });
  });

  it("status has a manager view and a technical view", () => {
    const text = charterStatus(charter, [m1]);
    expect(text).toContain("Manager view");
    expect(text).toContain("Milestones: 0 of 1 done.");
    expect(text).toContain("Agent time so far: 2.5h. Average wait for review: 1.0h.");
    expect(text).toContain("Waiting on Rigo: 1 question(s) on the charter.");
    expect(text).toContain("- #5 M1 Status and ingest check · test · agent 2.5h · review 1.0h");
  });

  it("#208: agent time comes from the hub's run history when it has it", () => {
    const text = charterStatus(charter, [m1], { agentMs: { 5: 45 * 60_000 } });
    expect(text).toContain("Agent time so far (time agents actually ran): 45m.");
    expect(text).toContain("- #5 M1 Status and ingest check · test · agent 45m · review 1.0h");
    const failed = charterStatus(charter, [m1], { runTimeError: "the hub answered 503" });
    expect(failed).toContain(
      "Agent time so far (time agents actually ran): unknown (the hub answered 503).",
    );
    expect(failed).toContain("· agent - ·");
  });

  it("the skeptic advises on a charter, and reviews a milestone against it", () => {
    const onCharter = skepticBrief(charter, { chat, milestones: [m1] });
    expect(onCharter).toContain("You advise; you never block");
    expect(onCharter).toContain("a simpler route");
    expect(onCharter).toContain(`items ask 4 "<question>"`);
    const onMilestone = skepticBrief(m1, { chat, charter });
    expect(onMilestone).toContain("is it really done against its plan and charter?");
    expect(onMilestone).toContain(`items note 5 "Skeptic:`);
  });
});
