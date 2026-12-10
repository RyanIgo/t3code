import { describe, expect, it } from "vite-plus/test";

import { chatHref, itemHref, repoHref } from "./fleetLinks";

describe("fleet link addresses", () => {
  it("gives a chat and a Work Item a real address, so right-click can open them", () => {
    expect(chatHref("t:1", "env 1")).toBe("/env%201/t%3A1");
    expect(itemHref("t:1", "env 1", 34)).toBe("/env%201/t%3A1?item=34");
    expect(itemHref("t:1", "env 1")).toBe("/env%201/t%3A1");
  });

  it("has no chat address when the chat's machine is unknown", () => {
    expect(chatHref("t:1", null)).toBeUndefined();
  });

  it("opens a Work Item whose chat no machine has on the hub's Work Items page (#61)", () => {
    expect(itemHref("t:1", null, 34)).toBe("/hub/items?thread=t%3A1&item=34");
    expect(itemHref("t:1", null)).toBe("/hub/items?thread=t%3A1");
  });

  it("links a repo page, with a ticket open when given", () => {
    expect(repoHref("Precon", "abc")).toBe("/repos/precon/tickets/abc");
    expect(repoHref("Custom portal")).toBe("/repos/custom-portal");
  });
});
