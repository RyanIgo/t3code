import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { parseWorkItems } from "../workItems/workItems";
import { ItemScreen } from "./ItemScreen";
import { WORK_SCREEN_FLAG } from "./workSlots.logic";

const flags = new Set<string>();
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
function hub(reads: Record<string, unknown> = {}) {
  const posted: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    const read = Object.entries(reads).find(([path]) => url.includes(path));
    if (read) return json(read[1]);
    if (!url.includes("/fleet/workitems/")) return new Response("no", { status: 404 });
    if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
    return json({ items: [] });
  });
  return {
    posted,
    [Symbol.dispose]: () => {
      localStorage.clear();
      flags.clear();
      vi.unstubAllGlobals();
    },
  };
}

let chat = 0;
function show(
  comments: ReadonlyArray<Record<string, unknown>>,
  phone = false,
  over: Record<string, unknown> = {},
) {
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
        ...over,
      },
    ],
  })[0]!;
  chat += 1;
  return render(
    <div style={{ height: "100dvh", display: "flex" }}>
      <ItemScreen
        item={item}
        threadId={(over.thread as string | undefined) ?? `item-screen-${chat}`}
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
  await screen.getByRole("button", { name: /Progress/ }).click();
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

const counts = { needsYou: 0, test: 0, agent: 1, added: 0, done: 0, toDeploy: 0 };
const slotReads = (thread: string) => ({
  "/fleet/chat-artifacts": {
    charters: [
      {
        number: 226,
        title: "Rework the feedback cycle",
        status: "in-progress",
        page: "aaaaaaaaaaaa",
        milestones: [
          { label: "M1", title: "Charter and plan templates", number: 228, state: "done" },
          { label: "M2", title: "Asks carry their context", number: 229, state: "done" },
          { label: "M3", title: "One work screen", number: 7, state: "in-progress" },
          { label: "M4", title: "Milestone check-ins", number: 231, state: "in-progress" },
        ],
      },
    ],
    artifacts: [
      {
        id: "bbbbbbbbbbbb",
        title: "Sketch: one work screen",
        group: "short",
        status: "for-review",
        items: [7],
      },
    ],
  },
  "/fleet/items-home": {
    repos: [
      {
        app: null,
        chats: [
          {
            threadId: thread,
            environmentId: null,
            chat: "Dev platform",
            app: null,
            counts,
            needsYou: [],
            deploy: null,
            lastAt: null,
            crew: [
              { thread: "h2", kind: "helper", item: 231, on: "Check-ins", state: "working" },
              {
                thread: "h1",
                kind: "helper",
                item: 7,
                on: "Building the screen",
                state: "working",
              },
            ],
          },
        ],
      },
    ],
    totals: { needsYou: 0, test: 0, agent: 1, toDeploy: 0 },
  },
});

it("with the one work screen on, opens with every slot closed to a line, at half width", async () => {
  using _hub = hub(slotReads("slots-closed"));
  flags.add(WORK_SCREEN_FLAG);
  await page.viewport(480, 900);
  await using screen = await show(talk, false, {
    thread: "slots-closed",
    details: "Charter: #226. Pilot plan M3.",
  });
  await expect
    .element(screen.getByRole("link", { name: "Charter #226 Rework the feedback cycle" }))
    .toBeVisible();
  await expect.element(screen.getByText(/› M3 of 4/)).toBeVisible();
  for (const [slot, line] of [
    ["Waiting on you", /Nothing right now/],
    ["The item", /./],
    ["Milestone & charter", /M3 of 4 · M1 done · M2 done · M4 in progress/],
    ["Artifacts", /Charter · Sketch · 1 waiting on you/],
    ["Agent & helpers", /1 helper working/],
  ] as const) {
    const button = screen.getByRole("button", { name: new RegExp(`^${slot}`) });
    await expect.element(button).toHaveAttribute("aria-expanded", "false");
    expect(button.element().textContent).toMatch(line);
  }
  expect(screen.container.querySelector('[aria-label="Thread"]')).toBeNull();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(480);
  await shoot("work-screen-closed-480");
});

it("with the one work screen on, opens the charter, pages and helpers on a tap", async () => {
  using _hub = hub(slotReads("slots-open"));
  flags.add(WORK_SCREEN_FLAG);
  await page.viewport(480, 1100);
  await using screen = await show(talk, false, {
    thread: "slots-open",
    details: "Charter: #226.",
  });
  await screen.getByRole("button", { name: /^Milestone & charter/ }).click();
  const charter = screen.getByRole("region", { name: "Milestone & charter" });
  await expect.element(charter.getByText("One work screen (this one)")).toBeVisible();
  await expect.element(charter.getByRole("link", { name: "Milestone check-ins" })).toBeVisible();
  await screen.getByRole("button", { name: /^Artifacts/ }).click();
  const pages = screen.getByRole("region", { name: "Artifacts" });
  await expect
    .element(pages.getByRole("button", { name: "Charter: Rework the feedback cycle: Open" }))
    .toBeVisible();
  await expect.element(pages.getByText("For review")).toBeVisible();
  await screen.getByRole("button", { name: /^Agent & helpers/ }).click();
  const crew = screen.getByRole("region", { name: "Agent & helpers" });
  await expect.element(crew.getByRole("link", { name: "Helper on this item" })).toBeVisible();
  const rows = crew.element().querySelectorAll("li");
  expect(rows[1]?.textContent).toMatch(/Building the screen/);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(480);
  await shoot("work-screen-context-480");
});

it("with the one work screen on, opens Waiting on you by itself and says it once", async () => {
  using sent = hub(slotReads("slots-ask"));
  flags.add(WORK_SCREEN_FLAG);
  await page.viewport(390, 844);
  const where =
    "Where it sits: Charter #226 Rework the feedback cycle › M3 › #7 Flag unreadable files";
  await using screen = await show(
    [talk[1]!, { ...question, background: [where, "Two files can't be read"] }],
    true,
    { thread: "slots-ask", details: "Charter: #226." },
  );
  await expect
    .element(screen.getByRole("button", { name: /^Waiting on you · 1/ }))
    .toHaveAttribute("aria-expanded", "true");
  await expect
    .element(screen.getByRole("button", { name: /^The item/ }))
    .toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByText("Two files can't be read")).toBeVisible();
  // Said once, by the slot's heading: no count mark, the card leads with what it is.
  expect(screen.container.textContent).not.toMatch(/for you/);
  expect(screen.container.textContent?.match(/Waiting on you/g)).toHaveLength(1);
  await expect.element(screen.getByText(/^A question/)).toBeVisible();
  // The header already says where it sits.
  expect(screen.container.textContent).not.toMatch(/Where it sits:/);
  await screen.getByRole("button", { name: /^Flag them/ }).click();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  await shoot("work-screen-ask-390");
  await screen.getByRole("button", { name: /^Waiting on you · 1/ }).click();
  await expect.element(screen.getByLabelText("Message the agent")).toBeVisible();
  expect(sent.posted.some((body) => body.op === "answer")).toBe(false);
});

