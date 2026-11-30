import { describe, expect, it } from "vite-plus/test";

import { boardSearchFromUrl, stageOfTarget } from "./boardSearch.logic";

describe("boardSearchFromUrl", () => {
  it("keeps a valid stage address and drops a broken one", () => {
    expect(boardSearchFromUrl({ stage: "decide", id: "nth8oq031" })).toMatchObject({
      stage: "decide",
      id: "nth8oq031",
    });
    const pr = "https://github.com/cfevans/cfe-drawings/pull/384";
    expect(boardSearchFromUrl({ stage: "merge", url: pr })).toMatchObject({
      stage: "merge",
      url: pr,
    });
    expect(boardSearchFromUrl({ stage: "merge", url: "https://evil.example/pull/1" }).stage).toBe(
      undefined,
    );
    expect(
      boardSearchFromUrl({ stage: "do", planner: "35561033-aaaa", todo: "Send Austin his steps" }),
    ).toMatchObject({ stage: "do", planner: "35561033-aaaa", todo: "Send Austin his steps" });
    expect(boardSearchFromUrl({ tab: "stories" })).toMatchObject({
      tab: "stories",
      stage: undefined,
    });
  });
  it("moves an old #desk= stage link to its address", () => {
    expect(stageOfTarget({ kind: "test", sheet: "abc123def" })).toEqual({
      stage: "test",
      id: "abc123def",
    });
    expect(stageOfTarget({ kind: "today" })).toBeNull();
  });
});
