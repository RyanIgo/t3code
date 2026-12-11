import { describe, expect, it } from "vite-plus/test";

import { needLink } from "./needs/needsData";
import {
  chatHref,
  frameLinkInPlace,
  isOutsideLink,
  itemAddress,
  itemAddressFor,
  phoneItemAddress,
  itemHref,
  repoHref,
  withoutReview,
} from "./fleetLinks";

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

// One address per Work Item, the chat with the item open; every entry point.
describe("#101 one Work Item address", () => {
  const ON = true;

  it("is the chat with the item, including item 0 (Agent asks)", () => {
    expect(itemHref("t:1", "env 1", 34, ON)).toBe("/env%201/t%3A1?item=34");
    expect(itemHref("t:1", "env 1", 0, ON)).toBe("/env%201/t%3A1?item=0");
    expect(itemHref("t:1", "env 1", undefined, ON)).toBe("/env%201/t%3A1?items");
  });

  it("keeps the hub's Work Items page for a chat no machine has, item 0 included", () => {
    expect(itemHref("t:1", null, 0, ON)).toBe("/hub/items?thread=t%3A1&item=0");
    expect(itemHref("t:1", null, 5, ON)).toBe("/hub/items?thread=t%3A1&item=5");
  });

  it("gives Needs you (computer, phone, sidebar, sheet) the same address", () => {
    const need = { threadId: "t1", environmentId: "e1", item: { number: 7 } };
    expect(itemAddress(needLink(need)!.href)).toBe(itemHref("t1", "e1", 7, ON));
    const asks = { threadId: "t1", environmentId: "e1", item: { number: 0 } };
    expect(itemAddress(needLink(asks)!.href)).toBe(itemHref("t1", "e1", 0, ON));
    // A chat-only ask opens the plain chat.
    expect(itemAddress(needLink({ ...need, item: null })!.href)).toBe("/e1/t1");
  });

  it("leaves repo, ticket, hub and outside links as they are", () => {
    expect(itemAddress("/repos/precon/tickets/abc")).toBe("/repos/precon/tickets/abc");
    expect(itemAddress("/hub/items?thread=t1&item=0")).toBe("/hub/items?thread=t1&item=0");
    expect(itemAddress("https://example.com/x?item=1")).toBe("https://example.com/x?item=1");
  });

  it("clears an old ?review without touching the rest", () => {
    expect(withoutReview("/e/t?review&item=3#a")).toBe("/e/t?item=3#a");
    expect(withoutReview("/e/t?review&items")).toBe("/e/t?items");
    expect(withoutReview("/e/t?review")).toBe("/e/t");
  });

  it("opens only other sites in a new tab", () => {
    const origin = "https://hub.example";
    expect(isOutsideLink("/repos/precon", origin)).toBe(false);
    expect(isOutsideLink("https://hub.example/e/t", origin)).toBe(false);
    expect(isOutsideLink("https://github.com/x", origin)).toBe(true);
  });

  it("opens a hub page's chat links in place, not the hub's own framed pages", () => {
    const origin = "https://hub.example";
    expect(frameLinkInPlace({ href: "/e/t", target: "_top" }, origin)).toBe("/e/t");
    expect(frameLinkInPlace({ href: "/e/t", target: "_blank" }, origin)).toBe("/e/t");
    expect(frameLinkInPlace({ href: "/e/t?item=2", target: "_blank" }, origin)).toBe("/e/t?item=2");
    expect(frameLinkInPlace({ href: "/fleet/how", target: "_top" }, origin)).toBeNull();
    expect(frameLinkInPlace({ href: "/e/t", target: "" }, origin)).toBeNull();
    expect(frameLinkInPlace({ href: "https://github.com/x", target: "_blank" }, origin)).toBeNull();
  });
});

describe("a chat's Work Item address", () => {
  it("is the chat with the item open", () => {
    expect(itemHref("t1", "e1", 3)).toBe("/e1/t1?item=3");
    expect(itemHref("t1", "e1", 0)).toBe("/e1/t1?item=0");
    expect(itemHref("t1", "e1")).toBe("/e1/t1");
  });
});

describe("one address: links in a hub document", () => {
  const origin = "https://hub.example";
  const doc = { anyTarget: true, base: "https://hub.example/a/abc123" };

  it("opens links to T3's own pages in place, whatever their target", () => {
    expect(frameLinkInPlace({ href: "/repos/precon", target: "" }, origin, doc)).toBe(
      "/repos/precon",
    );
    expect(frameLinkInPlace({ href: "/e1/t1?item=4", target: "" }, origin, doc)).toBe(
      "/e1/t1?item=4",
    );
    expect(frameLinkInPlace({ href: "/a/def456", target: "_self" }, origin, doc)).toBe("/a/def456");
    expect(frameLinkInPlace({ href: "/hub/overview", target: "" }, origin, doc)).toBe(
      "/hub/overview",
    );
  });

  it("leaves in-page anchors, files, the hub's framed pages and other sites alone", () => {
    expect(frameLinkInPlace({ href: "#notes", target: "" }, origin, doc)).toBeNull();
    expect(frameLinkInPlace({ href: "/a/abc123/shot.png", target: "" }, origin, doc)).toBeNull();
    expect(frameLinkInPlace({ href: "/images/x.png", target: "" }, origin, doc)).toBeNull();
    expect(frameLinkInPlace({ href: "/fleet/how", target: "" }, origin, doc)).toBeNull();
    expect(frameLinkInPlace({ href: "https://github.com/x", target: "" }, origin, doc)).toBeNull();
  });
});

describe("one address on a phone: the phone's Work Items screen", () => {
  it("turns a chat's item address into the phone's screen, item 0 included", () => {
    expect(phoneItemAddress("/env%201/t%3A1?item=4")).toBe(
      "/hub/items?thread=t%3A1&env=env%201&item=4",
    );
    expect(phoneItemAddress("/e1/t1?item=0")).toBe("/hub/items?thread=t1&env=e1&item=0");
    expect(phoneItemAddress("/e1/t1?items")).toBe("/hub/items?thread=t1&env=e1");
    // An old Review address too.
    expect(phoneItemAddress("/e1/t1?review&item=4")).toBe("/hub/items?thread=t1&env=e1&item=4");
  });

  it("leaves every other address alone", () => {
    expect(phoneItemAddress("/e1/t1?review")).toBeNull();
    expect(phoneItemAddress("/e1/t1")).toBeNull();
    expect(phoneItemAddress("/repos/precon?review&item=3")).toBeNull();
    expect(phoneItemAddress("/hub/items?thread=t1&item=3")).toBeNull();
    expect(phoneItemAddress("https://x.example/e/t?review&item=1")).toBeNull();
  });

  it("gives Needs you links the phone's screen on a phone and the chat on a computer", () => {
    const href = needLink({ threadId: "t1", environmentId: "e1", item: { number: 7 } })!.href;
    expect(itemAddressFor(href, true)).toBe("/hub/items?thread=t1&env=e1&item=7");
    expect(itemAddressFor(href, false)).toBe("/e1/t1?item=7");
    expect(itemAddressFor("/e1/t1", true)).toBe("/e1/t1");
  });
});
