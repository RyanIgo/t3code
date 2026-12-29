import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { parseWorkItems } from "../workItems/workItems";
import { ItemScreen } from "./ItemScreen";

// the item with only what it needs, its release flag on.
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: () => true,
}));

const at = (minute: number) => new Date(Date.UTC(2026, 11, 29, 8, minute)).toISOString();
const question = {
  id: "q1",
  kind: "question",
  by: "agent",
  at: at(5),
  text: "Choose what happens to the 2 files.",
  options: ["Flag them", "Hold"],
};
const note = { id: "n1", kind: "note", by: "agent", at: at(1), text: "Started on the list." };

function quietHub() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami"))
      return new Response(JSON.stringify({ login: "x", owner: true }), {
        headers: { "content-type": "application/json" },
      });
    return new Response(JSON.stringify({ items: [] }), {
      headers: { "content-type": "application/json" },
    });
  });
  return {
    [Symbol.dispose]: () => {
      localStorage.clear();
      vi.unstubAllGlobals();
    },
  };
}

let chat = 0;
function show(comments: ReadonlyArray<Record<string, unknown>>) {
  const open = comments.some((card) => card.kind === "question");
  const item = parseWorkItems({
    items: [
      {
        id: "i1",
        number: 7,
        type: "feature",
        title: "M12a Work Items list and item",
        details: "Charter: #226. Show only what the item needs.",
        status: open ? "test" : "agent",
        comments,
        summary: { needsYou: open, move: open ? "you" : "agent" },
      },
    ],
  })[0]!;
  chat += 1;
  return render(
    <div style={{ height: "100dvh", display: "flex" }}>
      <ItemScreen
        item={item}
        threadId={`item-only-${chat}`}
        environmentId={null}
        app={null}
        phone={false}
        status={null}
        menu={null}
        box={<textarea aria-label="Message the agent" />}
        history={{ failed: false, retry: () => {} }}
        onResult={() => {}}
      />
    </div>,
  );
}

it("nothing waiting: only Progress, open on the thread, with no empty or plan sections", async () => {
  using _hub = quietHub();
  await page.viewport(960, 900);
  await using screen = await show([note]);
  const thread = screen.getByRole("region", { name: "Thread" });
  await expect.element(thread.getByText("Started on the list.")).toBeVisible();
  for (const gone of [
    "Waiting on you",
    "The item",
    "The story",
    "Testing",
    "Milestone & charter",
    "Agent & helpers",
    "Artifacts",
  ])
    expect(document.querySelector(`section[aria-label="${gone}"]`), gone).toBeNull();
  expect(screen.getByRole("region", { name: "Progress" }).element()).toBeTruthy();
});

it("a question shows Waiting on you above Progress", async () => {
  using _hub = quietHub();
  await page.viewport(960, 900);
  await using screen = await show([note, question]);
  const waiting = screen.getByRole("region", { name: "Waiting on you · 1" });
  await expect.element(waiting).toBeVisible();
  await expect.element(waiting.getByText("Choose what happens to the 2 files.")).toBeVisible();
  const sections = [...document.querySelectorAll("[data-item-screen] section[aria-label]")].map(
    (section) => section.getAttribute("aria-label"),
  );
  expect(sections.indexOf("Waiting on you · 1")).toBeLessThan(sections.indexOf("Progress"));
});
