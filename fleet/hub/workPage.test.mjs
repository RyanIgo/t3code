import { describe, expect, it } from "vite-plus/test";

import {
  addLine,
  changeComments,
  dismissLine,
  lineAnchor,
  placeComments,
  defaultPage,
  findLine,
  markLine,
  mergeText,
  moveLine,
  removeLine,
  sectionCounts,
  sniffImage,
} from "./workPage.mjs";

describe("mergeText", () => {
  const base = "# A\n- [ ] one\n- [ ] two\n# B\n- [ ] three";

  it("lands edits on different lines from both sides", () => {
    const mine = base.replace("one", "one edited");
    const theirs = base.replace("three", "three + agent note");
    expect(mergeText(base, mine, theirs)).toBe(
      "# A\n- [ ] one edited\n- [ ] two\n# B\n- [ ] three + agent note",
    );
  });

  it("keeps a line an agent added while the editor moved another", () => {
    const mine = "# A\n- [ ] two\n- [ ] one\n# B\n- [ ] three";
    const theirs = `${base}\n- [ ] from agent`;
    const merged = mergeText(base, mine, theirs);
    expect(merged.split("\n")).toContain("- [ ] from agent");
    expect(merged.indexOf("two")).toBeLessThan(merged.indexOf("one"));
  });

  it("keeps both when the same line changed on both sides", () => {
    const merged = mergeText(base, base.replace("two", "me"), base.replace("two", "them"));
    expect(merged).toContain("- [ ] me");
    expect(merged).toContain("- [ ] them");
    expect(merged).not.toContain("- [ ] two");
  });

  it("takes the other side when one side did not change", () => {
    expect(mergeText(base, base, "x")).toBe("x");
    expect(mergeText(base, "y", base)).toBe("y");
  });
});

describe("line operations", () => {
  const text = "# Working on\n- [ ] ship Review tab\n\n# Squirrels\n- idea\n\n# Done\n";

  it("adds at the end of a section, or creates it", () => {
    expect(addLine(text, "Squirrels", "faster tests").split("\n")).toEqual([
      "# Working on",
      "- [ ] ship Review tab",
      "",
      "# Squirrels",
      "- idea",
      "- [ ] faster tests",
      "",
      "# Done",
      "",
    ]);
    expect(addLine(text, "To test", "login").endsWith("# To test\n- [ ] login\n")).toBe(true);
    expect(addLine(text, "Done", "x", { top: true })).toContain("# Done\n- [ ] x");
  });

  it("finds a line by text or number and refuses ambiguity", () => {
    expect(findLine(text, "review tab").index).toBe(1);
    expect(findLine(text, "5").index).toBe(4);
    expect(findLine(text, "nothing").error).toMatch(/No line/);
    expect(findLine("- a x\n- b x", "x").error).toMatch(/2 lines/);
  });

  it("moves a line between sections", () => {
    const moved = moveLine(text, "idea", "Working on");
    expect(moved.text.split("\n").slice(0, 3)).toEqual([
      "# Working on",
      "- [ ] ship Review tab",
      "- idea",
    ]);
  });

  it("marks and removes lines", () => {
    expect(markLine(text, "review tab", "done").line).toBe("- [x] ship Review tab");
    expect(markLine(text, "idea", "failed").line).toBe("- [!] idea");
    expect(removeLine(text, "idea").text).not.toContain("idea");
  });

  it("counts open tasks per section", () => {
    expect(sectionCounts(defaultPage()).map((s) => s.name)).toEqual([
      "Working on",
      "Priority",
      "Squirrels",
      "To test",
      "Feedback",
      "Done",
    ]);
    expect(sectionCounts(text)[0]).toEqual({ name: "Working on", open: 1, lines: 1 });
  });
});

describe("sniffImage", () => {
  it("knows pictures by their first bytes and refuses the rest", () => {
    expect(
      sniffImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.ext,
    ).toBe("png");
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(sniffImage(Buffer.from("GIF89a"))?.ext).toBe("gif");
    expect(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe("webp");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImage(Buffer.from("<html>"))).toBeNull();
  });
});

