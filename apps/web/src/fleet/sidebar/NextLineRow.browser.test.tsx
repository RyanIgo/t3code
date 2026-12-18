import { expect, it } from "vite-plus/test";

import "../../index.css";

import { render } from "../../../test/render";
import { NextLineRow } from "./NextLineRow";

const LONG =
  "a helper is building the Next line on the cards; you'll get a test card on the preview when it merges, then a release batch to approve once it passes";

it("shows whose move it is as a bold label, in the accent when it is Rigo's", async () => {
  await using screen = await render(
    <div style={{ width: 240 }}>
      <NextLineRow next={{ label: "Your move", yours: true, text: "1. Test #12" }} />
    </div>,
    { router: false },
  );
  const row = screen.container.querySelector("[data-next-line]")!;
  expect(row.textContent).toBe("Your move: 1. Test #12");
  expect(row.querySelector(".font-semibold")?.textContent).toBe("Your move:");
  expect(row.className).toContain("text-warning-foreground");
});

it("wraps a long line to two lines instead of cutting it to one", async () => {
  await using screen = await render(
    <div style={{ width: 240 }}>
      <NextLineRow next={{ label: "Agent's move", yours: false, text: LONG }} />
    </div>,
    { router: false },
  );
  const row = screen.container.querySelector<HTMLElement>("[data-next-line]")!;
  expect(row.className).toContain("text-muted-foreground");
  const line = Number.parseFloat(getComputedStyle(row).lineHeight);
  expect(Math.round(row.getBoundingClientRect().height / line)).toBe(2);
});
