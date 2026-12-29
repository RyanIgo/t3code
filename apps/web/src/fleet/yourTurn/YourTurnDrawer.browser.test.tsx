import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { SidebarProvider } from "~/components/ui/sidebar";

import { render } from "../../../test/render";
import { type Need, refreshNeeds, type ReviewRow } from "../needs/needsData";
import { setMeFilter } from "../meList/meFilter";
import { NO_FILTER } from "../meList/meList.logic";
import {
  ChatTurnCount,
  closeTurnDrawer,
  YourTurnCount,
  YourTurnDrawerHost,
} from "./YourTurnDrawer";
import { ONE_COUNT_FLAG } from "./oneCountFlag";

// Release flags the count reads: off unless a test turns one on.
const flags = vi.hoisted(() => new Set<string>());
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));

const need = (id: string, fields: Partial<Need> = {}): Need => ({
  id,
  threadId: "t1",
  environmentId: "e1",
  chat: "Precon: export drops alternates",
  app: "Precon",
  item: null,
  kind: "question",
  urgent: true,
  text: "Keep alternates as their own rows, or fold them into the base bid?",
  options: ["Own rows (rec)", "Fold in"],
  question: "q1",
  at: "2026-12-27T09:00:00.000Z",
  ...fields,
});
const RELEASE = need("release", {
  threadId: "t2",
  chat: "Dev platform",
  app: "Dev platform",
  kind: "approval",
  type: "pre-release",
  batch: "b97",
  question: undefined,
  options: ["Approve", "Decline"],
  text: "Approve release 97 (#221, #223)?",
  at: "2026-12-27T08:00:00.000Z",
});
const LATER = need("later", {
  threadId: "t3",
  chat: "Data warehouse",
  app: "Data warehouse",
  options: [],
  question: "q2",
  item: { id: "i9", number: 9, title: "Nightly exports" },
  text: "Keep nightly exports 14 or 30 days?",
  when: "checkin",
});
const SKETCH: ReviewRow = {
  id: "s1",
  threadId: "t2",
  environmentId: "e1",
  chat: "Dev platform",
  app: "Dev platform",
  item: { id: "i222", number: 222, title: "Answering you faster" },
  kind: "mockup",
  card: "s1",
  text: "Mark the sketch, round 2 (4 screens) https://hub.example/a/2255311db5c2",
  where: null,
  build: null,
  link: "https://hub.example/a/2255311db5c2",
  pass: null,
  at: "2026-12-27T07:00:00.000Z",
  when: "checkin",
};

const CHECK_IN = {
  zone: "America/New_York",
  times: ["9:00", "12:30", "4:00"],
  next: { at: "2026-12-27T17:30:00.000Z", time: "12:30" },
  now: 2,
  checkin: 2,
  carriedOver: 0,
  minutes: 5,
  summary: "1 sketch, 1 question",
  weekend: false,
  lastAlert: null,
};

async function hub(
  needs: ReadonlyArray<Need>,
  review: ReadonlyArray<ReviewRow> = [],
  checkIn: unknown = undefined,
) {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (url.includes("/fleet/needs")) return json({ needs, snoozed: 0, review, checkIn });
    return new Response("no", { status: 404 });
  });
  await refreshNeeds();
  return {
    [Symbol.dispose]: () => {
      closeTurnDrawer();
      flags.clear();
      setMeFilter(NO_FILTER);
      vi.unstubAllGlobals();
    },
  };
}

const shell = (
  <SidebarProvider>
    <div className="flex items-center gap-2 p-2">
      <YourTurnCount />
    </div>
    <YourTurnDrawerHost />
  </SidebarProvider>
);

