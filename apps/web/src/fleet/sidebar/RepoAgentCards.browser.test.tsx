import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { SidebarProvider } from "~/components/ui/sidebar";

import { render } from "../../../test/render";
import { refreshHubHome, useHubHome } from "../phoneRepos/phoneReposData";
import { RepoAgentPanel } from "./RepoAgentCards";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const counts = { needsYou: 0, test: 0, agent: 3, added: 0, done: 0, toDeploy: 0 };

/** A hub whose Developer agent is idle with three items, one of them built by a working helper. */
async function hub() {
  const seen = "2026-12-30T12:00:00.000Z";
  vi.setSystemTime(Date.parse(seen) + 60_000);
  const chat = {
    threadId: "dev",
    state: "idle",
    waitingFor: null,
    on: null,
    next: null,
    ask: null,
    environmentId: "env",
    seenAt: seen,
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (url.includes("/fleet/items-home"))
      return json({
        repos: [
          {
            app: "Precon",
            chats: [
              {
                threadId: "dev",
                environmentId: "env",
                chat: "Developer",
                app: "Precon",
                counts,
                needsYou: [],
                deploy: null,
                lastAt: seen,
                crew: [{ thread: "h1", kind: "helper", item: 240, on: "Docs", state: "working" }],
                inWork: [
                  { number: 236, title: "M7 Hand over" },
                  { number: 240, title: "Docs" },
                  { number: 241, title: "Grid" },
                ],
              },
            ],
          },
        ],
        totals: { needsYou: 0, test: 0, agent: 3, toDeploy: 0 },
      });
    if (url.includes("/fleet/home"))
      return json({
        repos: [
          {
            app: "Precon",
            now: null,
            open: 0,
            inNow: 0,
            roster: [{ role: "developer", name: "Developer", title: null, ...chat, chats: [chat] }],
            tickets: [],
          },
        ],
        waiting: [],
        ordered: false,
      });
    return new Response("no", { status: 404 });
  });
  await refreshHubHome();
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
      localStorage.clear();
    },
  };
}

function Panel() {
  const { repos } = useHubHome();
  return (
    <SidebarProvider>
      <RepoAgentPanel repos={repos} onOpenRepo={() => {}} allRepos={null} />
    </SidebarProvider>
  );
}

it("says building only for the item a helper is on, and with the agent for the rest", async () => {
  using _stub = await hub();
  await page.viewport(400, 600);
  const container = document.createElement("div");
  container.style.width = "300px";
  await using screen = await render(<Panel />, { container, router: "/" });
  await expect.element(screen.getByText("1 building · 2 with the agent")).toBeVisible();
  await expect.element(screen.getByText("Building: #240 Docs")).toBeVisible();
  await expect
    .element(screen.getByText("With the agent: #236 M7 Hand over · #241 Grid"))
    .toBeVisible();
  await expect.element(screen.getByText("3 building")).not.toBeInTheDocument();
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/agent-card.png`, element: container });
});
