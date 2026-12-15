import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { EntryFeedback, EntryHistoryList, RewritingTag } from "./EntryFeedback";

// The Feedback sub-screen in the answer card (~400 px) and at computer width, light and dark:
// nothing spills out of the card sideways. SHOTS=<dir> also saves a screenshot of each.
const entry = {
  threadId: "dev",
  entryId: "dev:q-q1",
  text: "Ship the new search to everyone, or keep it for you until the Friday review?",
  options: ["Switch everyone", "Keep it for you until Friday's review meeting"],
};
const wrong = "Keep it for you until Friday's review meeting";
const history = [
  { at: "2026-12-15T17:01:00.000Z", what: "raised", text: entry.text },
  {
    at: "2026-12-15T17:05:00.000Z",
    what: "feedback",
    kind: "fix",
    option: "Keep it for you until Friday's review meeting",
    text: "Friday is too late for the field team",
  },
];

it.each([
  [400, "light"],
  [400, "dark"],
  [1280, "light"],
  [1280, "dark"],
] as const)("fits at %ipx, %s", async (width, theme) => {
  await page.viewport(width, 900);
  document.documentElement.classList.toggle("dark", theme === "dark");
  const container = document.createElement("div");
  container.className =
    "mx-auto w-full max-w-[400px] rounded-2xl border bg-card p-4 text-foreground";
  document.body.className = "bg-background";
  await using screen = await render(
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-1.5 text-xs">
        Materials › Developer › #3 <RewritingTag />
      </p>
      <EntryFeedback entry={entry} onBack={() => {}} onSent={() => {}} />
      <EntryHistoryList history={history} now={new Date("2026-12-15T18:00:00.000Z")} />
    </div>,
    { container, router: false },
  );
  await screen.getByRole("radio", { name: /Fix this option/ }).click();
  await screen.getByRole("radio", { name: wrong }).click();
  container.querySelector("details")?.setAttribute("open", "");
  await expect.element(screen.getByRole("button", { name: "Send back to rewrite" })).toBeVisible();
  expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth + 1);
  for (const element of container.querySelectorAll("*"))
    expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(
      container.getBoundingClientRect().right + 1,
    );
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots)
    await page.screenshot({
      path: `${shots}/feedback-${width}-${theme}.png`,
      element: container,
    });
  document.documentElement.classList.remove("dark");
});

it("could be better can decide the entry in the same send", async () => {
  await page.viewport(400, 900);
  const decided: string[] = [];
  await using screen = await render(
    <EntryFeedback
      entry={entry}
      onBack={() => {}}
      onSent={() => {}}
      onDecide={async (choice) => {
        decided.push(choice);
      }}
    />,
    { router: false },
  );
  await screen.getByRole("radio", { name: /could be better/ }).click();
  await screen.getByRole("radio", { name: "Switch everyone" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Send feedback and decide" }))
    .toBeVisible();
});
