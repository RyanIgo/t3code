import { describe, expect, it } from "vite-plus/test";

import {
  CHARTER_MARK,
  CHARTER_PARTS,
  charterPrompt,
  charterStatus,
  dropCharter,
  isCharter,
  milestoneTimes,
  milestoneLabel,
  milestonesOf,
  scopeAddLine,
  scopeAddQuestion,
  skepticBrief,
  withScopeAdd,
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

  it("#228: the shaped prompt gives the ten parts, the outcome left for Rigo, and the plan", () => {
    const text = charterPrompt("Precon split", { chat, shape: true });
    expect(CHARTER_PARTS).toHaveLength(10);
    for (const part of CHARTER_PARTS) expect(text).toContain(part);
    expect(text).toContain("Outcome: (Rigo writes this");
    expect(text).toContain("Leave the Outcome line as it is: Rigo writes it.");
    for (const part of [
      "Why now:",
      "Who it's for:",
      "How we'll know it worked:",
      "Limits:",
      "Lead agent:",
      "Defaults:",
      "Approval:",
    ])
      expect(text).toContain(part);
    for (const part of [
      "PLAN",
      "done when:",
      "tests: Contract, Feature or Integration",
      "review: Whole feature, Screens, Contract only or a mix",
      "release: straight away, held or gradual",
      "Assumptions:",
      "Risks:",
      "Scope adds:",
      "Change log:",
    ])
      expect(text).toContain(part);
    expect(text).toContain("Claude doc");
    expect(text).toContain(`items charter <n> add "<X>" --to M3`);
    expect(charterPrompt("Precon split", { chat })).not.toContain("Why now:");
  });

  it("#228: a scope add is a dated proposed line under Scope adds, with its schedule effect", () => {
    const line = scopeAddLine("bid exports", {
      to: "M3",
      effect: "+2h, M4 a day later",
      at: "2026-12-27T15:00:00Z",
    });
    expect(line).toBe(
      "- 27 Dec PROPOSED: add bid exports to M3 · schedule: +2h, M4 a day later · Rigo: accept, move or drop",
    );
    const plan = "PLAN\nRisks: none\nScope adds:\n- 20 Dec ACCEPTED: x\nChange log: 21 Dec y";
    expect(withScopeAdd(plan, line)).toBe(
      `PLAN\nRisks: none\nScope adds:\n- 20 Dec ACCEPTED: x\n${line}\nChange log: 21 Dec y`,
    );
    expect(withScopeAdd("CHARTER (feature)", line)).toBe(`CHARTER (feature)\nScope adds:\n${line}`);
  });

  it("#228: an item's milestone label comes from its title", () => {
    expect(milestoneLabel(m1)).toBe("M1");
    expect(milestoneLabel(other)).toBe(null);
  });
});

describe("a scope add's question carries its context lines", () => {
  const charter = { number: 226, title: "Rework the feedback cycle" };

  it("says what led to it and what Accept starts, so the hub takes it with its context rules on", () => {
    const question = scopeAddQuestion(charter, "bid exports", { to: "M3", effect: "+1 day" });
    expect(question).toMatchObject({
      op: "comment",
      item: "#226",
      kind: "question",
      why: "Rigo decides what joins the plan.",
      changes: "Accept puts it in M3 and moves the schedule as stated.",
      background: [
        "Charter #226 Rework the feedback cycle: a scope add was proposed for M3",
        "Schedule effect: +1 day",
      ],
    });
  });

  it("takes the agent's own background when given", () => {
    const question = scopeAddQuestion(charter, "bid exports", {
      to: "M3",
      background: ["27 Dec: Rigo asked for it in the chat"],
    });
    expect(question.background).toEqual(["27 Dec: Rigo asked for it in the chat"]);
  });
});
