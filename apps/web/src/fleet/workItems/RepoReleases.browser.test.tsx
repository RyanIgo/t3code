import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { SidebarProvider } from "~/components/ui/sidebar";

import { render } from "../../../test/render";
import { WorkItemsPanel } from "./WorkItemsPanel";

const flags = vi.hoisted(() => new Set<string>(["525dabdd1d64-ok"]));
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));

const APP = "Dev platform";
const chat = (threadId: string, title: string) => ({
  threadId,
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  title,
  environmentId: "env-1",
});
const agent = (role: string, name: string, threadId: string, title: string) => ({
  role,
  name,
  threadId,
  state: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  chats: [chat(threadId, title)],
});
const PAGE = {
  app: APP,
  vision: null,
  goals: null,
  nextStep: null,
  repo: null,
  machine: null,
  objectives: { now: [], next: [], later: [] },
  backlog: { now: [], next: [], later: [], parked: [], done: [] },
  roster: [
    agent("frontend", "Front-end", "dev", "Dev platform: front-end with Rigo"),
    agent("maintenance", "Maintenance", "maint", "Dev platform: maintenance review"),
  ],
  tickets: [],
};
const DEV = {
  app: APP,
  items: [{ id: "i240", number: 240, title: "Phone filters wrap", status: "done", comments: [] }],
  batches: [{ id: "b106", number: 106, status: "used", items: [240], deploy: "d106" }],
  deploys: [
    {
      id: "d106",
      number: 106,
      status: "running",
      requestedAt: "2026-12-29T22:00:00.000Z",
      startedAt: "2026-12-29T22:01:00.000Z",
      requestBatch: "b106",
      steps: [{ at: "2026-12-29T22:05:00.000Z", text: "Hub deployed and answering" }],
    },
  ],
  nextRelease: {
    number: 107,
    items: [241, 242],
    later: [],
    out: [],
    earlier: [],
    blocked: [],
    older: [],
  },
};

function hub(): Disposable {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (url.includes(`/fleet/projects/${encodeURIComponent(APP)}`)) return json(PAGE);
    if (url.includes("/fleet/workitems/dev")) return json(DEV);
    if (url.includes("/fleet/workitems/maint")) return json({ app: APP, items: [] });
    return new Response("no", { status: 404 });
  });
  return { [Symbol.dispose]: () => void vi.unstubAllGlobals() };
}

const panel = (threadId: string) => (
  <SidebarProvider>
    <WorkItemsPanel
      threadRef={{ environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make(threadId) }}
      title="Chat"
      working={false}
    />
  </SidebarProvider>
);

it("a chat with no release of its own shows the repo's deploy going and opens its Deploys (#243)", async () => {
  using _hub = hub();
  await page.viewport(960, 800);
  await using screen = await render(panel("maint"));
  const row = screen.getByRole("link", { name: /Deploys/ });
  await expect
    .poll(() => row.element().textContent)
    .toMatch(/Release 106 deploying · Hub deployed and answeringNext: Release 107 · 2 ready/);
  await expect
    .poll(() => row.element().textContent)
    .toMatch(/in Dev platform: front-end with Rigo$/);
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/deploys-row-other-chat.png` });
  await row.click();
  await expect
    .poll(() => screen.router?.state.location.href)
    .toMatch(/env-1\/dev\?items=?&panel=deploys/);
});

it("the release chat's own row says the deploy going and what goes next (#243)", async () => {
  using _hub = hub();
  await page.viewport(960, 800);
  await using screen = await render(panel("dev"));
  const row = screen.getByRole("button", { name: /^Deploys Release 106/ });
  await expect
    .poll(() => row.element().textContent)
    .toMatch(
      /^DeploysRelease 106 deploying · Hub deployed and answeringNext: Release 107 · 2 ready$/,
    );
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/deploys-row-dev-chat.png` });
});
