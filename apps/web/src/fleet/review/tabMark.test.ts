import { describe, expect, it } from "vite-plus/test";

import { bareTitle, tabMarkOf } from "./tabMark";

describe("tab mark", () => {
  it("always says where the chat stands", () => {
    expect(tabMarkOf({ working: true, needsInput: false, failed: false })).toBe("working");
    expect(tabMarkOf({ working: false, needsInput: false, failed: false })).toBe("done");
    expect(tabMarkOf({ working: false, needsInput: false, failed: true })).toBe("failed");
  });

  it("waiting on you wins over working and failed", () => {
    expect(tabMarkOf({ working: true, needsInput: true, failed: true })).toBe("needs");
  });

  it("strips its own marks from a title", () => {
    expect(bareTitle("\u22ef My chat")).toBe("My chat");
    expect(bareTitle("! My chat")).toBe("My chat");
    expect(bareTitle("My chat")).toBe("My chat");
  });
});
