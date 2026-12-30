import { describe, expect, it } from "vite-plus/test";

import {
  docKindFor,
  existingWorkDoc,
  feedbackAt,
  frontEndDoc,
  maintenanceDoc,
  MAX_ROWS,
  nextRunLabel,
  parseRunNote,
  waitReason,
  whenText,
} from "./workDoc.mjs";

const TZ = "America/New_York";
// Wed 30 Dec 2026, 9:15 am in New York.
const NOW = Date.parse("2026-12-30T14:15:00Z");
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
const text = (html) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

const item = (over) => ({
  number: 1,
  title: "An item",
  status: "agent",
  createdBy: "agent",
  createdAt: hoursAgo(10),
  updatedAt: hoursAgo(1),
  comments: [],
  summary: { needsYou: false, move: "agent", toTest: 0, questions: 0, reviews: 0, blocked: null },
  ...over,
});

describe("whenText", () => {
  it("says today with the time, else the date", () => {
    expect(whenText("2026-12-30T13:18:00Z", { now: NOW, timeZone: TZ })).toBe("today 8:18 am");
    expect(whenText("2026-12-29T22:24:00Z", { now: NOW, timeZone: TZ })).toBe("29 Dec 5:24 pm");
  });
});

describe("Front-end working doc", () => {
  it("lists what waits on Rigo with why, from the hub's summary", () => {
    expect(waitReason(item({ summary: { needsYou: true, toTest: 1 } }))).toBe("test card");
    expect(waitReason(item({ summary: { needsYou: true, questions: 2 } }))).toBe("2 questions");
    expect(waitReason(item({ summary: { needsYou: true, reviews: 1 } }))).toBe("mark up");
    expect(waitReason(item())).toBeNull();
  });

  it("counts Rigo's notes, pictures and failed cards as feedback, not passes or answers", () => {
    const it1 = item({
      comments: [
        { by: "Rigo", kind: "note", at: hoursAgo(5) },
        { by: "Rigo", kind: "result", outcome: "pass", at: hoursAgo(1) },
        { by: "Rigo", kind: "decided", at: hoursAgo(2) },
      ],
    });
    expect(feedbackAt(it1)).toBe(Date.parse(hoursAgo(5)));
    const it2 = item({
      comments: [{ by: "Rigo", kind: "result", outcome: "fail", at: hoursAgo(3) }],
    });
    expect(feedbackAt(it2)).toBe(Date.parse(hoursAgo(3)));
    expect(feedbackAt(item({ createdBy: "Rigo" }))).toBe(Date.parse(hoursAgo(10)));
  });

  it("puts each item in one section: waits, in flight, shipped by release, up next", () => {
    const items = [
      item({
        number: 230,
        title: "Work screen",
        status: "test",
        summary: { needsYou: true, toTest: 1 },
        createdBy: "Rigo",
      }),
      item({ number: 240, title: "Phone filters", status: "agent", createdBy: "Rigo" }),
      item({
        number: 238,
        title: "Requests drop off",
        status: "done",
        passed: true,
        createdBy: "Rigo",
      }),
      item({
        number: 246,
        title: "Checks back on",
        status: "done",
        passed: true,
        createdBy: "Rigo",
      }),
      item({ number: 235, title: "Docs into the database", status: "sorted" }),
      item({ number: 9, title: "Old idea", status: "sorted", updatedAt: hoursAgo(24 * 30) }),
      item({
        number: 100,
        title: "Old feedback",
        status: "agent",
        createdBy: "Rigo",
        createdAt: hoursAgo(24 * 9),
      }),
    ];
    const batches = [{ number: 110, status: "used", items: [246], usedAt: "2026-12-30T13:18:00Z" }];
    const { title, html } = frontEndDoc({
      app: "Dev platform",
      items,
      batches,
      now: NOW,
      timeZone: TZ,
    });
    const t = text(html);
    expect(title).toBe("Dev platform: Front-end working doc");
    expect(t).toContain("Waiting on you (1) #230 Work screen test card");
    expect(t).toContain("Your feedback in flight (2)");
    expect(t).toContain("#240 Phone filters building you said 29 Dec 11:15 pm");
    expect(t).toContain("#238 Requests drop off passed, waits for a release");
    expect(t).toContain("#246 Checks back on Release 110 today 8:18 am");
    expect(t).toContain("Up next (not started) #235 Docs into the database sorted");
    // Shipped items leave "in flight"; anything older than a week falls off.
    expect(t.split("Shipped recently")[0]).not.toContain("#246");
    expect(t).not.toContain("Old idea");
    expect(t).not.toContain("Old feedback");
  });

  it("says plainly when a section is empty, and escapes titles", () => {
    const { html } = frontEndDoc({
      app: "A",
      items: [item({ number: 5, title: "<b>x</b> & y", status: "sorted" })],
      batches: [],
      now: NOW,
      timeZone: TZ,
    });
    expect(html).toContain("Nothing is waiting on you.");
    expect(html).toContain("No release this week.");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt; &amp; y");
    expect(html).not.toContain("<b>x</b>");
  });

  it("stays small: long lists are cut and counted", () => {
    const items = Array.from({ length: 300 }, (_, i) =>
      item({
        number: i + 1,
        title: "x".repeat(400),
        status: "test",
        summary: { needsYou: true, toTest: 1 },
      }),
    );
    const { html } = frontEndDoc({ app: "A", items, batches: [], now: NOW, timeZone: TZ });
    expect(html).toContain(`+ ${300 - MAX_ROWS} more on Work Items`);
    expect(html.length).toBeLessThan(20_000);
  });
});

