import { describe, expect, it } from "vite-plus/test";

import { changeItems, emptyItems, openChatAsks } from "./workItems.mjs";

// A chat keeps its 20 newest asks, but an ask still waiting on Rigo is never dropped.
const DEV = "dev-thread-0001";
const at = (minute) => `2026-12-28T17:${String(minute).padStart(2, "0")}:00.000Z`;
const on = { keepOpenAsks: true };

function run(state, body, minute, role, hubFlags = on) {
  return changeItems(state, body, {
    at: at(minute),
    by: role === "rigo" ? "Rigo" : "agent",
    id: `x${minute}`,
    actor: role === "rigo" ? null : DEV,
    owner: DEV,
    role,
    repo: "cfevans/t3code",
    proof: { error: "no health page", unchecked: true },
    hubFlags,
  });
}

const answered = (count, from) =>
  Array.from({ length: count }, (_, index) => ({
    id: `old-${from + index}`,
    text: `Answered ${from + index}?`,
    at: at(2),
    answeredAt: at(3),
    answer: "yes",
  }));

/** An open Allow ask (mark #1 live), the oldest entry on the chat's list. */
function withOpenAllow() {
  let { state } = run(emptyItems(), { op: "create", title: "Remove the link" }, 0, "rigo");
  state.record = "T3 Code|dev";
  const result = run(state, { op: "flag", item: 1, live: "b9e8673", why: "Shipped." }, 1, "dev");
  expect(result.pending.answeredAt).toBeNull();
  return { state: result.state, allow: result.pending };
}

describe("asks waiting on Rigo stay on his list (#238)", () => {
  it("keeps an open Allow ask when 20 newer answered asks and a new chat question arrive", () => {
    const { state: start, allow } = withOpenAllow();
    start.chatAsks.push(...answered(20, 0));
    const { state } = run(start, { op: "chat-asks", questions: ["Pick a colour?"] }, 4, "dev");
    expect(state.chatAsks).toHaveLength(20);
    expect(openChatAsks(state).map((ask) => ask.id)).toEqual([allow.id, "x4-0"]);
    expect(state.chatAsks.some((ask) => ask.id === "old-0")).toBe(false);
  });

  it("keeps an older open question when a new Allow ask arrives on a full list", () => {
    let { state } = run(emptyItems(), { op: "create", title: "Remove the link" }, 0, "rigo");
    state.record = "T3 Code|dev";
    state.chatAsks = [
      { id: "open-0", text: "Ship it?", at: at(1), answeredAt: null },
      ...answered(19, 0),
    ];
    const result = run(state, { op: "flag", item: 1, live: "b9e8673", why: "Shipped." }, 5, "dev");
    expect(result.state.chatAsks).toHaveLength(20);
    expect(openChatAsks(result.state).map((ask) => ask.id)).toEqual(["open-0", result.pending.id]);
  });

  it("drops nothing open, even past 20", () => {
    const { state: start } = withOpenAllow();
    start.chatAsks.push(
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `q-${index}`,
        text: `Open ${index}?`,
        at: at(2),
        answeredAt: null,
      })),
    );
    const { state } = run(start, { op: "chat-asks", questions: ["One more?"] }, 4, "dev");
    expect(openChatAsks(state)).toHaveLength(22);
  });

  it("with the flag off, the list keeps the 20 newest as before", () => {
    const { state: start, allow } = withOpenAllow();
    start.chatAsks.push(...answered(20, 0));
    const { state } = run(start, { op: "chat-asks", questions: ["Pick a colour?"] }, 4, "dev", {});
    expect(state.chatAsks.some((ask) => ask.id === allow.id)).toBe(false);
  });
});
