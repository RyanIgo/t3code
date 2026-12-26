// The review queue: test cards, mockups and sheets waiting on Rigo, apart from Needs you.
import { describe, expect, it } from "vite-plus/test";

import { needsView } from "./phoneNow.mjs";
import { closeReviewsForPage, pageIdOf, reviewRows } from "./reviewQueue.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems } from "./workItems.mjs";
import { WHO_MAY } from "./whoMay.mjs";

let n = 0;
const step = (state, body, by = "agent") => {
  const at = `2026-12-14T10:${String(++n).padStart(2, "0")}:00Z`;
  const result = changeItems(state, body, { at, by, id: `c${n}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
const tryStep = (state, body, by = "agent") =>
  changeItems(state, body, { at: "2026-12-14T11:00:00Z", by, id: "x" });
const PAGE = "https://t3-hub.tail0392d7.ts.net/a/328d793193fd";
const PREVIEW = "https://rigo-hp-envy-te01-3xxx.tail0392d7.ts.net:8740/items";
const chats = new Map([["a", { environmentId: "e1", title: "Dev platform", machine: "HP" }]]);

const withItem = () =>
  step(emptyItems(), { op: "create", title: "Needs you on the phone" }, "Rigo");
const mockup = (state, extra = {}) =>
  step(state, {
    op: "comment",
    item: 1,
    kind: "review",
    review: "mockup",
    text: "Mark up the phone mockup",
    link: PAGE,
    where: "phone",
    ...extra,
  });

describe("review cards (#109)", () => {
  it("records a mockup with its link and where, the link in the text too", () => {
    const state = mockup(withItem());
    const card = state.items[0].comments.at(-1);
    expect(card).toMatchObject({ kind: "review", review: "mockup", link: PAGE, where: "phone" });
    expect(card.text).toContain(PAGE);
  });

  it("refuses a card without a kind, a link or text", () => {
    const base = { op: "comment", item: 1, kind: "review", text: "Mark it", link: PAGE };
    expect(tryStep(withItem(), { ...base, review: "poster" }).error).toMatch(/mockup, sheet/);
    expect(tryStep(withItem(), { ...base, review: "sheet", link: "ftp://x" }).error).toMatch(
      /link/,
    );
    expect(tryStep(withItem(), { ...base, review: "sheet", text: "" }).error).toMatch(/text/);
  });

  it("doesn't put the item in Needs you or change its status", () => {
    const before = withItem();
    const state = mockup(before);
    expect(state.items[0].status).toBe(before.items[0].status);
    expect(needsView({ a: state }, chats, [], Date.parse("2026-12-14T12:00:00Z")).needs).toEqual(
      [],
    );
  });

  it("lists test cards, mockups and sheets as rows, held items included", () => {
    let state = mockup(withItem());
    state = step(state, {
      op: "comment",
      item: 1,
      kind: "test",
      text: "Open Home",
      build: "abcdef1234",
      preview: PREVIEW,
      where: "computer",
      pass: "It shows",
    });
    state = step(state, { op: "status", item: 1, status: "waiting", reason: "Rigo's marks" });
    const rows = reviewRows({ a: state }, chats);
    expect(rows.map((row) => row.kind)).toEqual(["mockup", "test"]);
    expect(rows[1]).toMatchObject({
      chat: "Dev platform",
      machine: "HP",
      item: { number: 1 },
      where: "computer",
      build: "abcdef1234",
      link: PREVIEW,
      pass: "It shows",
      images: [],
      checkedAt: null,
    });
    expect(
      needsView({ a: state }, chats, [], Date.parse("2026-12-14T12:00:00Z")).review,
    ).toHaveLength(2);
  });

  it("drops a tested card and a closed mockup", () => {
    let state = mockup(withItem());
    state = step(state, {
      op: "comment",
      item: 1,
      kind: "test",
      text: "Open Home",
      build: "abcdef1234",
      preview: PREVIEW,
    });
    const test = state.items[0].comments.at(-1).id;
    state = step(state, { op: "result", item: 1, test, outcome: "pass" }, "Rigo");
    const card = state.items[0].comments.find((c) => c.kind === "review").id;
    state = step(state, { op: "review-done", item: 1, review: card.slice(0, 4) });
    expect(reviewRows({ a: state }, chats)).toEqual([]);
  });

  it("lets the dev thread and a helper close a review card", () => {
    expect(WHO_MAY["review-done"]).toMatchObject({ dev: "yes", helper: "yes" });
  });
});

describe("marks sent on a page close its cards (#109)", () => {
  it("reads a page id from its link", () => {
    expect(pageIdOf(PAGE)).toBe("328d793193fd");
    expect(pageIdOf(`${PAGE}?x=1`)).toBe("328d793193fd");
    expect(pageIdOf("https://example.com/b/1")).toBeNull();
  });

  it("closes the cards linking to that page, not others", () => {
    let state = mockup(withItem());
    state = mockup(state, { link: "https://t3-hub.tail0392d7.ts.net/a/f7103ca7f096" });
    const items = { a: state };
    expect(closeReviewsForPage(items, "328d793193fd", "2026-12-14T12:00:00Z", "rigo")).toBe(1);
    const rows = reviewRows(items, chats);
    expect(rows).toHaveLength(1);
    expect(rows[0].link).toContain("f7103ca7f096");
  });

  it("leaves a card posted after the marks (a new round) open", () => {
    const items = { a: mockup(withItem()) };
    expect(closeReviewsForPage(items, "328d793193fd", "2026-12-14T09:00:00Z", "rigo")).toBe(0);
  });
});
