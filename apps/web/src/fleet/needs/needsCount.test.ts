import { describe, expect, it } from "vite-plus/test";

import { RELEASE_FLAGS } from "../releaseFlags";
import { needsGroups, needsGroupsText, ONE_ASK_FLAG } from "./needsCount";

describe("#95: one Needs you number with its groups", () => {
  it("names the groups in order and leaves out the empty ones", () => {
    const count = { total: 6, answer: 3, approve: 0, problems: 1, test: 2 };
    expect(needsGroups(count).map((group) => group.key)).toEqual(["answer", "problems", "test"]);
    expect(needsGroupsText(count)).toBe("Answer 3 · Problems 1 · Test 2");
  });

  it("says nothing when nothing waits", () => {
    expect(needsGroupsText({ total: 0, answer: 0, approve: 0, problems: 0, test: 0 })).toBe("");
  });

  it("sits behind its own release flag", () => {
    expect(RELEASE_FLAGS.get(ONE_ASK_FLAG)?.item).toMatch(/^#95 /);
  });
});
