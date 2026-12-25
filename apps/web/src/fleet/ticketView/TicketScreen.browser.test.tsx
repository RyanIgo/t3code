import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import type { RepoTicket } from "../phoneRepos/phoneReposData";
import { TicketChips } from "./TicketBar";
import { ResponseArea } from "./ResponseArea";
import { TicketScreen } from "./TicketScreen";
import { waitingAsks } from "./waiting.logic";

const test = {
  id: "t1",
  kind: "test",
  by: "agent",
  at: "2026-12-16T08:00:00.000Z",
  text: "Check the monitor lists the 2 files the share can't read.\n1. Open the monitor\n2. Read the verdict",
  pass: "Both files are listed with full paths",
  preview: "http://localhost:8791/",
  where: "computer",
  why: "It's the last check before go-live.",
  background: ["Dec 15: two files can't be read"],
  minutes: 3,
  images: [],
};
const question = {
  id: "q1",
  kind: "question",
  by: "agent",
  at: "2026-12-16T09:00:00.000Z",
  text: "Choose what happens to the 2 files.",
  options: ["Flag them", "Hold"],
  choices: [{ label: "Flag them", does: "Go-live goes ahead" }, { label: "Hold" }],
  rec: "Flag them",
  images: [],
  answer: null,
};
const decided = {
  id: "d1",
  kind: "decided",
  by: "Rigo",
  at: "2026-12-15T09:00:00.000Z",
  text: "Flag the files for the team",
  images: [],
};

let chat = 0;
/** A stand-in hub whose chat has one item with these cards; keeps what is posted. */
function hubWith(comments: ReadonlyArray<Record<string, unknown>>) {
  chat += 1;
  const posted: Array<Record<string, unknown>> = [];
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (!url.includes("/fleet/workitems/")) return new Response("no", { status: 404 });
    const open = comments.some((card) => card.kind !== "decided");
    const item = {
      id: "i1",
      number: 1,
      type: "fix",
      title: "Flag unreadable files",
      status: open ? "test" : "agent",
      comments,
      summary: { needsYou: open, toTest: open ? 1 : 0, move: open ? "you" : "agent" },
    };
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)));
      return json({ item });
    }
    return json({ items: comments.length > 0 ? [item] : [] });
  });
  return { posted, [Symbol.dispose]: () => void vi.unstubAllGlobals() };
}

const ticket = (over: Partial<RepoTicket> = {}): RepoTicket => ({
  id: "6799183d",
  app: "SharePoint connector",
  type: "issue",
  title: "Estimating share: go-live sign-off",
  who: "Rigo",
  state: "working",
  waitingFor: null,
  agent: `ticket-thread-${chat}`,
  createdAt: "2026-12-14T09:00:00.000Z",
  updatedAt: "2026-12-16T09:00:00.000Z",
  steps: [{ text: "Posted the test card", at: "2026-12-16T09:00:00.000Z" }],
  messages: [{ from: "them", text: "Get the share to go-live", at: "2026-12-14T09:00:00.000Z" }],
  summary: {
    issue: null,
    resolution: null,
    procore: null,
    asked: "Get the share to go-live.",
    stands: "Ready, with 2 files flagged.",
    next: "Your test above.",
  },
  ...over,
});
const show = (over: Partial<RepoTicket> = {}, phone = false) =>
  render(<TicketScreen ticket={ticket(over)} threadRef={null} phone={phone} beside={false} />);

it.each([390, 720, 1440])("reads top to bottom in one column at %ipx", async (width) => {
  using _hub = hubWith([test, decided]);
  await page.viewport(width, 900);
  await using screen = await show({}, width === 390);
  const waiting = screen.getByRole("region", { name: "Waiting on you" });
  await expect
    .element(waiting.getByText("Waiting on you · your review · on your computer · about 3 min"))
    .toBeVisible();
  for (const text of ["Why it's needed", "Background", "Steps", "Passing looks like"])
    await expect.element(waiting.getByText(text, { exact: true })).toBeVisible();
  const order = ["Waiting on you", "The ticket"].map((name) =>
    screen.getByRole("region", { name }).element().getBoundingClientRect(),
  );
  expect(order[0]!.bottom).toBeLessThanOrEqual(order[1]!.top);
  // Held to the left edge, never centred, and never wider than the window.
  expect(order[0]!.left).toBeLessThan(40);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await expect.element(screen.getByText(/6799183d/)).not.toBeInTheDocument();
});

it("passes a test, and fails one only with what was seen", async () => {
  using hub = hubWith([test]);
  await page.viewport(720, 900);
  await using screen = await show();
  await screen.getByRole("button", { name: "Pass" }).click();
  await vi.waitFor(() =>
    expect(hub.posted.at(-1)).toMatchObject({ op: "result", test: "t1", outcome: "pass" }),
  );
  const before = hub.posted.length;
  await screen.getByRole("button", { name: "Fail… (say what you saw)" }).click();
  expect(hub.posted).toHaveLength(before);
  await userEvent.type(screen.getByLabelText("What you saw"), "Only one file");
  await screen.getByRole("button", { name: "Send the fail" }).click();
  await vi.waitFor(() =>
    expect(hub.posted.at(-1)).toMatchObject({ outcome: "fail", text: "Only one file" }),
  );
});

