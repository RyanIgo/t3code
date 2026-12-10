import { describe, expect, it } from "vite-plus/test";

import { HUB_ONLY_ENVIRONMENT, itemsChatPlace } from "./itemsChat";

const known = [
  { id: "t-known", environmentId: "env-mac" },
  { id: "t-other", environmentId: "env-hp" },
];
const connected = ["env-hub", "env-mac", "env-hp"];

describe("itemsChatPlace", () => {
  it("uses the machine the hub reported", () => {
    expect(
      itemsChatPlace(
        { threadId: "t-known", environmentId: "env-hub" },
        known,
        "env-local",
        connected,
        false,
      ),
    ).toEqual({ environmentId: "env-hub", live: true });
  });

  it("finds the chat on a machine this window knows when the hub has none", () => {
    expect(
      itemsChatPlace(
        { threadId: "t-known", environmentId: null },
        known,
        "env-local",
        connected,
        false,
      ),
    ).toEqual({ environmentId: "env-mac", live: true });
  });

  it("opens hub-only on this machine when nobody knows the chat (#61)", () => {
    expect(
      itemsChatPlace(
        { threadId: "t-gone", environmentId: null },
        known,
        "env-local",
        connected,
        false,
      ),
    ).toEqual({ environmentId: "env-local", live: false });
  });

  // #61 regression: the hub page has no machine of its own, so this used to stay on
  // "Connecting to this machine…" forever.
  it("opens hub-only at once when nobody knows the chat and this window has no machine", () => {
    expect(
      itemsChatPlace({ threadId: "t-gone", environmentId: null }, known, null, [], false),
    ).toEqual({ environmentId: HUB_ONLY_ENVIRONMENT, live: false });
  });

  it("waits for a known machine that isn't connected yet, then goes hub-only", () => {
    const chat = { threadId: "t-x", environmentId: "env-away" };
    expect(itemsChatPlace(chat, known, null, connected, false)).toBeNull();
    expect(itemsChatPlace(chat, known, null, connected, true)).toEqual({
      environmentId: "env-away",
      live: false,
    });
  });

  it("turns live again when the machine connects after the wait", () => {
    expect(
      itemsChatPlace(
        { threadId: "t-x", environmentId: "env-away" },
        known,
        null,
        [...connected, "env-away"],
        true,
      ),
    ).toEqual({ environmentId: "env-away", live: true });
  });
});