const RUN = (at, body) => ({ at, by: "agent", kind: "note", text: body });
const LATEST =
  "Maintenance 2026-12-30 05:00 · 4 findings: fixed 0 · proposed 4 (clear 1 critical + 6 high advisories; turn on code scanning) · not checked: credentials due (secrets_check.py not on this machine), Dependabot alerts (token lacks scope)";

describe("run notes", () => {
  it("reads MAINTENANCE.md's one-line note", () => {
    const run = parseRunNote(RUN("2026-12-30T10:01:24Z", LATEST));
    expect(run).toMatchObject({
      label: "Wed 5 am",
      date: "30 Dec",
      findings: 4,
      fixed: 0,
      proposed: 4,
      tone: "bad",
      notChecked: [
        { what: "credentials due", why: "secrets_check.py not on this machine" },
        { what: "Dependabot alerts", why: "token lacks scope" },
      ],
    });
    expect(
      parseRunNote(
        RUN("x", "Maintenance 2026-12-29 17:00 · ok: fixed 0 · proposed 0 · not checked: none"),
      ),
    ).toMatchObject({ label: "Tue 5 pm", findings: 0, tone: "done", notChecked: [] });
    expect(parseRunNote(RUN("x", "Parked: Standing log, not a task"))).toBeNull();
  });

  it("names the next run", () => {
    expect(nextRunLabel(NOW, TZ)).toBe("Wed 5 pm");
    expect(nextRunLabel(Date.parse("2026-12-30T23:00:00Z"), TZ)).toBe("Thu 5 am");
    expect(nextRunLabel(Date.parse("2026-12-30T08:00:00Z"), TZ)).toBe("Wed 5 am");
  });
});

describe("Maintenance working doc", () => {
  const review = item({
    number: 1,
    title: "Maintenance review",
    status: "parked",
    comments: [
      RUN(
        "2026-12-29T22:01:00Z",
        "Maintenance 2026-12-29 17:00 · 2 findings: fixed 0 · proposed 2 (a; b) · not checked: none",
      ),
      RUN("2026-12-30T10:01:24Z", LATEST),
      { by: "agent", kind: "note", at: "2026-12-30T10:11:00Z", text: "Parked: Standing log" },
    ],
  });
  const backlog = {
    next: [
      {
        id: "a",
        title: "Clear the advisories",
        source: "Maintenance review",
        count: 4,
        link: "https://github.com/advisories/GHSA-1",
      },
      { id: "b", title: "Turn on code scanning", source: "Maintenance review", count: 1 },
      { id: "c", title: "Someone else's idea", source: "Rigo", count: 1 },
    ],
    done: [{ id: "d", title: "Closed finding", source: "Maintenance review", count: 2 }],
  };

  it("shows the latest run, its history, open findings with counts and what couldn't be checked", () => {
    const { title, html } = maintenanceDoc({
      app: "Dev platform",
      items: [review, item({ number: 2, type: "fix", title: "Patch ws", status: "done" })],
      backlog,
      batches: [],
      now: NOW,
      timeZone: TZ,
      repoPage: "https://hub/fleet/project?app=Dev",
    });
    const t = text(html);
    expect(title).toBe("Dev platform: Maintenance working doc");
    expect(t).toContain("Latest run · Wed 5 am, 30 Dec · 4 findings");
    expect(t).toContain("Fixed 0 · Raised 4 for you or the backlog · 2 things couldn't be checked");
    expect(t).toContain("Run history Tue 5 pm Wed 5 am Wed 5 pm");
    expect(t).toContain("Open findings (2) Clear the advisories 4 runs details on the backlog");
    expect(html).toContain('href="https://github.com/advisories/GHSA-1"');
    expect(html).toContain('href="https://hub/fleet/project?app=Dev">backlog</a>');
    expect(t).not.toContain("Someone else's idea");
    expect(t).not.toContain("Closed finding");
    expect(t).toContain("#2 Patch ws merged, waits for a release");
    expect(t).toContain("credentials due secrets_check.py not on this machine");
    expect(html).toContain('<a class="chip wait" href="#run-0"');
  });

  it("before the first run, says so", () => {
    const { html } = maintenanceDoc({
      app: "A",
      items: [],
      backlog: {},
      batches: [],
      now: NOW,
      timeZone: TZ,
    });
    const t = text(html);
    expect(t).toContain("No run noted yet");
    expect(t).toContain("No open findings.");
    expect(t).not.toContain("Run notes");
  });
});

describe("which doc and where", () => {
  it("only Front-end and Maintenance agents keep one", () => {
    expect(docKindFor("frontend")).toBe("frontend");
    expect(docKindFor("maintenance")).toBe("maintenance");
    expect(docKindFor("developer")).toBeNull();
  });

  it("finds the chat's own working doc, not its other docs", () => {
    const summaries = [
      {
        id: "a",
        kind: "doc",
        title: "Charter #1",
        thread: { threadId: "t" },
        tabs: [{ key: "charter" }],
        createdAt: "3",
      },
      {
        id: "b",
        kind: "doc",
        title: "A: Front-end working doc",
        thread: { threadId: "t" },
        tabs: [{ key: "work" }],
        createdAt: "1",
      },
      {
        id: "c",
        kind: "doc",
        title: "A: Front-end working doc",
        thread: { threadId: "u" },
        tabs: [{ key: "work" }],
        createdAt: "2",
      },
    ];
    expect(existingWorkDoc(summaries, "t")?.id).toBe("b");
    expect(existingWorkDoc(summaries, "x")).toBeNull();
  });
});
