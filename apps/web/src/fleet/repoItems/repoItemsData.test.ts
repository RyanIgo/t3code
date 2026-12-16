import { describe, expect, it } from "vite-plus/test";

import { repoWorkItems } from "../desktopHome/desktopRepoData";
import { parseWorkItems, turnCard, type LiveRuns } from "../workItems/workItems";
import {
  chatSettled,
  filterRepoItems,
  findRow,
  firstToOpen,
  groupFolded,
  groupRepoItems,
  itemNumberOf,
  justTested,
  nextToTest,
  numberShared,
  parseRepoItemsSearch,
  previewFor,
  repoItemsAddress,
  repoItemsAddressOf,
  rowKeyOf,
  showChips,
  stepRow,
} from "./repoItemsData";

const raw = (over: Record<string, unknown>) => ({
  id: "a",
  number: 1,
  type: "feature",
  title: "t",
  status: "added",
  updatedAt: "2026-12-08T10:00:00Z",
  comments: [],
  summary: {},
  ...over,
});

const test = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "test",
  by: "agent",
  at: "2026-12-14T10:00:00Z",
  text: "Click Work Items on Home",
  ...over,
});

const result = (testId: string, outcome: "pass" | "fail") => ({
  id: `r-${testId}`,
  kind: "result",
  by: "rigo",
  at: "2026-12-14T11:00:00Z",
  text: "",
  testId,
  outcome,
});

const testing = (id: string, number: number, over: Record<string, unknown> = {}) =>
  raw({
    id,
    number,
    status: "test",
    summary: { move: "you", needsYou: true, toTest: 1 },
    comments: [test(`t-${id}`)],
    ...over,
  });

/** One repo, two chats: a developer and a front-end chat. */
function repoRows() {
  const dev = parseWorkItems({
    items: [
      raw({ id: "dev-agent", number: 41, status: "agent", summary: { move: "agent" } }),
      raw({
        id: "dev-question",
        number: 42,
        summary: { move: "you", needsYou: true },
        updatedAt: "2026-12-09T10:00:00Z",
      }),
      testing("dev-test", 43, { updatedAt: "2026-12-07T10:00:00Z" }),
      raw({ id: "dev-parked", number: 44, status: "parked", summary: { move: "parked" } }),
    ],
  });
  const fe = parseWorkItems({
    items: [
      testing("fe-test", 50, { updatedAt: "2026-12-10T10:00:00Z" }),
      raw({ id: "fe-new", number: 51, summary: { move: "new" } }),
      // The same number as the developer's question: numbers are per chat.
      testing("fe-42", 42, { updatedAt: "2026-12-06T10:00:00Z" }),
    ],
  });
  return repoWorkItems([
    { threadId: "dev", environmentId: "e1", chat: "Developer", items: dev },
    { threadId: "fe", environmentId: "e1", chat: "Front-end", items: fe },
  ]);
}

const numbers = (rows: ReadonlyArray<{ readonly item: { readonly number: number } }>) =>
  rows.map((row) => row.item.number);

describe("repoItemsAddress", () => {
  it("is the repo's own address plus /items, and /items/<n> for one item", () => {
    expect(repoItemsAddress("t3code")).toBe("/repos/t3code/items");
    expect(repoItemsAddress("t3code", 123)).toBe("/repos/t3code/items/123");
  });
  it("keeps the list's filter, and names the chat only for an item", () => {
    expect(repoItemsAddress("t3code", null, { show: "test", chat: "fe" })).toBe(
      "/repos/t3code/items?show=test",
    );
    expect(repoItemsAddress("t3code", 42, { show: "all", chat: "fe" })).toBe(
      "/repos/t3code/items/42?chat=fe",
    );
    expect(repoItemsAddress("my repo", 7)).toBe("/repos/my%20repo/items/7");
  });
  it("uses the repo page's GitHub name when the hub lists one", () => {
    const repos = [{ app: "Precon", repo: "cfevans/cfe-precon" }];
    expect(repoItemsAddressOf(repos, "Precon", 9)).toBe("/repos/cfe-precon/items/9");
    expect(repoItemsAddressOf(repos, "Data Warehouse")).toBe("/repos/data-warehouse/items");
  });
  it("reads only item numbers and known filters back from an address", () => {
    expect(itemNumberOf("123")).toBe(123);
    expect(itemNumberOf("0")).toBeNull();
    expect(itemNumberOf("12a")).toBeNull();
    expect(itemNumberOf(undefined)).toBeNull();
    expect(parseRepoItemsSearch({ show: "test", chat: "fe" })).toEqual({
      show: "test",
      chat: "fe",
    });
    expect(parseRepoItemsSearch({ show: "chat:dev" })).toEqual({ show: "chat:dev" });
    expect(parseRepoItemsSearch({ show: "bogus", chat: "" })).toEqual({});
  });
});

