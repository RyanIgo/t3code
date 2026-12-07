import { describe, expect, it } from "vite-plus/test";

import { stopHookDecision, turnStartedAt } from "./asksHook.mjs";

const ask = (at, label = "approval on #1") => ({
  label,
  text: "OK to drop the old column?",
  at,
  clear: "node desk.mjs items unblock #1",
  rewrite: 'node desk.mjs items block #1 approval "<new line>"',
});

describe("the end-of-turn asks hook", () => {
  it("is silent outside a T3 chat, on its own continuation, and with nothing open", () => {
    expect(
      stopHookDecision({ input: {}, threadId: null, asks: [ask("2026-12-04T10:00:00Z")] }),
    ).toBeNull();
    expect(
      stopHookDecision({
        input: { stop_hook_active: true },
        threadId: "t1",
        asks: [ask("2026-12-04T10:00:00Z")],
      }),
    ).toBeNull();
    expect(stopHookDecision({ input: {}, threadId: "t1", asks: [] })).toBeNull();
  });

  it("asks the agent to clear or rewrite what's open, with each command", () => {
    const decision = stopHookDecision({
      input: {},
      threadId: "t1",
      asks: [ask("2026-12-04T10:00:00Z")],
      startedAt: "2026-12-04T11:00:00Z",
    });
    expect(decision.decision).toBe("block");
    expect(decision.reason).toContain("approval on #1");
    expect(decision.reason).toContain("items unblock #1");
    expect(decision.reason).toMatch(/Clear each one/);
  });

  it("skips asks raised during this turn", () => {
    expect(
      stopHookDecision({
        input: {},
        threadId: "t1",
        asks: [ask("2026-12-04T11:05:00Z")],
        startedAt: "2026-12-04T11:00:00Z",
      }),
    ).toBeNull();
  });

  it("finds the turn's start: the last prompt, not a tool result", () => {
    const transcript = [
      { type: "user", timestamp: "2026-12-04T10:00:00Z", message: { content: "first" } },
      { type: "assistant", timestamp: "2026-12-04T10:00:05Z", message: { content: [] } },
      {
        type: "user",
        timestamp: "2026-12-04T11:00:00Z",
        message: { content: [{ type: "text", text: "go on" }] },
      },
      {
        type: "user",
        timestamp: "2026-12-04T11:01:00Z",
        message: { content: [{ type: "tool_result", content: "ok" }] },
      },
      { type: "user", isMeta: true, timestamp: "2026-12-04T11:02:00Z", message: { content: "x" } },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n");
    expect(turnStartedAt(transcript)).toBe("2026-12-04T11:00:00Z");
    expect(turnStartedAt("")).toBeNull();
  });
});
