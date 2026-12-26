import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { SidebarProvider } from "~/components/ui/sidebar";

import { render } from "../../../test/render";
import { type Need, refreshNeeds } from "../needs/needsData";
import type { UrgentRow } from "../phoneNow/phoneNowData";
import { AgentAsksView } from "../workItems/AgentAsksView";
import { setMeFilter } from "./meFilter";
import { MeList } from "./MeList";
import { NO_FILTER } from "./meList.logic";

// Release flags this list reads: off unless a test turns one on.
const flags = vi.hoisted(() => new Set<string>());
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));
const LESSONS = "a8d60581af85";

const need = (id: string, fields: Partial<Need> = {}): Need => ({
  id,
  threadId: "t1",
  environmentId: "e1",
  chat: "Materials: bulk edit",
  app: "Materials",
  item: { id: "i4", number: 4, title: "Bulk edit for requisitions" },
  kind: "question",
  urgent: true,
  text: "Keep the old export button?",
  options: [],
  at: "2026-12-17T10:00:00.000Z",
  ...fields,
});
const CHOICES = need("choose", {
  question: "q1",
  options: ["Keep it (rec)", "Remove it"],
  choices: [
    { label: "Keep it (rec)", does: "Both buttons stay for a month" },
    { label: "Remove it", does: "Only the new one shows from Monday" },
  ],
  why: "Two people still use it.",
  changes: "What the yard sees on Monday",
});
const STEPS = need("dns", {
  kind: "stuck",
  item: null,
  chatAsk: "c1",
  text: "Point the new address at the app",
  steps: [
    { text: "Open the DNS page", url: "https://dash.cloudflare.com/dns" },
    { text: "Add a CNAME named materials" },
  ],
});
const WAITING = need("wait", {
  threadId: "t5",
  chat: "Precon: close out",
  app: "Precon",
  item: null,
  kind: "stuck",
  chatWaiting: "r1",
  text: "Waiting in the chat for your answer",
});
const TESTS = [
  {
    id: "t1:i4",
    threadId: "t1",
    environmentId: "e1",
    chat: "Materials: bulk edit",
    app: "Materials",
    item: { id: "i4", number: 4, title: "Bulk edit for requisitions" },
    toTest: 2,
  },
];
const waitingRow: UrgentRow = {
  kind: "chat",
  key: "e1:t5",
  threadId: "t5",
  environmentId: "e1",
  title: "Precon: close out",
  reason: "question",
  app: "Precon",
  at: "2026-12-17T10:00:00.000Z",
};

/** A stand-in hub with these entries; it keeps what is posted. */
async function hub(
  needs: ReadonlyArray<Need>,
  toTest: ReadonlyArray<unknown> = [],
  more: Record<string, unknown> = {},
) {
  await page.viewport(1280, 900);
  const posted: Array<{ readonly url: string; readonly body: unknown }> = [];
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (init?.method === "POST") {
      posted.push({ url, body: JSON.parse(String(init.body)) });
      return json({ items: [] });
    }
    if (url.includes("/fleet/needs")) return json({ needs, snoozed: 0, toTest, ...more });
    return new Response("no", { status: 404 });
  });
  await refreshNeeds();
  return {
    posted,
    [Symbol.dispose]: () => {
      flags.clear();
      vi.unstubAllGlobals();
      localStorage.clear();
      setMeFilter(NO_FILTER);
    },
  };
}

const list = (computer = true, rows: ReadonlyArray<UrgentRow> = []) => (
  <SidebarProvider>
    <div className="w-full min-w-0">
      <MeList computer={computer} rows={rows} snoozedRows={[]} onOpenLarge={() => {}} />
    </div>
  </SidebarProvider>
);

