import { describe, expect, it } from "vite-plus/test";

import { askButton, entryButton, itemPageLink } from "./askButton.logic";
import type { WaitingAsk } from "./waiting.logic";

const SKETCH = "https://t3-hub.tail0392d7.ts.net/a/2255311db5c2";
const ask = (fields: Partial<WaitingAsk>): WaitingAsk => ({
  key: "q1",
  kind: "question",
  where: null,
  minutes: null,
  ask: "Mark the page the agent sent",
  detail: null,
  steps: [],
  why: null,
  background: [],
  pass: null,
  choices: [],
  links: [],
  skipped: false,
  card: null,
  item: null,
  need: null,
  ...fields,
});
const note = (text: string) => ({ text }) as WorkItemComment;
type WorkItemComment = Parameters<typeof itemPageLink>[0]["comments"][number];

describe("every ask has the button that does it (#222)", () => {
  it("gives a 'mark the page' ask the page an agent note linked, not just an answer box", () => {
    const page = itemPageLink(
      { id: "i10", comments: [note("Started"), note(`Sketch is up: ${SKETCH}`), note("Waiting")] },
      [],
    );
    expect(page).toBe(SKETCH);
    expect(askButton(ask({}), page)).toEqual({ label: "Open the sketch", url: SKETCH });
  });

  it("prefers the item's sketch waiting on his marks", () => {
    const row = { item: { id: "i10" }, kind: "mockup", link: SKETCH };
    expect(itemPageLink({ id: "i10", comments: [] }, [row])).toBe(SKETCH);
    expect(itemPageLink({ id: "other", comments: [] }, [row])).toBeNull();
  });

  it("leaves reviews and plain choices to their own buttons", () => {
    expect(askButton(ask({ kind: "test" }), SKETCH)).toBeNull();
    expect(askButton(ask({ ask: "Keep 14 or 30 days?" }), SKETCH)).toBeNull();
    expect(askButton(ask({}), null)).toBeNull();
  });

  it("leads a Needs you card with the page it names", () => {
    expect(entryButton({ text: `Mark the sketch ${SKETCH}` })).toEqual({
      label: "Open the sketch",
      url: SKETCH,
    });
    expect(
      entryButton({ text: "Look at the page", links: [{ url: "https://example.com/p" }] }),
    ).toEqual({ label: "Open the page", url: "https://example.com/p" });
    expect(entryButton({ text: "Keep it?", links: [{ url: "https://example.com/p" }] })).toBeNull();
  });
});
