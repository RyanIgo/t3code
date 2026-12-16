import { describe, expect, it } from "vite-plus/test";

import { deployButtons } from "./deployButton";
import { parseItemsMeta } from "./workItems";

const buttons = (
  deploys: ReadonlyArray<Record<string, unknown>>,
  waiting: number,
  gate: Record<string, unknown> = {},
) => {
  const meta = parseItemsMeta({ deploys, deployGate: gate });
  return deployButtons({ deploys: meta.deploys, gate: meta.deployGate, waiting });
};
const running = { id: "d48", number: 48, status: "running" };

describe("what the Deploys view offers", () => {
  it("reads Deploy next, and can be pressed, while a deploy runs", () => {
    expect(buttons([running], 1)).toMatchObject({ kind: "next", canPress: true, reason: null });
  });

  it("says what goes next once it's queued", () => {
    const next = buttons([running, { id: "d49", number: 49, status: "queued" }], 1);
    expect(next).toMatchObject({ kind: "queued", open: { number: 48 }, queued: { number: 49 } });
  });

  it("a finished release with a machine still to install leaves Deploy alone", () => {
    const done = { ...running, status: "done", followUps: [{ machine: "BB-Igo" }] };
    expect(buttons([done], 1)).toMatchObject({ kind: "idle", canPress: true, reason: null });
  });

  it.each([
    [[], 0, {}, "Nothing has passed yet"],
    [[running], 0, {}, "Nothing else has passed yet"],
    [
      [{ ...running, status: "requested", urgency: "now" }],
      1,
      {},
      "Deploy #48 is asked for: it starts at the agent's next safe point",
    ],
  ] as const)("says why it can't be pressed (%#)", (deploys, waiting, gate, reason) => {
    expect(buttons(deploys, waiting, gate)).toMatchObject({ canPress: false, reason });
  });

  it("names what still needs his Pass; the press offers Deploy anyway", () => {
    const held = (unpassed: number[], blockers: number[] = []) =>
      buttons([], 0, { batch: "b1", batchNumber: 1, unpassed, blockers });
    expect(held([163])).toMatchObject({ canPress: true, reason: "#163 still needs your Pass" });
    expect(held([163, 164], [170]).reason).toBe("#163, #164 and #170 still need your Pass");
  });
});