it("answers in the list, with what each choice does and the recommended one starred", async () => {
  using stub = await hub([CHOICES]);
  await using screen = await render(list());
  const choices = screen.getByRole("group", { name: "Choices" });
  await expect.element(choices.getByText("Both buttons stay for a month")).toBeVisible();
  await expect.element(choices.getByRole("button", { name: /Keep it.*Recommended/ })).toBeVisible();
  await choices.getByRole("button", { name: /Remove it/ }).click();
  await expect
    .poll(() => stub.posted[0]?.body)
    .toMatchObject({ op: "answer", item: "i4", question: "q1", answer: "Remove it" });
  await expect.element(screen.getByText("Sent: Remove it")).toBeVisible();
});

it("keeps a skipped question to answer later", async () => {
  using stub = await hub([CHOICES]);
  await using screen = await render(list());
  await screen.getByRole("button", { name: "Skip" }).click();
  await expect
    .poll(() => stub.posted[0]?.body)
    .toMatchObject({ op: "answer", answer: "Skip / decide later" });
  await expect.element(screen.getByText(/Skipped for now/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Remove it/ })).toBeEnabled();
});

it("says under More what the answer changes", async () => {
  using _stub = await hub([CHOICES]);
  await using screen = await render(list());
  await expect.element(screen.getByText(/What the yard sees/)).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "More", exact: true }).click();
  await expect.element(screen.getByText(/What the yard sees/)).toBeVisible();
});

it("shows steps as a checklist with links and remembers the ticks", async () => {
  using stub = await hub([STEPS]);
  {
    await using screen = await render(list());
    const steps = screen.getByRole("list", { name: "Steps" });
    await expect
      .element(steps.getByRole("link"))
      .toHaveAttribute("href", "https://dash.cloudflare.com/dns");
    await steps.getByRole("checkbox", { name: /Open the DNS page/ }).click();
    await expect.element(screen.getByText("1 of 2 steps left")).toBeVisible();
  }
  await using again = await render(list());
  await expect.element(again.getByRole("checkbox", { name: /Open the DNS page/ })).toBeChecked();
  expect(stub.posted).toEqual([]);
});

it("takes a settled ask off the list in one press, where the hub can", async () => {
  using stub = await hub([
    need("a", { maybeSettled: true, settleKey: "q-q1" }),
    need("b", { maybeSettled: true, text: "From an older hub" }),
  ]);
  await using screen = await render(list());
  await expect.element(screen.getByText("may be settled").first()).toBeVisible();
  // An entry the hub gave no key can't be put away, so it only says so.
  expect(screen.getByRole("button", { name: "Already answered" }).elements()).toHaveLength(1);
  await screen.getByRole("button", { name: "Already answered" }).click();
  await expect.poll(() => stub.posted[0]?.body).toMatchObject({ op: "ask-settled", entry: "q-q1" });
});

it("offers Already answered under More on an ask that isn't marked settled", async () => {
  using stub = await hub([need("a", { settleKey: "q-q1" })]);
  await using screen = await render(list());
  expect(screen.getByRole("button", { name: "Already answered" }).elements()).toHaveLength(0);
  await screen.getByRole("button", { name: "More" }).click();
  await screen.getByRole("button", { name: "Already answered" }).click();
  await expect.poll(() => stub.posted[0]?.body).toMatchObject({ op: "ask-settled", entry: "q-q1" });
});

it.each([true, false])("shows a chat on a pop-up as one card (computer: %s)", async (computer) => {
  using _stub = await hub([WAITING]);
  await using screen = await render(list(computer, [waitingRow]));
  await expect.element(screen.getByText("Open the chat to answer")).toBeVisible();
  expect(screen.getByRole("article").elements()).toHaveLength(1);
  for (const name of ["Got it", "Later"])
    expect(screen.getByRole("button", { name, exact: true }).elements()).toHaveLength(0);
});

