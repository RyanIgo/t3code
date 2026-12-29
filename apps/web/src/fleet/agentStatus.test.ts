import { describe, expect, it } from "vite-plus/test";

import { AGENT_STATUS_WORD, agentStatus, agentStatusLine } from "./agentStatus";
import { summaryStatus } from "./desktopHome/repoCards.logic";

describe("one agent status", () => {
  it("puts Rigo's asks first, then no live chat, then what the chat reports", () => {
    expect(agentStatus({ state: "working" }, 2)).toBe("you");
    expect(agentStatus(null, 1)).toBe("you");
    expect(agentStatus(null, 0)).toBe("stopped");
    expect(agentStatus({ state: "working" }, 0)).toBe("working");
    expect(agentStatus({ state: "idle", running: true }, 0)).toBe("working");
    expect(agentStatus({ state: "idle" }, 0)).toBe("idle");
  });

  it("with the one list read, a chat saying it waits is not Rigo's move", () => {
    expect(agentStatus({ state: "waiting" }, 0)).toBe("idle");
    expect(agentStatus({ state: "waiting" }, null)).toBe("you");
  });

  it("says each status one way", () => {
    expect(Object.values(AGENT_STATUS_WORD)).toEqual([
      "Waiting on you",
      "Working",
      "Idle",
      "Stopped",
    ]);
    expect(agentStatusLine("idle", "bid grid")).toBe("Idle · On: bid grid");
    expect(agentStatusLine("stopped", "bid grid")).toBe("Stopped");
  });

  it("a repo page card idle in its chat never reads Working, whatever items sit with the agent", () => {
    expect(summaryStatus("idle", 0)).toBe("idle");
    expect(summaryStatus("idle", 2)).toBe("test");
    expect(summaryStatus("working", 2)).toBe("working");
    expect(summaryStatus("you", 2)).toBe("you");
  });
});
