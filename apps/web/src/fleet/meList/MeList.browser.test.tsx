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
async function hub(needs: ReadonlyArray<Need>, toTest: ReadonlyArray<unknown> = []) {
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
    if (url.includes("/fleet/needs")) return json({ needs, snoozed: 0, toTest });
    return new Response("no", { status: 404 });
  });
  await refreshNeeds();
  return {
    posted,
    [Symbol.dispose]: () => {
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
  await expect.element(screen.getByText("2 to test on this item")).toBeVisible();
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

it("shows the same cards under the chat's Agent asks, without its numbered items", async () => {
  using _stub = await hub([CHOICES, STEPS, WAITING]);
  await using screen = await render(
    <AgentAsksView asks={null} threadId="t1" onAnswer={async () => {}} />,
  );
  await expect.element(screen.getByRole("list", { name: "Steps" })).toBeVisible();
  expect(screen.getByRole("article").elements()).toHaveLength(1);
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
