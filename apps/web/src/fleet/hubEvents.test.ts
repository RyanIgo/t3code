import { describe, expect, it } from "vite-plus/test";

import { changeTopics } from "./hubEvents";

describe("changeTopics", () => {
  it("listens for chat status only with the flag on", () => {
    expect(changeTopics("dev", true)).toEqual(["desknotes", "status"]);
    expect(changeTopics("dev", false)).toEqual(["desknotes"]);
    expect(changeTopics("me", false)).toEqual(["desknotes", "status"]);
    expect(changeTopics("everyone", false)).toEqual(["desknotes", "status"]);
    expect(changeTopics(undefined, true)).toEqual(["desknotes"]);
  });
});