describe("groupFolded", () => {
  const byId = () => new Map(groupRepoItems(repoRows()).map((group) => [group.id, group]));
  it("starts the agents' groups folded and Rigo's open", () => {
    const groups = byId();
    const none = new Map();
    expect(groupFolded(groups.get("test")!, null, none)).toBe(false);
    expect(groupFolded(groups.get("you")!, null, none)).toBe(false);
    expect(groupFolded(groups.get("agent")!, null, none)).toBe(true);
    expect(groupFolded(groups.get("held")!, null, none)).toBe(true);
  });
  it("opens an agents' group that holds the open item, unless Rigo folded it", () => {
    const held = byId().get("held")!;
    const open = rowKeyOf(held.rows[0]!);
    expect(groupFolded(held, open, new Map())).toBe(false);
    expect(groupFolded(held, open, new Map([["held", true]]))).toBe(true);
  });
  it("keeps what Rigo chose for a group", () => {
    const groups = byId();
    expect(groupFolded(groups.get("test")!, null, new Map([["test", true]]))).toBe(true);
    expect(groupFolded(groups.get("agent")!, null, new Map([["agent", false]]))).toBe(false);
  });
});

describe("chatSettled", () => {
  it("counts a chat as read once it loaded or its read failed", () => {
    expect(chatSettled({ loaded: false, error: null })).toBe(false);
    expect(chatSettled({ loaded: true, error: null })).toBe(true);
    expect(chatSettled({ loaded: false, error: "hub unreachable" })).toBe(true);
  });
});

describe("groupRepoItems", () => {
  it("puts what waits for a test first, then Needs you, New, and the agents' work greyed", () => {
    const groups = groupRepoItems(repoRows());
    expect(groups.map((group) => [group.id, numbers(group.rows), group.muted])).toEqual([
      ["test", [50, 43, 42], false],
      ["you", [42], false],
      ["new", [51], false],
      ["agent", [41], true],
      ["held", [44], true],
    ]);
  });
  it("leaves empty groups out", () => {
    const rows = repoRows().filter((row) => row.item.summary.move === "agent");
    expect(groupRepoItems(rows).map((group) => group.id)).toEqual(["agent"]);
  });
  it("counts an item with an open test card as to test even before the hub's count says so", () => {
    const rows = repoWorkItems([
      {
        threadId: "x",
        environmentId: null,
        chat: null,
        items: parseWorkItems({
          items: [raw({ id: "a", number: 1, summary: { move: "agent" }, comments: [test("t1")] })],
        }),
      },
    ]);
    expect(groupRepoItems(rows).map((group) => group.id)).toEqual(["test"]);
  });
});

describe("firstToOpen", () => {
  it("opens on the first item waiting for a test", () => {
    expect(firstToOpen(repoRows())?.item.number).toBe(50);
  });
  it("falls back to what needs Rigo, then the top of the list, then nothing", () => {
    const noTests = repoRows().filter((row) => row.item.summary.toTest === 0);
    expect(firstToOpen(noTests)?.item.id).toBe("dev-question");
    const agentOnly = noTests.filter((row) => row.muted);
    expect(firstToOpen(agentOnly)?.item.number).toBe(41);
    expect(firstToOpen([])).toBeNull();
  });
});

describe("findRow", () => {
  it("finds an item by its number", () => {
    expect(findRow(repoRows(), 51)?.item.id).toBe("fe-new");
    expect(findRow(repoRows(), 999)).toBeNull();
  });
  it("lets the address's chat pick between two chats' same number", () => {
    const rows = repoRows();
    expect(findRow(rows, 42, "dev")?.item.id).toBe("dev-question");
    expect(findRow(rows, 42, "fe")?.item.id).toBe("fe-42");
    // Without a chat: the one waiting for a test.
    expect(findRow(rows, 42)?.item.id).toBe("fe-42");
    expect(numberShared(rows, findRow(rows, 42)!)).toBe(true);
    expect(numberShared(rows, findRow(rows, 51)!)).toBe(false);
  });
});

describe("nextToTest and stepRow", () => {
  it("walks the items waiting for a test, wrapping round, never the current one", () => {
    const rows = repoRows();
    const key = (number: number, chat?: string) => rowKeyOf(findRow(rows, number, chat)!);
    expect(nextToTest(rows, key(50))?.item.number).toBe(43);
    expect(nextToTest(rows, key(43))?.item.id).toBe("fe-42");
    expect(nextToTest(rows, key(42, "fe"))?.item.number).toBe(50);
    expect(nextToTest(rows, null)?.item.number).toBe(50);
    expect(nextToTest(rows, key(51))?.item.number).toBe(50);
  });
  it("has no next when only the current item waits for a test", () => {
    const rows = repoRows().filter((row) => row.item.id !== "fe-test" && row.item.id !== "fe-42");
    expect(nextToTest(rows, rowKeyOf(findRow(rows, 43)!))).toBeNull();
  });
  it("steps through the list as drawn", () => {
    const rows = repoRows();
    expect(stepRow(rows, null, 1)?.item.number).toBe(50);
    expect(stepRow(rows, null, -1)?.item.number).toBe(44);
    expect(stepRow(rows, rowKeyOf(findRow(rows, 50)!), 1)?.item.number).toBe(43);
    expect(stepRow(rows, rowKeyOf(findRow(rows, 44)!), 1)).toBeNull();
  });
});

