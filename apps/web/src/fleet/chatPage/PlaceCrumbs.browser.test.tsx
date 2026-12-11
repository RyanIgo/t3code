import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { chatCrumbs, PlaceCrumbs } from "./PlaceCrumbs";

const LONG = chatCrumbs({
  repo: { name: "Dev platform (T3 + agents)", href: "/repos/t3code" },
  ticket: { id: "T42", title: "A long ticket title", href: "/repos/t3code/tickets/T42" },
  chat: { title: "Dev platform: front-end with Rigo and a very long chat name", href: "/e/t" },
  item: {
    number: 104,
    title: "One chat page: the Review layout is the chat",
    href: "/e/t?item=104",
  },
});

const box = (element: Element) => element.getBoundingClientRect();

describe("the breadcrumb line", () => {
  // The Work Items or Chat column is about this wide at 1280 and 1024 with the sidebar and the
  // browser open, and the whole window when they are closed.
  it.each([1280, 1024, 640, 480])(
    "fits %ipx: the machine tag at the right end, nothing overlaps",
    async (width) => {
      await using _screen = await render(
        <div style={{ width }}>
          <PlaceCrumbs crumbs={LONG} tag="rigo-HP-ENVY-TE01-3xxx" className="h-9 px-3" />
        </div>,
        { router: "/" },
      );
      const line = document.querySelector("[data-place-crumbs]")!;
      const nav = line.querySelector("nav")!;
      const tag = line.querySelector("[data-place-tag]")!;
      expect(box(line).width).toBeLessThanOrEqual(width + 0.5);
      expect(box(tag).right).toBeLessThanOrEqual(box(line).right + 0.5);
      expect(box(nav).right).toBeLessThanOrEqual(box(tag).left + 0.5);
      for (const item of line.querySelectorAll("li")) {
        expect(box(item).right).toBeLessThanOrEqual(box(tag).left + 0.5);
        expect(box(item).height).toBeLessThan(40);
      }
      // Every step is a link and keeps its whole name for hover and screen readers.
      const links = [...line.querySelectorAll("a")];
      expect(links.map((link) => link.getAttribute("aria-label"))).toContain(
        "#104 One chat page: the Review layout is the chat: One chat page: the Review layout is the chat",
      );
      const textOf = (start: string) =>
        links
          .find((link) => link.textContent?.startsWith(start))!
          .querySelector("[data-slot=workspace-breadcrumb-text]")!;
      // Home never shrinks: no ellipsis at any width.
      const home = textOf("Home");
      expect(home.scrollWidth).toBeLessThanOrEqual(home.clientWidth);
      expect(home.textContent).toBe("Home");
      if (width <= 640) {
        // The repo gives up its room before the chat and the item.
        const repo = textOf("Dev platform (");
        expect(repo.scrollWidth).toBeGreaterThan(repo.clientWidth);
        expect(box(textOf("Dev platform:")).width).toBeGreaterThanOrEqual(box(repo).width);
        expect(box(textOf("#104")).width).toBeGreaterThanOrEqual(box(repo).width);
      }
      if (width <= 640) {
        const chat = links.find((link) => link.textContent?.startsWith("Dev platform:"))!;
        const text = chat.querySelector("[data-slot=workspace-breadcrumb-text]")!;
        // Cut with an ellipsis, not spilled.
        expect(text.scrollWidth).toBeGreaterThan(text.clientWidth);
      }
    },
  );
});
