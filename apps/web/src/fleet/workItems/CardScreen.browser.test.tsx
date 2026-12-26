import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { CardScreen } from "./CardScreen";
import { imageUrl } from "./workItems";

const LINK = "https://rigo-hp-envy-te01-3xxx.tail0392d7.ts.net:8740/hub/items?thread=dev&item=1";
const PICTURE = `${"a".repeat(24)}.png`;
const card = {
  link: LINK,
  images: [PICTURE],
  checkedAt: "2026-12-16T15:30:00.000Z",
  unchecked: null,
  environmentId: null,
};

it.each([
  [390, true],
  [700, false],
] as const)(
  "one button to the exact screen, its picture and its check, at %ipx",
  async (width, large) => {
    await page.viewport(width, 900);
    await using screen = await render(<CardScreen {...card} large={large} />, { router: false });
    const button = screen.getByText("Open the screen");
    await expect.element(button).toHaveAttribute("href", LINK);
    await expect
      .element(screen.getByRole("img", { name: "What you should see on the screen" }))
      .toHaveAttribute("src", imageUrl(PICTURE));
    await expect.element(screen.getByText(/^Checked on the preview Dec 16/)).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("a card checked after its deploy says the live app, never the preview", async () => {
  await using screen = await render(<CardScreen {...card} live />, { router: false });
  await expect.element(screen.getByText(/^Checked on the live app Dec 16/)).toBeVisible();
  await expect.element(screen.getByText(/on the preview/)).not.toBeInTheDocument();
});

it("says why a card wasn't checked, and never that it was", async () => {
  await using screen = await render(
    <CardScreen {...card} images={[]} checkedAt={null} unchecked="Needs the Excel add-in" />,
    { router: false },
  );
  await expect
    .element(screen.getByText("Not checked automatically: Needs the Excel add-in"))
    .toBeVisible();
  await expect.element(screen.getByText(/Checked on the preview/)).not.toBeInTheDocument();
});

it("a card from before checks, or with an unreadable time, reads as not checked", async () => {
  await using screen = await render(<CardScreen {...card} checkedAt="soon" />, { router: false });
  await expect
    .element(screen.getByText("Not checked automatically: posted before cards were checked"))
    .toBeVisible();
});

it("a localhost link no one can reach from here says so", async () => {
  await using screen = await render(<CardScreen {...card} link="http://localhost:5293/jobs/42" />, {
    router: false,
  });
  await expect.element(screen.getByText(/^Opens only on .* itself\.$/)).toBeVisible();
});

it("opens beside the item with the card's own link when the page has a place for it", async () => {
  const opened: string[] = [];
  await using screen = await render(
    <CardScreen
      {...card}
      link="http://localhost:5293/jobs/42"
      onOpen={(url) => opened.push(url)}
    />,
    { router: false },
  );
  await screen.getByText("Open the screen").click();
  expect(opened).toEqual(["http://localhost:5293/jobs/42"]);
});

it("opens the picture large on a tap, to fill the screen", async () => {
  await page.viewport(1032, 1376);
  await using screen = await render(<CardScreen {...card} />, { router: false });
  await screen
    .getByRole("button", { name: "Open larger: What you should see on the screen" })
    .click();
  const large = page.getByRole("dialog", { name: "What you should see on the screen" });
  await expect.element(large).toBeVisible();
  await page.getByRole("button", { name: "Close the picture" }).click();
  await expect.element(large).not.toBeInTheDocument();
});
