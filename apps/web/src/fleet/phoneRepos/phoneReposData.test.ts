import { describe, expect, it } from "vite-plus/test";

import { appFromPath, moved, shortTitle, ticketFromPath, ticketInSource } from "./phoneReposData";

describe("phone Repos (#8)", () => {
  it("moves an item within a lane", () => {
    expect(moved(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moved(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });

  it("reads the app from a repo page path", () => {
    expect(appFromPath("/fleet/project?app=BizDev%20Leads#ticket-x")).toBe("BizDev Leads");
    expect(appFromPath("/fleet/repos")).toBeNull();
    expect(appFromPath(undefined)).toBeNull();
  });

  it("finds the ticket a backlog row came from and the one an older link names (#17)", () => {
    expect(ticketInSource("Ticket 972b352e · Blake")).toBe("972b352e");
    expect(ticketInSource("Weekly review")).toBeNull();
    expect(ticketInSource(null)).toBeNull();
    expect(ticketFromPath("/fleet/project?app=Custom%20portal#ticket-972b352e")).toBe("972b352e");
    expect(ticketFromPath("/fleet/project?app=Custom%20portal")).toBeNull();
    expect(ticketFromPath("/fleet/repos#ticket-972b352e")).toBeNull();
    expect(ticketFromPath(undefined)).toBeNull();
  });

  it("titles a message by its first sentence", () => {
    expect(shortTitle("After the alternates column, do vendor history next. Skip the rest.")).toBe(
      "After the alternates column, do vendor history next",
    );
  });
});