it("with the one work screen on, lists the item's doc and sketch, in dark, on the phone", async () => {
  using _hub = hub(slotReads("slots-dark"));
  flags.add(WORK_SCREEN_FLAG);
  document.documentElement.classList.add("dark");
  try {
    await page.viewport(390, 844);
    await using screen = await show(talk, true, {
      thread: "slots-dark",
      details: "Charter: #226.",
      link: "https://claude.ai/artifact/FcJopJDXPso3VkC8QebAxD#ff198941-df00",
      comments: [
        ...talk.slice(0, 3),
        {
          id: "r1",
          kind: "review",
          by: "agent",
          at: at(30),
          text: "Mark the sketch https://hub.example/a/fa6c7cd8c238",
          review: "mockup",
          link: "https://hub.example/a/fa6c7cd8c238",
          doneAt: at(40),
        },
      ],
    });
    await screen.getByRole("button", { name: /^Artifacts/ }).click();
    const pages = screen.getByRole("region", { name: "Artifacts" });
    // The phone keeps one open action per page.
    await expect
      .element(pages.getByRole("button", { name: "Charter and plan doc: Open" }))
      .toBeVisible();
    await expect.element(pages.getByRole("button", { name: "Sketch round 1: Open" })).toBeVisible();
    expect(pages.element().querySelectorAll("button[aria-label$='Open here']")).toHaveLength(0);
    await expect.element(pages.getByText("marked")).toBeVisible();
    await screen.getByRole("button", { name: /^Milestone & charter/ }).click();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await shoot("work-screen-dark-390");
  } finally {
    document.documentElement.classList.remove("dark");
  }
});
