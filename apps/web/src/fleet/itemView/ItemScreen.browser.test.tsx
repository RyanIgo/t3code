import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { parseWorkItems } from "../workItems/workItems";
import { TURN_DRAWER_FLAG } from "../yourTurn/turnFlag";
import { ItemScreen } from "./ItemScreen";

// Release flags this screen reads: off unless a test turns one on.
const flags = vi.hoisted(() => new Set<string>());
vi.mock("../releaseFlags", async (original) => ({
  ...(await original<typeof import("../releaseFlags")>()),
  useReleaseFlag: (name: string) => flags.has(name),
}));

const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 8, minute)).toISOString();
const wall = "A long paragraph about what was found and why it matters to the team. ".repeat(20);
const test = {
  id: "t1",
  kind: "test",
  by: "agent",
  at: at(50),
  text: "Check the monitor lists both files.\n1. Open the monitor\n2. Read the verdict",
  pass: "Both files are listed",
  preview: "http://localhost:8791/",
  why: "It's the last check before go-live.",
};
const question = {
  id: "q1",
  kind: "question",
  by: "agent",
  at: at(51),
  text: "Choose what happens to the 2 files.",
  options: ["Flag them", "Hold"],
  choices: [{ label: "Flag them", does: "Go-live goes ahead" }, { label: "Hold" }],
  rec: "Flag them",
  why: "Go-live waits on it.",
  background: ["Two files can't be read"],
};
const talk = Array.from({ length: 24 }, (_, index) => ({
  id: `n${index}`,
  kind: "note",
  by: index % 3 === 0 ? "Rigo" : "agent",
  at: at(index),
  text: `Message ${index}. ${index % 4 === 0 ? wall : ""}`,
}));

/** A stand-in hub that keeps what is posted to it. */
function hub() {
  const posted: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (!url.includes("/fleet/workitems/")) return new Response("no", { status: 404 });
    if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
    return json({ items: [] });
  });
  return {
    posted,
    [Symbol.dispose]: () => {
      flags.clear();
      localStorage.clear();
      vi.unstubAllGlobals();
    },
  };
}

let chat = 0;
function show(comments: ReadonlyArray<Record<string, unknown>>, phone = false) {
  const open = comments.some((card) => card.kind === "test" || card.kind === "question");
  const item = parseWorkItems({
    items: [
      {
        id: "i1",
        number: 7,
        type: "fix",
        title: "Flag unreadable files",
        details: `The monitor should list every file it can't read. ${wall}`,
        status: open ? "test" : "agent",
        comments,
        summary: { needsYou: open, move: open ? "you" : "agent" },
      },
    ],
  })[0]!;
  chat += 1;
  return render(
    <div style={{ height: "100dvh", display: "flex" }}>
      <ItemScreen
        item={item}
        threadId={`item-screen-${chat}`}
        environmentId={null}
        app={null}
        phone={phone}
        status={null}
        menu={null}
        box={<textarea aria-label="Message the agent" />}
        history={{ failed: false, retry: () => {} }}
        onResult={() => {}}
      />
    </div>,
  );
}