const shot = async (name: string) => {
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (!shots) return;
  // After the slide-in, so the picture shows the drawer as it rests.
  await expect
    .poll(() => document.querySelector("[data-slot=sheet-popup]")?.getAnimations().length ?? 0)
    .toBe(0);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

it("counts Now and the next check-in, and opens the drawer on them", async () => {
  await page.viewport(720, 900);
  using _hub = await hub(
    [need("stopped", { type: "blocking" }), RELEASE, LATER],
    [SKETCH],
    CHECK_IN,
  );
  await using screen = await render(shell);
  const count = screen.getByRole("button", { name: "Your turn: 2 now · 2 at 12:30" });
  await expect.element(count).toBeVisible();
  await count.click();
  const now = screen.getByRole("region", { name: "Now" });
  await expect.element(now.getByText("Approve release 97 (#221, #223)?")).toBeVisible();
  const later = screen.getByRole("region", { name: "At the 12:30 check-in" });
  await expect.element(later.getByText("Mark the sketch, round 2 (4 screens)")).toBeVisible();
  await expect.element(later.getByText(/they come back together at 12:30/)).toBeVisible();
  await shot("drawer-720");
  // A row opens in place with the buttons that answer it.
  await now.getByRole("button", { name: /Keep alternates/ }).click();
  await expect
    .element(now.getByRole("button", { expanded: true }))
    .toHaveTextContent("Precon: export drops alternates");
  await expect.element(now.getByRole("button", { name: /Own rows/ })).toBeVisible();
  await shot("drawer-720-open");
});

it("puts everything under Now while the hub sends no check-in", async () => {
  await page.viewport(390, 844);
  using _hub = await hub([need("stopped"), LATER]);
  await using screen = await render(shell);
  await screen.getByRole("button", { name: "Your turn: 2 now" }).click();
  await expect
    .element(screen.getByRole("region", { name: "Now" }).getByText(/Keep alternates/))
    .toBeVisible();
  expect(screen.getByRole("region", { name: /check-in/ }).elements()).toHaveLength(0);
  await shot("drawer-phone");
});

it("reads All clear when nothing waits", async () => {
  using _hub = await hub([]);
  await using screen = await render(shell);
  await expect.element(screen.getByRole("button", { name: "Your turn: all clear" })).toBeVisible();
});

it("shows a milestone that finished ahead of its check-in, without counting it as an ask", async () => {
  await page.viewport(720, 900);
  using _hub = await hub([LATER], [], {
    ...CHECK_IN,
    now: 0,
    checkin: 1,
    times: ["09:00", "12:30", "16:00", "18:00"],
    next: { at: "2026-12-27T21:00:00.000Z", time: "4:00" },
    early: [
      {
        id: "t2:m4",
        threadId: "t2",
        environmentId: "e1",
        item: { number: 231, title: "M4 Milestone check-ins" },
        milestone: "M4",
        charter: { number: 226, title: "Rework the feedback cycle" },
        at: "2026-12-27T18:40:00.000Z",
        checkIn: { at: "2026-12-27T21:00:00.000Z", time: "4:00" },
        fresh: true,
      },
    ],
  });
  await using screen = await render(shell);
  const count = screen.getByRole("button", { name: "Your turn: 1 at 4:00" });
  await count.click();
  const early = screen.getByRole("region", { name: "Finished early" });
  await expect
    .element(early.getByText("M4 finished at 1:40, ahead of the 4:00 check-in"))
    .toBeVisible();
  await expect.element(early.getByText("Charter #226 · Rework the feedback cycle")).toBeVisible();
  await expect.element(early.getByText("#231 M4 Milestone check-ins")).toBeVisible();
  await shot("drawer-early-720");
  await page.viewport(390, 844);
  await shot("drawer-early-phone");
});

it("#241: says one number, the same as the Your turn tab, with what has stopped beside it", async () => {
  using _hub = await hub(
    [need("stopped", { type: "blocking" }), RELEASE, LATER],
    [SKETCH],
    CHECK_IN,
  );
  flags.add(ONE_COUNT_FLAG);
  await using screen = await render(shell);
  const count = screen.getByRole("button", {
    name: "Your turn: 2 now, 2 at the 12:30 check-in. Opens the list.",
  });
  await expect.element(count).toHaveTextContent("Your turn 4· 2 now");
});

it("#241: a chat's count opens Your turn on that chat, and All chats shows the rest", async () => {
  await page.viewport(390, 844);
  using _hub = await hub([need("stopped"), RELEASE, LATER], [SKETCH], CHECK_IN);
  flags.add(ONE_COUNT_FLAG);
  await using screen = await render(
    <SidebarProvider>
      <ChatTurnCount threadId="t2" />
      <YourTurnDrawerHost />
    </SidebarProvider>,
  );
  const count = screen.getByRole("button", { name: /2 waiting on you from this chat/ });
  await expect.element(count).toHaveTextContent("From this chat2");
  await count.click();
  await expect.element(screen.getByText("Approve release 97 (#221, #223)?")).toBeVisible();
  await expect.element(screen.getByText("Mark the sketch, round 2 (4 screens)")).toBeVisible();
  expect(screen.getByText(/Keep alternates/).elements()).toHaveLength(0);
  await shot("drawer-one-chat-phone");
  await screen.getByRole("button", { name: "All chats" }).click();
  await expect.element(screen.getByText(/Keep alternates/)).toBeVisible();
});

it("#241: a chat with nothing waiting shows no count", async () => {
  using _hub = await hub([need("stopped")]);
  flags.add(ONE_COUNT_FLAG);
  await using screen = await render(
    <SidebarProvider>
      <ChatTurnCount threadId="t9" />
    </SidebarProvider>,
  );
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});