it("answers a question with the agent's pick, or puts it off", async () => {
  using hub = hubWith([question]);
  await page.viewport(720, 900);
  await using screen = await show();
  await expect.element(screen.getByText("Agent's pick")).toBeVisible();
  await screen.getByRole("button", { name: "Flag them" }).click();
  await vi.waitFor(() =>
    expect(hub.posted.at(-1)).toMatchObject({ op: "answer", question: "q1", answer: "Flag them" }),
  );
  await screen.getByRole("button", { name: "Skip / decide later" }).click();
  await vi.waitFor(() =>
    expect(hub.posted.at(-1)).toMatchObject({ answer: "Skip / decide later" }),
  );
});

it("says in one line when nothing waits, and keeps empty boxes out of the record", async () => {
  using _hub = hubWith([]);
  await page.viewport(720, 900);
  await using screen = await show({ summary: null });
  await expect
    .element(screen.getByText("Nothing is waiting on you. The agent is on it."))
    .toBeVisible();
  await screen.getByRole("button", { name: /^Full record/ }).click();
  await expect.element(screen.getByText(/^Ticket 6799183d/)).toBeVisible();
  await expect.element(screen.getByText("Not written yet.")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Your next action")).not.toBeInTheDocument();
});

it("tells the phone a test needs the computer, with the conversation folded", async () => {
  using _hub = hubWith([test, decided]);
  await page.viewport(390, 844);
  await using screen = await show({}, true);
  await expect.element(screen.getByText(/^This one needs your computer/)).toBeVisible();
  await expect.element(screen.getByText("Flag the files for the team")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Conversation · 1" }).click();
  await expect.element(screen.getByText("Flag the files for the team")).toBeVisible();
});

it("says what he answered, not that it waits on him, when the ticket still says so", async () => {
  const ask = "Close the go-live ticket now?";
  using _hub = hubWith([{ ...decided, text: `${ask} → Keep open` }]);
  await page.viewport(720, 900);
  const stale = { state: "you", waitingFor: ask } as const;
  await using screen = await show(stale);
  await expect.element(screen.getByText("You answered: Keep open")).toBeVisible();
  await expect
    .element(screen.getByText("Nothing is waiting on you. It's the agent's move now."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Waiting on you" }))
    .not.toBeInTheDocument();
  await using chips = await render(<TicketChips ticket={ticket(stale)} waiting={false} />);
  await expect.element(chips.getByText("Agent working")).toBeVisible();
});

it("gives an ask with no choices its own box to answer in", async () => {
  await page.viewport(390, 844);
  const [ask] = waitingAsks({
    items: [],
    asks: null,
    needs: [],
    ticket: { state: "you", waitingFor: "Who should sign this off?" },
    now: new Date("2026-12-16T15:00:00.000Z"),
  });
  const answered = vi.fn(async () => {});
  const asked = vi.fn(async () => {});
  await using screen = await render(
    <ResponseArea ask={ask!} threadId="t" onMessage={asked} onAnswer={answered} />,
  );
  await userEvent.type(screen.getByLabelText("Your answer"), "The estimating lead");
  await screen.getByRole("button", { name: "Send the answer" }).click();
  await vi.waitFor(() => expect(answered).toHaveBeenCalledWith("The estimating lead", []));
  expect(asked).not.toHaveBeenCalled();
});

it("answers a question card with no choices from its box", async () => {
  using hub = hubWith([{ ...question, options: [], choices: [], rec: null }]);
  await page.viewport(720, 900);
  await using screen = await show();
  await userEvent.type(screen.getByLabelText("Your answer"), "Flag both");
  await screen.getByRole("button", { name: "Send the answer" }).click();
  await vi.waitFor(() =>
    expect(hub.posted.at(-1)).toMatchObject({ op: "answer", question: "q1", answer: "Flag both" }),
  );
});

it("names the Work Item that asks, and nothing when the ticket itself does", async () => {
  await page.viewport(720, 900);
  {
    using _hub = hubWith([test]);
    await using screen = await show();
    const from = screen
      .getByRole("region", { name: "Waiting on you" })
      .getByRole("link", { name: "From Work Item #1: Flag unreadable files" });
    await expect.element(from).toBeVisible();
    await expect.element(from).toHaveAttribute("href", expect.stringContaining("item=1"));
  }
  using _hub = hubWith([]);
  await using screen = await show({ state: "you", waitingFor: "Who should sign this off?" });
  const waiting = screen.getByRole("region", { name: "Waiting on you" });
  await expect.element(waiting.getByText("Who should sign this off?")).toBeVisible();
  await expect.element(waiting.getByText(/^From Work Item/)).not.toBeInTheDocument();
});
