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
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";

// Release flags this list reads: off unless a test turns one on.
const flags = vi.hoisted(() => new Set<string>());
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));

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
  await expect.element(screen.getByRole("heading", { name: "Your turn 5" })).toBeVisible();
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

it.each([false, true])(
  "#240: on a 390px phone the filter chips wrap, none cut off (flag on: %s)",
  async (on) => {
    using _stub = await hub(
      [
        CHOICES,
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
    if (on) flags.add("d3343156e573-ok");
    // The phone's own layout (bigger chips) applies below 768px.
    await page.viewport(390, 844);
    const container = document.createElement("div");
    container.style.width = "390px";
    container.className = "bg-background p-3 text-foreground";
    await using screen = await render(list(false), { container });
    const chips = screen.getByRole("group", { name: "What to do" });
    await expect.element(chips.getByRole("button", { name: /^Test/ })).toBeInTheDocument();
    const edge = container.getBoundingClientRect().right;
    const rights = [...chips.element().querySelectorAll("button")].map(
      (chip) => chip.getBoundingClientRect().right,
    );
    // Without the fix the row scrolls sideways and its last chip runs past the phone's edge.
    expect(rights.every((right) => right <= edge + 1)).toBe(on);
    const shots = import.meta.env.VITE_SHOTS as string | undefined;
    if (shots)
      await page.screenshot({
        path: `${shots}/me-phone-chips-${on ? "after" : "before"}.png`,
        element: container,
      });
  },
);

it("is one Your turn list, the most blocked first, each saying what it unblocks (#217)", async () => {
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

const RELEASE = need("rel", {
  item: null,
  kind: "approval",
  type: "pre-release",
  text: "Release 57 is ready to deploy",
  options: ["Deploy"],
  release: { number: 57, items: [{ number: 4, title: "Bulk edit for requisitions" }] },
});

it("asks to confirm a deploy, saying what goes out, before it starts", async () => {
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

it("counts a sketch in Your turn's number and on the All and Test chips alike", async () => {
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

it("goes to a card's work item page from the line above it, on the phone too (#225)", async () => {
  using _stub = await hub([CHOICES], []);
  await using screen = await render(list(false));
  const rows = screen.getByRole("list", { name: "Your turn" }).getByRole("listitem");
  await rows
    .nth(0)
    .getByRole("button", { name: "Materials: bulk edit · #4 Bulk edit for requisitions" })
    .click();
  await expect.poll(() => screen.router?.state.location.href).toMatch(/t1.*item=4/);
});

it("#241: with one count, a card's links are icons that say what they do, and settled asks are asked plainly", async () => {
  using stub = await hub([
    CHOICES,
    need("a", { maybeSettled: true, settleKey: "q-q1", text: "Ship the export as is?" }),
  ]);
  flags.add(ONE_COUNT_FLAG);
  await using screen = await render(list());
  for (const name of [
    "Open the chat",
    "Open the Work Item",
    "Details: background, links, feedback",
  ])
    await expect.element(screen.getByRole("button", { name }).first()).toBeVisible();
  expect(screen.getByRole("button", { name: "Open item", exact: true }).elements()).toHaveLength(0);
  // A kind with nothing waiting takes no chip.
  expect(screen.getByRole("button", { name: /^Fix \d/ }).elements()).toHaveLength(0);
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/me-one-count.png` });
  await expect.element(screen.getByText("Answered elsewhere?")).toBeVisible();
  await screen.getByRole("button", { name: "Yes, clear it" }).click();
  await expect.poll(() => stub.posted[0]?.body).toMatchObject({ op: "ask-settled", entry: "q-q1" });
});

it("opens Deploys from a release card on Your turn (#243)", async () => {
  using _stub = await hub([RELEASE]);
  flags.add("525dabdd1d64-ok");
  await using screen = await render(list());
  const open = screen.getByRole("link", { name: "Open Deploys" });
  await expect.element(open).toBeVisible();
  await open.click();
  await expect
    .poll(() => screen.router?.state.location.href)
    .toMatch(/e1\/t1\?items=?&panel=deploys/);
});

it("has no Open Deploys with the one release screen off", async () => {
  using _stub = await hub([RELEASE]);
  await using screen = await render(list());
  await expect.element(screen.getByText("Release 57 is ready to deploy")).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Open Deploys" })).not.toBeInTheDocument();
});