describe("filterRepoItems and showChips", () => {
  it("filters to what waits for a test, or one chat", () => {
    const rows = repoRows();
    expect(numbers(filterRepoItems(rows, "test"))).toEqual([50, 43, 42]);
    expect(numbers(filterRepoItems(rows, "chat:fe")).toSorted()).toEqual([42, 50, 51]);
  });
  it("offers All, To test and one chip per chat with counts", () => {
    const chips = showChips(repoRows(), [
      { threadId: "dev", chat: "Developer" },
      { threadId: "fe", chat: null },
    ]);
    expect(chips.map((chip) => [chip.show, chip.label, chip.count])).toEqual([
      ["all", "All", 7],
      ["test", "To test", 3],
      ["chat:dev", "Developer", 4],
      ["chat:fe", "fe", 3],
    ]);
  });
});

describe("previewFor", () => {
  const item = (over: Record<string, unknown>) => parseWorkItems({ items: [raw(over)] })[0]!;
  it("uses the open test card's preview first", () => {
    expect(
      previewFor(
        item({
          link: "https://app.example/item",
          comments: [test("t1", { preview: "https://preview.example:8740/hub/overview" })],
        }),
      ),
    ).toBe("https://preview.example:8740/hub/overview");
  });
  it("skips tested cards, then reads a link from the steps, then the item's link", () => {
    expect(
      previewFor(
        item({
          link: "https://app.example/item",
          comments: [
            test("t1", { preview: "https://old.example" }),
            result("t1", "pass"),
            test("t2", {
              at: "2026-12-14T12:00:00Z",
              text: "Open https://preview.example/repos/t3code/items, then click.",
            }),
          ],
        }),
      ),
    ).toBe("https://preview.example/repos/t3code/items");
    expect(previewFor(item({ link: "https://app.example/item" }))).toBe("https://app.example/item");
    expect(previewFor(item({ link: "javascript:alert(1)" }))).toBeNull();
  });
});

describe("previewFor with two open cards (#187)", () => {
  const first = "https://preview.example:8740/sheets/A-101";
  const second = "https://preview.example:8740/sheets/B-200";
  const item = (comments: ReadonlyArray<unknown>) =>
    parseWorkItems({ items: [raw({ comments })] })[0]!;
  const cards = [
    test("t1", { preview: first }),
    test("t2", { preview: second, at: "2026-12-14T12:00:00Z" }),
  ];
  it("shows the screen of the card on screen, not the oldest one's", () => {
    const open = item(cards);
    expect(previewFor(open, turnCard(open, 0))).toBe(first);
    expect(previewFor(open, turnCard(open, 1))).toBe(second);
  });
  it("moves on with the card once the first is passed", () => {
    const open = item([...cards, result("t1", "pass")]);
    expect(previewFor(open, turnCard(open, 0))).toBe(second);
    // A step past the end is the last card, as on the card itself.
    expect(previewFor(open, turnCard(open, 1))).toBe(second);
  });
  it("keeps the open card's preview while a question is on screen", () => {
    const open = item([
      { id: "q1", kind: "question", by: "agent", at: "2026-12-14T09:00:00Z", text: "Which?" },
      ...cards,
    ]);
    expect(turnCard(open, 0)?.kind).toBe("question");
    expect(previewFor(open, turnCard(open, 0))).toBe(first);
  });
});

describe("justTested", () => {
  const item = (over: Record<string, unknown>) => parseWorkItems({ items: [raw(over)] })[0]!;
  it("is true once the open item's last test card has a result", () => {
    const before = item({ id: "a", summary: { toTest: 1 }, comments: [test("t1")] });
    const after = item({
      id: "a",
      summary: { toTest: 0 },
      comments: [test("t1"), result("t1", "pass")],
    });
    expect(justTested(before, after)).toBe(true);
    expect(justTested(after, after)).toBe(false);
    expect(justTested(before, before)).toBe(false);
    expect(justTested(before, item({ id: "b" }))).toBe(false);
    expect(justTested(null, after)).toBe(false);
  });
});

// the repo page tags each row by the chat list's rule, only when asked (the flag).
describe("repoWorkItems live tags", () => {
  const chat = (runs: LiveRuns | null) => ({
    threadId: "dev",
    environmentId: "e1",
    chat: "Developer",
    runs,
    items: parseWorkItems({
      items: [raw({ id: "a", number: 1, status: "agent", summary: { move: "agent" } })],
    }),
  });
  it("leaves rows untagged with the flag off", () => {
    expect(repoWorkItems([chat({ chat: null, threads: {} })])[0]?.tag).toBeNull();
  });
  it("tags an item whose chat sits idle as Agent idle, in the agent group", () => {
    const now = new Date("2026-12-15T18:00:00Z");
    const idle = repoWorkItems([chat({ chat: { run: "idle", at: null }, threads: {} })], true, now);
    expect(idle[0]?.tag?.label).toBe("Agent idle");
    expect(groupRepoItems(idle).map((group) => group.id)).toEqual(["agent"]);
  });
});
