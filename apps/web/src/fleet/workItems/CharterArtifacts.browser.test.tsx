import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { WORK_SCREEN_FLAG } from "../itemView/workSlots.logic";
import { WorkItemsPanel } from "./WorkItemsPanel";

const flags = new Set<string>([WORK_SCREEN_FLAG]);
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));

const DOC = "https://claude.ai/artifact/FcJopJDXPso3VkC8QebAxD#ff198941-df00";
const SKETCH = "https://hub.example/a/fa6c7cd8c238";
const at = "2026-12-28T10:00:00.000Z";
const items = [
  {
    id: "c226",
    number: 226,
    type: "feature",
    title: "Rework the feedback cycle",
    status: "agent",
    details: "CHARTER (feature)\nOutcome: …",
    link: DOC,
    comments: [],
  },
  {
    id: "i230",
    number: 230,
    type: "feature",
    title: "M3 One work screen",
    status: "agent",
    details: "Charter: #226. Pilot plan M3.",
    link: DOC,
    comments: [
      {
        id: "r1",
        kind: "review",
        by: "agent",
        at,
        text: `Mark the sketch ${SKETCH}`,
        review: "mockup",
        link: SKETCH,
        doneAt: at,
      },
    ],
  },
];
const charters = {
  charters: [
    {
      number: 226,
      title: "Rework the feedback cycle",
      status: "in-progress",
      milestones: [{ label: "M3", title: "One work screen", number: 230, state: "in-progress" }],
    },
  ],
  artifacts: [],
};

function hub() {
  const opened: string[] = [];
  const onMessage = (event: MessageEvent) => {
    if (event.data?.type === "t3-fleet:open-link") opened.push(String(event.data.url));
  };
  window.addEventListener("message", onMessage);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (url.includes("/fleet/chat-artifacts")) return json(charters);
    if (url.includes("/fleet/workitems/")) return json({ items });
    return new Response("no", { status: 404 });
  });
  return {
    opened,
    [Symbol.dispose]: () => {
      window.removeEventListener("message", onMessage);
      localStorage.clear();
      vi.unstubAllGlobals();
    },
  };
}

const shoot = async (name: string) => {
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

const panel = (thread: string) => (
  <WorkItemsPanel
    threadRef={{ environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make(thread) }}
    title="Dev platform"
    working={false}
    item={230}
  />
);

it("lists the charter's doc and the item's sketch in the side bar, each opened either way", async () => {
  using sent = hub();
  // Half of a laptop window.
  await page.viewport(720, 900);
  await using screen = await render(panel("side-artifacts"));
  const slot = screen.getByRole("region", { name: "Charter & artifacts" });
  await expect.element(slot.getByText("Charter #226 Rework the feedback cycle")).toBeVisible();
  // Every row has its two labelled buttons in view, in the same order.
  const buttons = (name: string) =>
    [...slot.element().querySelectorAll("li")]
      .find((row) => row.textContent?.startsWith(name))
      ?.querySelectorAll("button");
  // The item's sketch is listed once, under the item; its doc is the charter's, already above.
  await expect.element(slot.getByText("#230 M3 One work screen")).toBeVisible();
  expect(slot.element().querySelectorAll("li")).toHaveLength(2);
  expect([...(buttons("Sketch round 1") ?? [])].map((b) => b.textContent)).toEqual([
    "Open here",
    "Open in browser",
  ]);
  expect([...(buttons("Charter and plan doc") ?? [])].map((b) => b.textContent)).toEqual([
    "Open here",
    "Open in browser",
  ]);
  for (const button of slot.element().querySelectorAll("button[aria-label$='Open here']"))
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
  await shoot("side-slot-720");

  // A sketch opened here, then sent to the browser panel from the page's header.
  await slot.getByRole("button", { name: "Sketch round 1: Open here" }).click();
  const framed = screen.getByRole("region", { name: "Sketch round 1" });
  await expect.element(framed.getByTitle("Sketch round 1")).toBeVisible();
  expect(framed.element().querySelector("iframe")?.getAttribute("src")).toBe(SKETCH);
  await expect.element(framed.getByRole("button", { name: "Close" })).toBeVisible();
  await shoot("side-sketch-in-panel-720");
  await framed.getByRole("button", { name: "Open in browser" }).click();
  await vi.waitFor(() => expect(sent.opened).toEqual([SKETCH]));
  await expect
    .element(screen.getByRole("region", { name: "Sketch round 1" }))
    .not.toBeInTheDocument();

  // The Claude doc in the browser panel, then here; Close brings the item back.
  await slot.getByRole("button", { name: "Charter and plan doc: Open in browser" }).click();
  await vi.waitFor(() => expect(sent.opened).toEqual([SKETCH, DOC]));
  await slot.getByRole("button", { name: "Charter and plan doc: Open here" }).click();
  await expect.element(screen.getByText(/signs in on its own site/)).toBeVisible();
  await screen.getByRole("button", { name: "Close", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: /^Artifacts Charter/ })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(720);
});

it("keeps the item screen's Artifacts slot to the same two ways, in dark", async () => {
  using sent = hub();
  document.documentElement.classList.add("dark");
  try {
    await page.viewport(720, 900);
    await using screen = await render(panel("item-artifacts"));
    await screen.getByRole("button", { name: /^Artifacts Charter/ }).click();
    const pages = screen.getByRole("region", { name: "Artifacts" });
    await shoot("side-dark-720");
    await pages.getByRole("button", { name: "Sketch round 1: Open in browser" }).click();
    await vi.waitFor(() => expect(sent.opened).toEqual([SKETCH]));
    await pages.getByRole("button", { name: "Sketch round 1: Open here" }).click();
    await expect.element(screen.getByRole("region", { name: "Sketch round 1" })).toBeVisible();
    await shoot("side-dark-open-here-720");
  } finally {
    document.documentElement.classList.remove("dark");
  }
});
