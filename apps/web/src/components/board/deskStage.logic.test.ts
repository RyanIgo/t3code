import { describe, expect, it } from "vite-plus/test";

import { sentPhase } from "./deskStage.logic";

describe("sentPhase", () => {
  const sent = "2026-11-30T13:44:00.000Z";
  it("follows the chat from the send to its result", () => {
    expect(sentPhase(sent, null)).toBe("unknown");
    expect(sentPhase(sent, { working: false, since: "2026-11-30T13:00:00.000Z" })).toBe("waiting");
    expect(sentPhase(sent, { working: true, since: "2026-11-30T13:44:05.000Z" })).toBe("working");
    expect(sentPhase(sent, { working: false, since: "2026-11-30T13:50:00.000Z" })).toBe("finished");
  });
});
