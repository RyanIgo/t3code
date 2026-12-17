import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";

import { render, type Screen } from "../../../test/render";
import { refreshHubHome, saveRepoOrder, useHubHome } from "../phoneRepos/phoneReposData";
import { hubRepos } from "../quickTicket/hubRepos";
import { RepoAgentPanel } from "./RepoAgentCards";
import { RepoOrderList } from "./RepoOrderList";

const LONG = "Dev platform (T3 + agents)";

/** A stand-in hub that keeps the order it is sent, or refuses it. */
async function hub(options: { readonly refuse?: boolean } = {}) {
  const apps = ["BizDev", LONG, "Precon"];
  let order: string[] = [];
  const posted: string[][] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (url.includes("/fleet/repo-order")) {
      const body = JSON.parse(String(init?.body)) as { apps: string[] };
      posted.push(body.apps);
      if (options.refuse) return json({ error: "Only Rigo orders the repos." }, 403);
      order = body.apps;
      return json({ apps: order });
    }
    if (url.includes("/fleet/projects"))
      return json({ projects: (order.length > 0 ? order : apps).map((app) => ({ app })) });
    if (url.includes("/fleet/home"))
      return json({
        repos: (order.length > 0 ? order : apps).map((app) => ({
          app,
          now: null,
          open: 0,
          inNow: 0,
          roster: [],
          tickets: [],
        })),
        waiting: [],
        ordered: order.length > 0,
      });
    return new Response("no", { status: 404 });
  });
  await refreshHubHome();
  return {
    posted,
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      localStorage.clear();
    },
  };
}

function Panel(props: { readonly onOpen?: (app: string) => void }) {
  const { repos } = useHubHome();
  return (
    <RepoAgentPanel
      repos={repos}
      onOpenRepo={() => {}}
      allRepos={
        <RepoOrderList
          apps={repos.map((repo) => repo.app)}
          label="Every repo"
          renderRow={(app, handle) => (
            <div className="flex items-center">
              {handle}
              <button type="button" onClick={() => props.onOpen?.(app)}>
                {app}
              </button>
            </div>
          )}
        />
      }
    />
  );
}

const picker = (screen: Screen) => screen.getByRole("combobox", { name: "Repo" });
const rows = (screen: Screen) =>
  [...screen.container.querySelectorAll("ul[aria-label='Every repo'] > li")].map((row) =>
    row.textContent.trim(),
  );

/** Picks the repo's row up, moves it one down, and puts it down, all from the keyboard. */
async function moveDown(screen: Screen, app: string) {
  const handle = screen.getByRole("button", { name: `Drag ${app} to sort` });
  (handle.element() as HTMLElement).focus();
  await userEvent.keyboard(" ");
  await expect.element(handle).toHaveAttribute("aria-pressed", "true");
  const said = page.getByRole("status");
  const inPlace = `Draggable item ${app} was moved over droppable area ${app}.`;
  await expect.element(said).toHaveTextContent(inPlace);
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(said).not.toHaveTextContent(inPlace);
  await userEvent.keyboard(" ");
}

it("steps through the repos with the arrows, round both ends and never to All repos", async () => {
  using _stub = await hub();
  const container = document.createElement("div");
  // The side panel at its narrowest, less its padding.
  container.style.width = "240px";
  await using screen = await render(<Panel />, { container, router: "/" });
  const next = (app: string) => screen.getByRole("button", { name: `Next repo: ${app}` });
  const previous = (app: string) => screen.getByRole("button", { name: `Previous repo: ${app}` });
  await expect.element(picker(screen)).toHaveValue("BizDev");
  await previous("Precon").click();
  await expect.element(picker(screen)).toHaveValue("Precon");
  await next("BizDev").click();
  await expect.element(picker(screen)).toHaveValue("BizDev");
  await next(LONG).click();
  await expect.element(picker(screen)).toHaveValue(LONG);

  // Choosing a repo is enough: nothing to press after the drop-down.
  await expect
    .element(screen.getByRole("button", { name: `Open ${LONG}'s repo page` }))
    .not.toBeInTheDocument();
  const arrow = next("Precon").element().getBoundingClientRect();
  expect(arrow.left).toBeGreaterThan(picker(screen).element().getBoundingClientRect().right);
  expect(arrow.right).toBeLessThanOrEqual(container.getBoundingClientRect().right + 0.5);
  expect(picker(screen).element().getBoundingClientRect().width).toBeGreaterThan(100);
});

it("reorders from the keyboard, saves it for every list, and goes back to A to Z", async () => {
  using stub = await hub();
  const opened: string[] = [];
  await using screen = await render(<Panel onOpen={(app) => opened.push(app)} />, { router: "/" });
  await picker(screen).selectOptions("All repos");
  await moveDown(screen, "BizDev");
  await expect.poll(() => stub.posted).toEqual([[LONG, "BizDev", "Precon"]]);
  await expect.poll(() => rows(screen)).toEqual([LONG, "BizDev", "Precon"]);
  const choices = [...picker(screen).element().querySelectorAll("option")].map((o) => o.text);
  expect(choices).toEqual([LONG, "BizDev", "Precon", "All repos"]);

  await screen.getByRole("button", { name: "Precon", exact: true }).click();
  expect(opened).toEqual(["Precon"]);

  await screen.getByRole("button", { name: "Back to A to Z" }).click();
  await expect.poll(() => rows(screen)).toEqual(["BizDev", LONG, "Precon"]);
});

it("puts the row back when the hub refuses the order", async () => {
  using stub = await hub({ refuse: true });
  await using screen = await render(<Panel />, { router: "/" });
  await picker(screen).selectOptions("All repos");
  await moveDown(screen, "BizDev");
  await expect.poll(() => stub.posted.length).toBe(1);
  await expect.poll(() => rows(screen)).toEqual(["BizDev", LONG, "Precon"]);
});

it("New ticket's repos follow a new order at once", async () => {
  using _hub = await hub();
  await hubRepos.refresh();
  const NewTicketRepos = () => hubRepos.useValue().map((repo) => <p key={repo.app}>{repo.app}</p>);
  await using screen = await render(<NewTicketRepos />, { router: false });
  await expect.poll(() => screen.container.textContent).toBe(`BizDev${LONG}Precon`);
  await saveRepoOrder(["Precon", "BizDev", LONG]);
  await expect.poll(() => screen.container.textContent).toBe(`PreconBizDev${LONG}`);
});

it("starts the order from the repo on screen, and goes back to it", async () => {
  using _hub = await hub();
  await using screen = await render(<Panel />, { router: "/" });
  await screen.getByRole("button", { name: `Next repo: ${LONG}` }).click();
  await expect.element(screen.getByText("2 of 3")).toBeVisible();
  await screen.getByRole("button", { name: "Change order" }).click();
  await expect.element(screen.getByRole("button", { name: `Drag ${LONG} to sort` })).toBeVisible();
  await screen.getByRole("button", { name: "Done" }).click();
  await expect.element(picker(screen)).toHaveValue(LONG);
});
