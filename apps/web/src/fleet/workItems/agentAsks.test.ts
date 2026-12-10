// #90: the pinned Agent asks entry on a chat's Work Items.
import { describe, expect, it } from "vite-plus/test";

import { itemLabel, needContext } from "../needs/needsData";
import { agentAsksLine, openAgentAsks, parseItemsMeta, parseWorkItems } from "./workItems";

const question = (over: Record<string, unknown>) => ({
  id: "q1",
  kind: "question",
  by: "agent",
  at: "2026-12-10T10:00:00.000Z",
  text: "Push to production?",
  images: [],
  options: ["Push now", "Wait"],
  answer: null,
  ...over,
});
const asksBody = (comments: ReadonlyArray<Record<string, unknown>>) => ({
  items: [],
  asks: {
    id: "asks",
    number: 0,
    general: true,
    type: "feature",
    title: "Agent asks",
    status: "agent",
    comments,
    summary: { questions: 1, needsYou: true },
  },
});

describe("#90: Agent asks on the web", () => {
  it("reads the entry from the hub apart from the items", () => {
    const body = asksBody([question({})]);
    expect(parseWorkItems(body)).toEqual([]);
    const { asks } = parseItemsMeta(body);
    expect(asks).toMatchObject({ id: "asks", general: true, title: "Agent asks" });
    expect(parseItemsMeta({ items: [] }).asks).toBeNull();
  });

  it("counts only what waits on Rigo: not answered, withdrawn or with the dev thread", () => {
    const { asks } = parseItemsMeta(
      asksBody([
        question({ id: "open" }),
        question({ id: "skipped", skipped: { at: "x", by: "Rigo" } }),
        question({ id: "answered", answer: { text: "Wait", by: "Rigo" } }),
        question({ id: "withdrawn", withdrawnAt: "2026-12-10T10:05:00.000Z" }),
        question({ id: "helper", routed: "helper-1" }),
      ]),
    );
    expect(openAgentAsks(asks).map((c) => c.id)).toEqual(["open", "skipped"]);
    expect(openAgentAsks(asks)[1]?.skipped).toBe(true);
    expect(agentAsksLine(asks)).toBe("2 questions for you");
  });

  it("the row's line when nothing is open", () => {
    expect(agentAsksLine(null)).toBe("Questions not about one item");
    const { asks } = parseItemsMeta(asksBody([question({ routed: "helper-1" })]));
    expect(agentAsksLine(asks)).toBe("1 with the dev thread");
  });

  it("Needs you names it 'Agent asks', not '#0'", () => {
    expect(itemLabel({ number: 0, title: "Agent asks" })).toBe("Agent asks");
    expect(itemLabel({ number: 12, title: "Fix the header" })).toBe("#12 Fix the header");
    expect(needContext({ app: "Dev platform", item: { number: 0, title: "Agent asks" } })).toBe(
      "Dev platform › Agent asks",
    );
  });
});
