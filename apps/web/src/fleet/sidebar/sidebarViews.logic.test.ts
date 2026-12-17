import { describe, expect, it } from "vite-plus/test";

import { pinContext } from "./sidebarViews.logic";

describe("pinContext", () => {
  it("names the repo and the kind of chat", () => {
    expect(pinContext({ app: "Precon", group: "tickets" })).toBe("Precon · Ticket");
    expect(pinContext({ app: "Precon", group: "frontend" })).toBe("Precon · Front-end");
  });
  it("leaves out what it doesn't know", () => {
    expect(pinContext({ app: "Precon", group: "other" })).toBe("Precon");
    expect(pinContext({ app: null, group: "developer" })).toBe("Developer");
    expect(pinContext({ app: null, group: "other" })).toBeNull();
    expect(pinContext(null)).toBeNull();
  });
});