it.each([
  [390, 844],
  [720, 900],
  [1440, 900],
])("opens at the newest message with the question in view at %ipx", async (width, height) => {
  using _hub = hub();
  await page.viewport(width, height);
  await using screen = await show([...talk, question], width === 390);
  const thread = screen.getByRole("region", { name: "Thread" });
  const box = thread.element().getBoundingClientRect();
  const newest = thread.getByText("Message 23.").element().getBoundingClientRect();
  expect(newest.top).toBeGreaterThanOrEqual(box.top);
  expect(newest.bottom).toBeLessThanOrEqual(box.bottom);
  // The thread keeps a readable share of the screen, between the summary and the question.
  expect(box.height).toBeGreaterThan(height * 0.15);
  const ask = screen.getByRole("region", { name: "Waiting on you" }).element();
  expect(ask.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.bottom);
  const answer = screen.getByRole("button", { name: /^Flag them/ }).element();
  expect(answer.getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
  const send = screen.getByRole("button", { name: "Send" }).element();
  expect(send.getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

it("folds a long message to its first line, and older ones behind Earlier", async () => {
  using _hub = hub();
  await page.viewport(720, 900);
  await using screen = await show(talk);
  const thread = screen.getByRole("region", { name: "Thread" });
  expect(thread.element().querySelectorAll("article")).toHaveLength(6);
  const message = screen
    .getByText(/^Message 20\./)
    .element()
    .closest("article")!;
  const cut = message.getBoundingClientRect().height;
  expect(cut).toBeLessThan(70);
  (message.querySelector("button[aria-expanded]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(message.getBoundingClientRect().height).toBeGreaterThan(cut * 2));
  await screen.getByRole("button", { name: "Earlier (19)" }).click();
  expect(thread.element().querySelectorAll("article")).toHaveLength(25);
});

it("sends feedback with one tap, on a question or a message, without answering", async () => {
  using sent = hub();
  await page.viewport(720, 900);
  await using screen = await show([talk[1]!, question]);
  const ask = screen.getByRole("region", { name: "Waiting on you" });
  await ask.getByRole("button", { name: "Feedback" }).click();
  await ask.getByRole("button", { name: "Wrong direction" }).click();
  await vi.waitFor(() => expect(sent.posted.at(-1)?.text).toMatch(/Wrong direction/));
  const thread = screen.getByRole("region", { name: "Thread" });
  await thread.getByRole("button", { name: "Feedback" }).click();
  await thread.getByRole("button", { name: "Too long" }).click();
  await vi.waitFor(() =>
    expect(sent.posted.at(-1)).toMatchObject({ reply: "feedback", keepRaised: true }),
  );
  expect(sent.posted.at(-1)?.text).toMatch(/^About "Message 1\.": Too long/);
  expect(sent.posted.some((body) => body.op === "answer")).toBe(false);
});

it("takes picks on several and sends them all at once", async () => {
  using sent = hub();
  await page.viewport(720, 900);
  await using screen = await show([question, test, { ...question, id: "q2", text: "And then?" }]);
  await screen.getByRole("button", { name: /^Flag them/ }).click();
  await userEvent.type(screen.getByLabelText("Add a comment"), "Both");
  await screen.getByRole("button", { name: /^Check the monitor/ }).click();
  // a test card is his review; its Fail reads Needs changes, and still records a fail.
  await screen.getByRole("button", { name: "Needs changes" }).click();
  // Needs changes says what to change before anything goes.
  await expect.element(screen.getByRole("button", { name: /^Send/ })).toBeDisabled();
  await userEvent.type(screen.getByLabelText("What to change"), "Only one file");
  expect(sent.posted).toEqual([]);
  await screen.getByRole("button", { name: "Send 2 answers" }).click();
  await vi.waitFor(() => expect(sent.posted).toHaveLength(2));
  expect(sent.posted).toMatchObject([
    { op: "answer", question: "q1", answer: "Flag them. Both", keepRaised: true },
    { op: "result", test: "t1", outcome: "fail", text: "Only one file", keepRaised: true },
  ]);
});

it("says in one line that nothing waits, and leaves a box to write in", async () => {
  using _hub = hub();
  await page.viewport(390, 844);
  await using screen = await show([], true);
  await expect.element(screen.getByText("Nothing here is waiting on you.")).toBeVisible();
  // While he types, the summary makes room for the keyboard.
  await expect.element(screen.getByLabelText("Summary")).toBeVisible();
  await userEvent.click(screen.getByLabelText("Message the agent"));
  await expect.element(screen.getByLabelText("Summary")).not.toBeVisible();
});

it("shows what the agents proved and his review in the Testing section, at half width", async () => {
  using _hub = hub();
  await page.viewport(720, 900);
  await using screen = await show([
    {
      id: "p1",
      kind: "proof",
      by: "agent",
      at: at(40),
      level: "code",
      text: "Monitor tests",
      result: "vp test run monitor: 6 passed",
    },
    {
      id: "p2",
      kind: "proof",
      by: "agent",
      at: at(45),
      level: "e2e",
      text: "Opened the monitor with 2 bad files; both listed",
      images: ["0123456789abcdef01234567.png"],
    },
    test,
  ]);
  const section = screen.getByRole("region", { name: "Testing" });
  await expect
    .element(
      section.getByText("Agents proved: 1 code test run, 1 end-to-end run · Yours: 1 review"),
    )
    .toBeVisible();
  await section.getByRole("button", { expanded: false }).click();
  await expect.element(section.getByText("vp test run monitor: 6 passed")).toBeVisible();
  await expect
    .element(section.getByRole("img", { name: /Opened the monitor with 2 bad files/ }))
    .toBeVisible();
  await expect.element(section.getByText(/Check the monitor lists both files/)).toBeVisible();
  // Proofs stand in the section, not the thread.
  await expect
    .element(screen.getByRole("region", { name: "Thread" }).getByText("Monitor tests"))
    .not.toBeInTheDocument();
});

it("keeps what he's judging and the agent's pictures above the sticky answer, so it stays short", async () => {
  using _hub = hub();
  await page.viewport(720, 900);
  await using screen = await show([
    {
      id: "p2",
      kind: "proof",
      by: "agent",
      at: at(45),
      level: "e2e",
      text: "Opened the monitor with 2 bad files; both listed",
      images: ["0123456789abcdef01234567.png"],
    },
    { ...test, judge: "Does the verdict read clearly next to each file?" },
  ]);
  const ask = screen.getByRole("region", { name: "Waiting on you" });
  const judging = ask.getByText(/Does the verdict read clearly next to each file/).element();
  const answer = ask.getByRole("button", { name: "Pass" }).element().closest(".sticky");
  expect(answer).not.toBeNull();
  expect(answer?.contains(judging)).toBe(false);
});

it("leads a 'mark the page' ask with the page an agent note linked (#222)", async () => {
  using _hub = hub();
  flags.add(TURN_DRAWER_FLAG);
  await page.viewport(720, 900);
  const sketch = "https://t3-hub.tail0392d7.ts.net/a/2255311db5c2";
  await using screen = await show([
    { id: "n1", kind: "note", by: "agent", at: at(1), text: `Round 2 is up: ${sketch}` },
    {
      id: "q2",
      kind: "question",
      by: "agent",
      at: at(2),
      text: "Mark the page the agent sent",
      options: [],
    },
  ]);
  const ask = screen.getByRole("region", { name: "Waiting on you" });
  const open = ask.getByRole("link", { name: "Open the sketch" });
  await expect.element(open).toBeVisible();
  expect(open.element().getAttribute("href")).toBe(sketch);
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/item-mark-page-720.png` });
});

const shoot = async (name: string) => {
  const shots = import.meta.env.VITE_SHOTS as string | undefined;
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

it.each([
  [390, 844],
  [720, 900],
])(
  "puts his ask first at full height and folds the rest, one page scroll, at %ipx (#222)",
  async (width, height) => {
    using _hub = hub();
    flags.add(TURN_DRAWER_FLAG);
    await page.viewport(width, height);
    await using screen = await show([...talk, test, question], width === 390);
    const ask = screen.getByRole("region", { name: "Waiting on you" });
    await expect.element(ask).toBeVisible();
    // The ask comes right under the header, before any of the story.
    const story = screen.getByRole("region", { name: "The story" }).element();
    expect(ask.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      story.getBoundingClientRect().top + 1,
    );
    // Folded: one line each, the thread out of the way.
    await expect
      .element(screen.getByRole("button", { name: /The story/ }))
      .toHaveAttribute("aria-expanded", "false");
    await expect
      .element(screen.getByRole("button", { name: /Progress/ }))
      .toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("region", { name: "Thread" }).elements()).toHaveLength(0);
    // Nothing scrolls in a box of its own: only the page does.
    const scrollers = [...document.querySelectorAll("[data-item-screen] *")].filter((element) => {
      const { overflowY } = getComputedStyle(element);
      return (
        (overflowY === "auto" || overflowY === "scroll") &&
        element.scrollHeight > element.clientHeight
      );
    });
    expect(scrollers).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await shoot(`item-ask-first-${width}`);
  },
);

it("opens Progress by itself when nothing waits, and remembers what he opened (#222)", async () => {
  using _hub = hub();
  flags.add(TURN_DRAWER_FLAG);
  await page.viewport(720, 900);
  {
    await using screen = await show(talk);
    await expect.element(screen.getByText(/With the agent:/)).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: /Progress/ }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(screen.getByRole("region", { name: "Thread" }).getByText("Message 23."))
      .toBeVisible();
    await screen.getByRole("button", { name: /The story/ }).click();
    await expect
      .element(screen.getByRole("region", { name: "The story" }).getByText("Where it stands"))
      .toBeVisible();
    await shoot("item-nothing-waits-720");
  }
  await using again = await show(talk);
  await expect
    .element(again.getByRole("button", { name: /The story/ }))
    .toHaveAttribute("aria-expanded", "true");
});
