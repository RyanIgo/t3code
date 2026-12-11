import { describe, expect, it } from "vite-plus/test";

import { oneChatAddress } from "../components/review/reviewWindow";
import { chatCrumbs, HOME_CRUMB } from "./chatPage/PlaceCrumbs";
import {
  frameLinkInPlace,
  isChatPath,
  itemAddress,
  itemAddressFor,
  itemHref,
  phoneItemAddress,
} from "./fleetLinks";

describe("#104 one chat page: links", () => {
  it("builds item links without ?review when the chat is the one page", () => {
    expect(itemHref("t1", "e1", 3, true, true)).toBe("/e1/t1?item=3");
    expect(itemHref("t1", "e1", undefined, true, true)).toBe("/e1/t1?items");
    expect(itemHref("t1", "e1", 0, true, true)).toBe("/e1/t1?item=0");
    // Off: today's Review address.
    expect(itemHref("t1", "e1", 3, true)).toBe("/e1/t1?review&item=3");
    // No machine: still the hub's Work Items page.
    expect(itemHref("t1", null, 3, true, true)).toBe("/hub/items?thread=t1&item=3");
  });

  it("turns an old ?review link into the plain chat address, the item kept", () => {
    expect(itemAddress("/e1/t1?review&item=3", true)).toBe("/e1/t1?item=3");
    expect(itemAddress("/e1/t1?review", true)).toBe("/e1/t1");
    expect(itemAddress("/e1/t1?item=3", true)).toBe("/e1/t1?item=3");
    expect(itemAddress("/hub/items?thread=t1&item=3", true)).toBe("/hub/items?thread=t1&item=3");
    // Off: an item link still becomes Review.
    expect(itemAddress("/e1/t1?item=3")).toBe("/e1/t1?review&item=3");
  });

  it("keeps the phone's Work Items screen for a chat's item link", () => {
    expect(phoneItemAddress("/e1/t1?item=3", true)).toBe("/hub/items?thread=t1&env=e1&item=3");
    expect(phoneItemAddress("/e1/t1?items", true)).toBe("/hub/items?thread=t1&env=e1");
    expect(phoneItemAddress("/e1/t1", true)).toBeNull();
    expect(phoneItemAddress("/e1/t1?item=3")).toBeNull();
    expect(itemAddressFor("/e1/t1?item=3", true, true)).toBe("/hub/items?thread=t1&env=e1&item=3");
    expect(itemAddressFor("/e1/t1?review&item=3", false, true)).toBe("/e1/t1?item=3");
  });

  it("drops ?review from a hub page's links into a chat", () => {
    expect(
      frameLinkInPlace({ href: "/e1/t1?review&item=4", target: "_top" }, "https://hub", {
        oneChat: true,
      }),
    ).toBe("/e1/t1?item=4");
  });

  it("knows a chat's own address from T3's other pages", () => {
    expect(isChatPath("/e1/t1")).toBe(true);
    expect(isChatPath("/hub/overview")).toBe(false);
    expect(isChatPath("/repos/cfe-drawings")).toBe(false);
    expect(isChatPath("/settings/general")).toBe(false);
    expect(isChatPath("/draft/abc")).toBe(false);
    expect(isChatPath("/a/1234abcd")).toBe(false);
    expect(isChatPath("/")).toBe(false);
    expect(isChatPath("/repos/x/tickets/1")).toBe(false);
  });
});

describe("#104 one chat page: old addresses forward", () => {
  const computer = { phone: false, oneChat: true };
  it("forwards an old ?review address to the same chat without it", () => {
    expect(oneChatAddress("/e1/t1?review&item=3", computer)).toBe("/e1/t1?item=3");
    expect(oneChatAddress("/e1/t1?review", computer)).toBe("/e1/t1");
    expect(oneChatAddress("/e1/t1?review&items#x", computer)).toBe("/e1/t1?items#x");
    expect(oneChatAddress("/e1/t1?item=3", computer)).toBeNull();
    expect(oneChatAddress("/hub/overview?review", computer)).toBeNull();
  });

  it("sends a phone to its own Work Items screen, and a plain chat to the chat", () => {
    const phone = { phone: true, oneChat: true };
    expect(oneChatAddress("/e1/t1?review&item=3", phone)).toBe(
      "/hub/items?thread=t1&env=e1&item=3",
    );
    expect(oneChatAddress("/e1/t1?item=3", phone)).toBe("/hub/items?thread=t1&env=e1&item=3");
    expect(oneChatAddress("/e1/t1?review", phone)).toBe("/e1/t1");
    expect(oneChatAddress("/e1/t1", phone)).toBeNull();
  });

  it("changes nothing with the flag off", () => {
    const off = { phone: false, oneChat: false };
    expect(oneChatAddress("/e1/t1?review&item=3", off)).toBeNull();
    expect(oneChatAddress("/e1/t1?review&item=3", { phone: true, oneChat: false })).toBe(
      "/hub/items?thread=t1&env=e1&item=3",
    );
    expect(oneChatAddress("/e1/t1?item=3", { phone: true, oneChat: false })).toBeNull();
  });
});

describe("#104 breadcrumb", () => {
  it("reads Home › repo › chat, each a link", () => {
    expect(
      chatCrumbs({
        repo: { name: "Precon", href: "/repos/precon" },
        ticket: null,
        chat: { title: "Fix export", href: "/e1/t1" },
        item: null,
      }),
    ).toEqual([
      HOME_CRUMB,
      { label: "Precon", href: "/repos/precon", fit: "first" },
      { label: "Fix export", href: "/e1/t1", fit: "last" },
    ]);
    // Home never shrinks; the repo is cut before the chat.
    expect(HOME_CRUMB.fit).toBe("keep");
  });

  it("adds the ticket and the open Work Item", () => {
    const crumbs = chatCrumbs({
      repo: { name: "Precon", href: "/repos/precon" },
      ticket: { id: "T12", title: "Export drops alternates", href: "/repos/precon/tickets/T12" },
      chat: { title: "Fix export", href: "/e1/t1" },
      item: { number: 4, title: "Keep alternates", href: "/e1/t1?item=4" },
    });
    expect(crumbs.map((crumb) => crumb.label)).toEqual([
      "Home",
      "Precon",
      "Ticket T12",
      "Fix export",
      "#4 Keep alternates",
    ]);
    expect(crumbs[2]?.href).toBe("/repos/precon/tickets/T12");
    expect(crumbs[4]?.href).toBe("/e1/t1?item=4");
  });

  it("puts a chat with no repo under Chats", () => {
    const crumbs = chatCrumbs({
      repo: null,
      ticket: null,
      chat: { title: "", href: "/e1/t1" },
      item: null,
    });
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Home", "Chats", "This chat"]);
    expect(crumbs[0]?.href).toBe("/hub/overview");
  });
});