it("has filter counts that add up to the number, and lists the tests under Test", async () => {
  using _stub = await hub([CHOICES, STEPS, WAITING], TESTS);
  await using screen = await render(list(false));
  await expect.element(screen.getByRole("heading", { name: "Needs you 5" })).toBeVisible();
  const filters = screen.getByRole("group", { name: "What to do" });
  const counts = filters
    .getByRole("button")
    .elements()
    .map((button) => button.textContent);
  expect(counts).toEqual(["All 5", "Fix 2", "Approve 0", "Answer 1", "Test 2"]);
  await filters.getByRole("button", { name: /^Test/ }).click();
  // his review lives on the item: one line that opens it.
  await expect.element(screen.getByText("Your review is waiting on the item")).toBeVisible();
  expect(screen.getByRole("article").elements()).toHaveLength(1);
});

it("groups the computer's list by chat, then work item, with the repo on the heading", async () => {
  using _stub = await hub([CHOICES, WAITING, need("b", { item: null, chatAsk: "c2" })]);
  await using screen = await render(list());
  await expect.element(screen.getByText("Materials · 2 for you")).toBeVisible();
  await expect.element(screen.getByText("Precon · 1 for you")).toBeVisible();
  expect(
    [...screen.container.querySelectorAll("[data-me-card]")].map((card) =>
      card.getAttribute("data-me-card"),
    ),
  ).toEqual(["need:choose", "need:b", "need:wait"]);
  await expect.element(screen.getByText("Needs the chat:")).not.toBeInTheDocument();
});

it("puts a card off from a small menu at a computer", async () => {
  using stub = await hub([CHOICES]);
  await using screen = await render(list());
  await screen.getByRole("button", { name: "More Later times" }).click();
  await page.getByRole("menuitem", { name: "Tomorrow 8 am" }).click();
  await expect.poll(() => stub.posted[0]?.url).toContain("/fleet/snooze");
});

