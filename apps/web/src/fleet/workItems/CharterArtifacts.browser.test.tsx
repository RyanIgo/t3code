import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { WorkItemsPanel } from "./WorkItemsPanel";

vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: () => false,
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

const rightClick = (target: Element, keyboard = false) => {
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: keyboard ? 0 : box.left + 20,
      clientY: keyboard ? 0 : box.top + box.height / 2,
    }),
  );
};

it("gives the item screen's Artifacts slot the same named button and menu, in dark", async () => {
  using sent = hub();
  document.documentElement.classList.add("dark");
  try {
    await page.viewport(720, 900);
    await using screen = await render(panel("item-artifacts"));
    await screen.getByRole("button", { name: /^Artifacts Charter/ }).click();
    const pages = screen.getByRole("region", { name: "Artifacts" });
    await shoot("side-dark-720");
    rightClick(pages.getByRole("button", { name: /^Sketch round 1/ }).element());
    await expect.element(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await shoot("side-dark-menu-720");
    await page.getByRole("menuitem", { name: "Open in the browser panel" }).click();
    await vi.waitFor(() => expect(sent.opened).toEqual([SKETCH]));
    await pages.getByRole("button", { name: /^Sketch round 1/ }).click();
    await expect.element(screen.getByRole("region", { name: "Sketch round 1" })).toBeVisible();
  } finally {
    document.documentElement.classList.remove("dark");
  }
});
