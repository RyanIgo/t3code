import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { SidebarProvider } from "~/components/ui/sidebar";

import { render } from "../../../test/render";
import { PhoneTabBar } from "./PhoneTabBar";

const flags = vi.hoisted(() => new Set<string>());
const last = vi.hoisted(() => ({ chat: null as { id: string; environmentId: string } | null }));
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));
vi.mock("../sidebar/FleetSidebar", () => ({
  useFleetSidebarView: () => ({ setView: () => {}, onHub: true }),
}));
vi.mock("../phoneHome/PhoneHome", () => ({ useOpenReposPanel: () => () => {} }));
vi.mock("../meList/waitingCount", () => ({ useWaitingCount: () => 3 }));
vi.mock("../opening/lastOpenedChat", () => ({ lastOpenedChat: () => last.chat }));

async function phone(on: boolean, path: string) {
  await page.viewport(390, 844);
  if (on) flags.add("d3343156e573-ok");
  const screen = await render(
    <SidebarProvider>
      <PhoneTabBar />
    </SidebarProvider>,
    { router: path },
  );
  const dispose = screen[Symbol.asyncDispose].bind(screen);
  return Object.assign(screen, {
    [Symbol.asyncDispose]: async () => {
      flags.clear();
      last.chat = null;
      await dispose();
    },
  });
}

it("#240: without the flag the bar has no Items tab and Work Items light Chat", async () => {
  await using screen = await phone(false, "/hub/items?thread=t1&env=e1");
  await expect
    .element(screen.getByRole("button", { name: "Chats" }))
    .toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("button", { name: "Items" }).elements()).toHaveLength(0);
});

it("#240: an Items tab lights on Work Items and opens the last chat's items", async () => {
  last.chat = { id: "t9", environmentId: "e9" };
  await using screen = await phone(true, "/hub/items?thread=t1&env=e1");
  const items = screen.getByRole("button", { name: "Items" });
  await expect.element(items).toHaveAttribute("aria-current", "page");
  await expect
    .element(screen.getByRole("button", { name: "Chats" }))
    .not.toHaveAttribute("aria-current");
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots)
    await page.screenshot({ path: `${shots}/phone-tabbar-items.png`, element: screen.container });
  await items.click();
  await vi.waitFor(() => {
    const location = screen.router!.state.location;
    expect(location.pathname).toBe("/hub/items");
    expect(location.search).toMatchObject({ thread: "t9", env: "e9" });
  });
});

it("#240: with no chat opened yet, Items opens the Chats list to pick one", async () => {
  await using screen = await phone(true, "/hub/overview");
  await screen.getByRole("button", { name: "Items" }).click();
  await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/hub/chats"));
});