it("shows a chat's whole Me on its Work Items, and opens an item from its card", async () => {
  using _stub = await hub([CHOICES, STEPS, WAITING], TESTS);
  const onOpenItem = vi.fn();
  await using screen = await render(
    <AgentAsksView asks={null} threadId="t1" onAnswer={async () => {}} onOpenItem={onOpenItem} />,
  );
  await expect.element(screen.getByRole("heading", { name: "Me", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("list", { name: "Steps" })).toBeVisible();
  await expect.element(screen.getByText("Not about one item")).toBeVisible();
  // The other chat's entry (WAITING) stays out.
  expect(
    [...screen.container.querySelectorAll("[data-me-card]")].map((card) =>
      card.getAttribute("data-me-card"),
    ),
  ).not.toContain("need:wait");
  await screen.getByRole("button", { name: "Open item" }).first().click();
  expect(onOpenItem).toHaveBeenCalledWith(CHOICES.item?.number);
});

it.each([
  [360, "light", true],
  [360, "dark", true],
  [300, "light", true],
  [400, "light", false],
  [400, "dark", false],
] as const)("fits %ipx, %s (computer: %s)", async (width, theme, computer) => {
  using _stub = await hub(
    [
      { ...CHOICES, maybeSettled: true, settleKey: "q-q1" },
      STEPS,
      WAITING,
      need("rel", {
        item: null,
        kind: "approval",
        batch: "b",
        type: "pre-release",
        text: "Release 57 is ready to deploy",
        options: ["Deploy"],
        release: { number: 57, items: [{ number: 4, title: "Bulk edit for requisitions" }] },
      }),
    ],
    TESTS,
  );
  document.documentElement.classList.toggle("dark", theme === "dark");
  const container = document.createElement("div");
  container.style.width = `${width}px`;
  container.className = "bg-background p-3 text-foreground";
  document.body.className = "bg-background";
  await using screen = await render(list(computer), { container });
  await screen.getByRole("button", { name: "More", exact: true }).first().click();
  for (const element of container.querySelectorAll("*:not(.sr-only)"))
    if (element.closest(".overflow-x-auto") === null)
      expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(
        container.getBoundingClientRect().right + 1,
      );
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots)
    await page.screenshot({
      path: `${shots}/me-${computer ? "computer" : "phone"}-${width}-${theme}.png`,
      element: container,
    });
  document.documentElement.classList.remove("dark");
});

const FLEET = { name: "Precon v0: Bluebeam-style takeoff on sheets", app: "Precon" };
const longChat = [
  ...Array.from({ length: 5 }, (_, index) =>
    need(`long-${index}`, {
      ...CHOICES,
      id: `long-${index}`,
      item: { id: "i4", number: 4, title: "Bulk edit for requisitions, with every column kept" },
      text: `Question ${index + 1}`,
    }),
  ),
  ...Array.from({ length: 4 }, (_, index) =>
    need(`next-${index}`, {
      threadId: "t2",
      chat: FLEET.name,
      app: FLEET.app,
      item: { id: "i0", number: 0, title: "Agent asks" },
      text: `Other ${index + 1}`,
    }),
  ),
];

/** The panel the list scrolls in, with the tint the blue sidebar has. */
const scroller = (computer: boolean, openKey: string | null = null) => (
  <SidebarProvider>
    <div
      data-fleet-panel=""
      data-fleet-touch={computer ? undefined : ""}
      className="flex h-[640px] w-full flex-col bg-background"
    >
      <div
        data-testid="scroller"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-inherit px-3 pb-3 *:first:mt-3"
      >
        <MeList computer={computer} rows={[]} snoozedRows={[]} openKey={openKey} />
      </div>
    </div>
  </SidebarProvider>
);

it.each([
  ["light", true],
  ["dark", true],
  ["light", false],
  ["dark", false],
] as const)("keeps the chat and work item in view, %s (computer: %s)", async (theme, computer) => {
  using _stub = await hub(longChat);
  using _theme = {
    [Symbol.dispose]: () => {
      document.documentElement.classList.remove("dark");
      document.documentElement.removeAttribute("data-visual-separation");
    },
  };
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.setAttribute("data-visual-separation", "");
  const container = document.createElement("div");
  container.style.width = "360px";
  await using screen = await render(scroller(computer), { container });
  const box = screen.getByTestId("scroller").element();
  const top = box.getBoundingClientRect().top;
  const shown = (title: string, level: string) => {
    const card = [...box.querySelectorAll("[data-me-card]")].find((entry) =>
      entry.textContent.includes(title),
    )!;
    // The card's middle at the list's top: its own heading has long scrolled by.
    box.scrollTop += card.getBoundingClientRect().top - top + 40;
    const chat = card.closest("[data-needs-chat]")!.querySelector('[data-me-pin="chat"]')!;
    const item = card.parentElement!.querySelector('[data-me-pin="item"]')!;
    const chatBox = chat.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    expect(chatBox.top, level).toBeCloseTo(top, 0);
    expect(itemBox.top, level).toBeCloseTo(chatBox.bottom, 0);
    expect(itemBox.bottom - top, level).toBeLessThanOrEqual(66);
    // On top of the card, and solid: what is at each line's middle is the line itself.
    for (const [line, at] of [
      [chat, chatBox],
      [item, itemBox],
    ] as const) {
      const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      expect(line.contains(hit), level).toBe(true);
      expect(getComputedStyle(line).backgroundColor, level).toBe(
        getComputedStyle(box.parentElement!).backgroundColor,
      );
    }
    return `${chat.textContent} | ${item.textContent}`;
  };
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  const shot = async (name: string) => {
    if (shots)
      await page.screenshot({
        path: `${shots}/pin-${name}-${computer ? "computer" : "phone"}-${theme}.png`,
        element: container,
      });
  };
  expect(shown("Question 3", "first chat")).toMatch(/Materials: bulk edit.*Materials · 5.*#4/);
  await shot("item");
  expect(shown("Other 2", "next chat")).toMatch(/Precon v0.*Precon · 4.*Agent asks/);
  await shot("asks");
});

it("brings the card J / K moves to clear of the pinned lines", async () => {
  using _stub = await hub(longChat);
  await using screen = await render(scroller(true));
  const box = screen.getByTestId("scroller").element();
  box.scrollTop = box.scrollHeight;
  const key = box.querySelectorAll("[data-me-card]")[2]!.getAttribute("data-me-card");
  await screen.rerender(scroller(true, key));
  const card = box.querySelector('[aria-current="true"]')!;
  const line = card.parentElement!.querySelector('[data-me-pin="item"]')!;
  await expect
    .poll(() => card.getBoundingClientRect().top - line.getBoundingClientRect().bottom)
    .toBeGreaterThanOrEqual(0);
  expect(line.getBoundingClientRect().top).toBeGreaterThan(box.getBoundingClientRect().top);
});

it("lists items stuck with an agent apart, outside the number (#204)", async () => {
  using _stub = await hub([], [], {
    stuck: [
      {
        id: "t7:i9",
        threadId: "t7",
        environmentId: "e1",
        chat: "Warehouse: nightly sync",
        app: "Warehouse",
        item: { id: "i9", number: 9, title: "Retry failed loads" },
        since: "2026-12-17T08:00:00.000Z",
      },
    ],
  });
  await using screen = await render(list());
  await expect.element(screen.getByRole("heading", { name: "Waiting on you 0" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: /^Stuck with an agent/ })).toBeVisible();
  const row = screen.getByRole("button", { name: /#9.*Retry failed loads/ });
  await expect.element(row).toBeVisible();
  await expect.element(row.getByText(/Warehouse: nightly sync · .*no change/)).toBeVisible();
});

it("lists an item an agent left waiting on Rigo with nothing asked (#206)", async () => {
  using _stub = await hub([], [], {
    stuck: [
      {
        id: "t8:i12",
        threadId: "t8",
        environmentId: "e1",
        chat: "Precon: charters",
        app: "Precon",
        item: { id: "i12", number: 12, title: "Milestone M4" },
        since: "2026-12-17T08:00:00.000Z",
        waiting: "Rigo's approval of charter #8",
      },
    ],
  });
  await using screen = await render(list());
  await expect.element(screen.getByRole("heading", { name: "Waiting on you 0" })).toBeVisible();
  await expect.element(screen.getByText("· nothing asked of you")).toBeVisible();
  const row = screen.getByRole("button", { name: /#12.*Milestone M4/ });
  await expect
    .element(row.getByText(/Precon: charters · Waiting on you .*nothing asked/))
    .toBeVisible();
  await expect.element(row.getByText("“Rigo's approval of charter #8”")).toBeVisible();
});

it("is one Your turn list, the most blocked first, each saying what it unblocks (#217)", async () => {
  flags.add(LESSONS);
  const stopped = need("stopped", {
    threadId: "t2",
    chat: "Precon: close out",
    app: "Precon",
    item: { id: "i7", number: 7, title: "Leveling export" },
    type: "blocking",
    kind: "stuck",
    text: "Which sheet does the export start from?",
  });
  using _stub = await hub([CHOICES, stopped], TESTS, {
    review: [
      {
        id: "t1:i4:c1",
        threadId: "t1",
        environmentId: "e1",
        chat: "Materials: bulk edit",
        app: "Materials",
        item: { id: "i4", number: 4, title: "Bulk edit for requisitions" },
        kind: "test",
        card: "c1",
        text: "Bulk edit\n1. Open requisition 12",
        judge: "Whether the bulk edit bar reads clearly next to the grid",
        where: null,
        build: null,
        link: null,
        pass: null,
        at: "2026-12-17T09:00:00.000Z",
      },
      {
        id: "t1:i5:m1",
        threadId: "t1",
        environmentId: "e1",
        chat: "Materials: bulk edit",
        app: "Materials",
        item: { id: "i5", number: 5, title: "Yard view" },
        kind: "mockup",
        card: "m1",
        text: "Mark the yard view sketch https://hub.example/a/abc123def456",
        where: null,
        build: null,
        link: "https://hub.example/a/abc123def456",
        pass: null,
        at: "2026-12-17T09:30:00.000Z",
      },
    ],
    stuck: [
      {
        id: "t7:i9",
        threadId: "t7",
        environmentId: "e1",
        chat: "Warehouse: nightly sync",
        app: "Warehouse",
        item: { id: "i9", number: 9, title: "Retry failed loads" },
        since: "2026-12-17T08:00:00.000Z",
      },
    ],
  });
  await using screen = await render(list());
  await expect.element(screen.getByRole("heading", { name: /^Your turn/ })).toBeVisible();
  const turn = screen.getByRole("list", { name: "Your turn" });
  const rows = turn.getByRole("listitem");
  await expect.element(rows.nth(0).getByText("Agent stopped")).toBeVisible();
  await expect
    .element(rows.nth(0).getByText("Precon: close out · #7 Leveling export"))
    .toBeVisible();
  await expect
    .element(rows.nth(1).getByText("Whether the bulk edit bar reads clearly next to the grid"))
    .toBeVisible();
  await expect
    .element(rows.nth(1).getByText(/Shipping #4 Bulk edit for requisitions/))
    .toBeVisible();
  await expect.element(rows.nth(2).getByText(/Building #5 Yard view/)).toBeVisible();
  await expect.element(rows.nth(2).getByRole("link", { name: /Open the sketch/ })).toBeVisible();
  await expect
    .element(rows.nth(3).getByText(/Unblocks:.*What the yard sees on Monday/))
    .toBeVisible();
  // Stuck with an agent is the auditor's now, not on his list.
  await expect.element(screen.getByText(/Stuck with an agent/)).not.toBeInTheDocument();
});

const IPAD = "fd7528d7ef20";
const RELEASE = need("rel", {
  item: null,
  kind: "approval",
  type: "pre-release",
  text: "Release 57 is ready to deploy",
  options: ["Deploy"],
  release: { number: 57, items: [{ number: 4, title: "Bulk edit for requisitions" }] },
});

it("asks to confirm a deploy, saying what goes out, before it starts", async () => {
  flags.add(IPAD);
  using stub = await hub([RELEASE]);
  await using screen = await render(list());
  const deploy = screen.getByRole("group", { name: "Choices" }).getByRole("button", {
    name: /Deploy/,
  });
  await deploy.click();
  const dialog = screen.getByRole("alertdialog", { name: "Deploy Release 57?" });
  await expect.element(dialog.getByText("#4 Bulk edit for requisitions")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(stub.posted).toEqual([]);
  await deploy.click();
  await screen.getByRole("button", { name: "Confirm" }).click();
  await expect
    .poll(() => stub.posted[0]?.body)
    .toMatchObject({ op: "deploy-request", release: 57, items: [4] });
});

it("deploys on the press itself before the iPad flag", async () => {
  using stub = await hub([RELEASE]);
  await using screen = await render(list());
  await screen
    .getByRole("group", { name: "Choices" })
    .getByRole("button", { name: /Deploy/ })
    .click();
  await expect.poll(() => stub.posted[0]?.body).toMatchObject({ op: "deploy-request" });
});

it("counts a sketch in Your turn's number and on the All and Test chips alike", async () => {
  flags.add(IPAD);
  flags.add(LESSONS);
  using _stub = await hub([CHOICES], [], {
    review: [
      {
        id: "t1:i5:m1",
        threadId: "t1",
        environmentId: "e1",
        chat: "Materials: bulk edit",
        app: "Materials",
        item: { id: "i5", number: 5, title: "Yard view" },
        kind: "mockup",
        card: "m1",
        text: "Mark the yard view sketch",
        where: null,
        build: null,
        link: null,
        pass: null,
        at: "2026-12-17T09:30:00.000Z",
      },
    ],
  });
  await using screen = await render(list());
  await expect.element(screen.getByRole("heading", { name: "Your turn 2" })).toBeVisible();
  const chips = screen.getByRole("group", { name: "What to do" });
  await expect.element(chips.getByRole("button", { name: "All 2" })).toBeVisible();
  await expect.element(chips.getByRole("button", { name: "Test 1" })).toBeVisible();
});
