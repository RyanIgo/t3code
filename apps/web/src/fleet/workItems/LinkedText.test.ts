import { describe, expect, it } from "vite-plus/test";

import { linkLabel, textBlocks } from "./LinkedText";

describe("#100 card text as lists", () => {
  it("keeps bullets, numbered steps and paragraphs written one per line", () => {
    expect(textBlocks("Lead line\n- one\n- two\n\n1. a\n2. b\nAfter")).toEqual([
      { kind: "p", text: "Lead line" },
      { kind: "ul", items: ["one", "two"] },
      { kind: "ol", items: ["a", "b"], start: 1 },
      { kind: "p", text: "After" },
    ]);
  });
  it("turns an older run-on card's 1) 2) steps and COMPUTER:/PHONE: labels into a list", () => {
    expect(
      textBlocks(
        "Review and links, on the computer: 1) Open any repo chat. 2) Open Review, then Back. PHONE: 3) Tap it.",
      ),
    ).toEqual([
      { kind: "p", text: "Review and links, on the computer:" },
      { kind: "ol", items: ["Open any repo chat.", "Open Review, then Back."], start: 1 },
      { kind: "h", text: "PHONE" },
      { kind: "ol", items: ["Tap it."], start: 3 },
    ]);
  });
  it("leaves a sentence with a single 1) alone", () => {
    expect(textBlocks("Plain text with 1) only one step.")).toEqual([
      { kind: "p", text: "Plain text with 1) only one step." },
    ]);
  });
});

describe("linkLabel", () => {
  it("shows the path for hub and preview addresses and trims others", () => {
    expect(linkLabel("https://rigo-hp.tail0392d7.ts.net:8740/repos/no-such-repo")).toBe(
      "/repos/no-such-repo",
    );
    expect(linkLabel("https://rigo-hp.tail0392d7.ts.net:8740/")).toBe("rigo-hp");
    expect(linkLabel("https://www.github.com/cfevans/t3code/pull/12")).toBe(
      "github.com/cfevans/t3code/pull/12",
    );
  });
});
