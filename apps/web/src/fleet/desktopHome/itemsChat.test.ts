import { describe, expect, it } from "vite-plus/test";

import { itemsChatPlace } from "./itemsChat";

const known = [
  { id: "t-known", environmentId: "env-mac" },
  { id: "t-other", environmentId: "env-hp" },
];

describe("itemsChatPlace", () => {
  it("uses the machine the hub reported", () => {
    expect(
      itemsChatPlace({ threadId: "t-known", environmentId: "env-hub" }, known, "env-local"),
    ).toEqual({ environmentId: "env-hub", live: true });
  });

  it("finds the chat on a machine this window knows when the hub has none", () => {
    expect(
      itemsChatPlace({ threadId: "t-known", environmentId: null }, known, "env-local"),
    ).toEqual({
      environmentId: "env-mac",
      live: true,
    });
  });

  it("opens hub-only on this machine when nobody knows the chat (#61)", () => {
    expect(itemsChatPlace({ threadId: "t-gone", environmentId: null }, known, "env-local")).toEqual(
      {
        environmentId: "env-local",
        live: false,
      },
    );
  });

  it("has no place before this window has a machine", () => {
    expect(itemsChatPlace({ threadId: "t-gone", environmentId: null }, known, null)).toBeNull();
  });
});