describe("page comments", () => {
  const stamp = (id) => ({ at: "2026-12-02T10:00:00Z", by: "rigo", id });

  it("anchors a line by its words, so ticking or indenting it keeps the comments", () => {
    expect(lineAnchor("  - [ ] Fix the   Login")).toBe("fix the login");
    expect(lineAnchor("- [x] Fix the Login")).toBe("fix the login");
    expect(lineAnchor("# To test")).toBe("to test");
  });

  it("starts a thread, replies, resolves and reopens on reply", () => {
    const started = changeComments(
      [],
      { op: "new", anchor: "- [ ] Fix login", text: "Still broken" },
      stamp("a1"),
    );
    expect(started.thread).toMatchObject({ id: "a1", anchor: "fix login", resolved: false });
    const resolved = changeComments(started.threads, { op: "resolve", thread: "a1" }, stamp("x"));
    expect(resolved.thread.resolved).toBe(true);
    const replied = changeComments(
      resolved.threads,
      { op: "reply", thread: "a1", text: "Fixed now" },
      { ...stamp("y"), by: "agent" },
    );
    expect(replied.thread.resolved).toBe(false);
    expect(replied.thread.items.map((item) => item.by)).toEqual(["rigo", "agent"]);
    expect(started.threads[0].items).toHaveLength(1);
  });

  it("types a comment from the one list; Looks good closes it", () => {
    const bug = changeComments(
      [],
      { op: "new", anchor: "Fix login", text: "Broken", type: "bug" },
      stamp("t1"),
    );
    expect(bug.thread).toMatchObject({ type: "bug", resolved: false });
    const good = changeComments(
      bug.threads,
      { op: "type", thread: "t1", type: "good" },
      stamp("t"),
    );
    expect(good.thread).toMatchObject({ type: "good", resolved: true });
    expect(
      changeComments(bug.threads, { op: "type", thread: "t1", type: "nope" }, stamp("t")).error,
    ).toBeTruthy();
    const cleared = changeComments(
      bug.threads,
      { op: "type", thread: "t1", type: null },
      stamp("t"),
    );
    expect(cleared.thread.type).toBeUndefined();
  });

  it("marks each comment new, response or agent, and a typed reply posts the answer", () => {
    const started = changeComments([], { op: "new", anchor: "Fix", text: "Hi" }, stamp("k1"));
    const asked = changeComments(
      started.threads,
      { op: "reply", thread: "k1", text: "Ship it?" },
      { ...stamp("k"), by: "agent" },
    );
    const answered = changeComments(
      asked.threads,
      { op: "reply", thread: "k1", text: "Looks good", type: "good" },
      stamp("k"),
    );
    expect(answered.thread.items.map((item) => item.kind)).toEqual(["new", "agent", "response"]);
    expect(answered.thread).toMatchObject({ type: "good", resolved: true });
    expect(
      changeComments(
        asked.threads,
        { op: "reply", thread: "k1", text: "x", type: "nope" },
        stamp("k"),
      ).error,
    ).toBeTruthy();
  });

  it("refuses empty comments and unknown threads", () => {
    expect(
      changeComments([], { op: "new", anchor: "x", text: "  " }, stamp("a")).error,
    ).toBeTruthy();
    expect(
      changeComments([], { op: "reply", thread: "nope", text: "hi" }, stamp("a")).error,
    ).toBeTruthy();
  });

  it("places threads on the line they belong to, or none when it is gone", () => {
    const { threads } = changeComments(
      [],
      { op: "new", anchor: "- [ ] B", text: "hi" },
      stamp("t"),
    );
    expect(placeComments("# Now\n- [x] B\n", threads)[0].lineNumber).toBe(2);
    expect(placeComments("# Now\n", threads)[0].lineNumber).toBeNull();
  });

  it("dismisses a line with its sub-items only", () => {
    const text = "# Now\n- [ ] A\n  - a1\n  - a2\n- [ ] B\n";
    const result = dismissLine(text, "- [ ] A");
    expect(result.text).toBe("# Now\n- [ ] B\n");
    expect(result.removed).toHaveLength(3);
  });
});
