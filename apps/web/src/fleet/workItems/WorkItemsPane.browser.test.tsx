import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { WorkItemsPanel } from "./WorkItemsPanel";

// The screen beside a Work Item is always the card on screen's own: passing card 1 never leaves
// card 1's screen beside card 2.
const FIRST = "https://box.tail1.ts.net:5293/sheets/A-101";
const SECOND = "https://box.tail1.ts.net:5293/sheets/B-200";
const card = (id: string, text: string, preview: string) => ({
  id,
  kind: "test",
  by: "agent",
  at: "2026-12-16T10:00:00.000Z",
  text,
  images: [],
  build: "a1b2c3d",
  preview,
});
const question = {
  id: "q1",
  kind: "question",
  by: "agent",
  at: "2026-12-16T10:05:00.000Z",
  text: "Keep the old button?",
  images: [],
  options: ["Yes", "No"],
  answer: null,
};

let chat = 0;
/** A stand-in hub whose chat has one item with these cards; a result he gives is kept. */
function hubWith(comments: Array<Record<string, unknown>>): Disposable {
  chat += 1;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (!url.includes("/fleet/workitems/")) return new Response("no", { status: 404 });
    const item = {
      id: "i1",
      number: 1,
      type: "feature",
      title: "Sheets",
      status: "test",
      comments,
      summary: {},
    };
    if (init?.method !== "POST") return json({ items: [item] });
    const body = JSON.parse(String(init.body));
    if (body.op === "result")
      comments = [
        ...comments,
        {
          id: `r${comments.length}`,
          kind: "result",
          by: "Rigo",
          at: "2026-12-16T11:00:00.000Z",
          text: "",
          testId: body.test,
          outcome: body.outcome,
        },
      ];
    return json({ item: { ...item, comments } });
  });
  return { [Symbol.dispose]: () => void vi.unstubAllGlobals() };
}

const panel = (linksBeside: boolean) => (
  <WorkItemsPanel
    threadRef={{
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make(`thread-${chat}`),
    }}
    title="Sheets"
    working={false}
    item={1}
    linksBeside={linksBeside}
  />
);

it("moves the screen beside the item to the next card's when one passes", async () => {
  using _hub = hubWith([card("c1", "Rotate A-101", FIRST), card("c2", "Rotate B-200", SECOND)]);
  await page.viewport(1440, 900);
  await using screen = await render(panel(true));
  await screen.getByText("Open the screen").click();
  const beside = screen.getByRole("region", { name: "App" });
  await expect.element(beside).toHaveTextContent(FIRST);
  await screen.getByRole("button", { name: "Pass" }).click();
  await screen.getByRole("button", { name: "Send", exact: true }).click();
  await expect.element(screen.getByText("Rotate B-200").first()).toBeVisible();
  await expect.element(beside).toHaveTextContent(SECOND);
  await expect.element(beside).not.toHaveTextContent(FIRST);
});

it("closes it when what comes next has no screen", async () => {
  using _hub = hubWith([card("c1", "Rotate A-101", FIRST), question]);
  await page.viewport(1440, 900);
  await using screen = await render(panel(true));
  await screen
    .getByRole("region", { name: "Also waiting" })
    .getByRole("button", { name: /^Rotate A-101/ })
    .click();
  await screen.getByText("Open the screen").click();
  const beside = screen.getByRole("region", { name: "App" });
  await expect.element(beside).toHaveTextContent(FIRST);
  await screen.getByRole("button", { name: "Pass" }).click();
  await screen.getByRole("button", { name: "Send", exact: true }).click();
  await expect.element(screen.getByText("Keep the old button?").first()).toBeVisible();
  await expect.element(beside).not.toBeInTheDocument();
});

it("tells the chat's browser which card is on screen, so its tab follows too", async () => {
  using _hub = hubWith([card("c1", "Rotate A-101", FIRST), card("c2", "Rotate B-200", SECOND)]);
  await page.viewport(1440, 900);
  const told: Array<{ url: string | null; open: boolean }> = [];
  const listen = ({ data }: MessageEvent) => {
    if (data?.type === "t3-fleet:card-screen") told.push({ url: data.url, open: data.open });
  };
  window.addEventListener("message", listen);
  try {
    await using screen = await render(panel(false));
    await screen.getByText("Open the screen").click();
    await expect.poll(() => told.at(-1)).toEqual({ url: FIRST, open: true });
    await screen.getByRole("button", { name: "Pass" }).click();
    await screen.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(() => told.at(-1)).toEqual({ url: SECOND, open: false });
  } finally {
    window.removeEventListener("message", listen);
  }
});
