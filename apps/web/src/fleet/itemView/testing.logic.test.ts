import { describe, expect, it } from "vite-plus/test";

import { parseWorkItems, type WorkItem } from "../workItems/workItems";
import { waitingAsks, waitingKicker } from "../ticketView/waiting.logic";
import { itemLines, itemThread } from "./itemScreen.logic";
import { itemTesting, reviewPictures, testingLine } from "./testing.logic";

const at = (hour: number) => `2026-12-25T${String(hour).padStart(2, "0")}:00:00.000Z`;
const item = (over: Record<string, unknown> = {}): WorkItem =>
  parseWorkItems({
    items: [
      {
        id: "i1",
        number: 214,
        type: "feature",
        title: "Testing you can follow",
        status: "agent",
        summary: { move: "agent" },
        comments: [],
        ...over,
      },
    ],
  })[0]!;
const proof = (id: string, hour: number, level: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "proof",
  by: "agent",
  at: at(hour),
  level,
  text: `${level} proof`,
  ...over,
});
const card = {
  id: "t1",
  kind: "test",
  by: "agent",
  at: at(12),
  text: "The Testing section\n1. Open #214",
  preview: "https://preview.example/items/214",
};

describe("itemTesting (#214)", () => {
  it("lists what the agents proved by rung, with results and pictures", () => {
    const testing = itemTesting(
      item({
        comments: [
          proof("p2", 11, "e2e", { images: ["0123456789abcdef01234567.png"] }),
          proof("p1", 10, "code", { result: "vp test run: 8 passed", build: "a1b2c3d" }),
          proof("p3", 9, "e2e", { withdrawnAt: at(9) }),
        ],
      }),
    );
    expect(testing.proofs.map((p) => [p.rung, p.id])).toEqual([
      ["code", "p1"],
      ["e2e", "p2"],
    ]);
    expect(testing.proofs[0]).toMatchObject({ result: "vp test run: 8 passed", build: "a1b2c3d" });
    expect(testing.proofs[1]!.images).toEqual(["0123456789abcdef01234567.png"]);
    expect(testingLine(testing)).toBe("Agents proved: 1 code test run, 1 end-to-end run");
  });

  it("counts a plumbing item's agent check, with the auditor's word, and nothing is his", () => {
    const testing = itemTesting(
      item({
        kind: "plumbing",
        check: {
          what: "the wake names the helper",
          result: "vp test run: ok",
          build: "abc1234",
          at: at(10),
          audit: { outcome: "confirmed", text: "holds" },
        },
      }),
    );
    expect(testing.proofs).toMatchObject([
      { rung: "check", text: "the wake names the helper", audit: "Auditor confirmed: holds" },
    ]);
    expect(testing.yours).toMatch(/^Nothing for you: there's nothing to see/);
  });

  it("an open card is his review, with its screen; a Needs changes says the agent is fixing it", () => {
    const waiting = itemTesting(item({ status: "test", comments: [card] }));
    expect(waiting.review).toEqual([
      {
        id: "t1",
        title: "The Testing section",
        judge: null,
        preview: "https://preview.example/items/214",
      },
    ]);
    expect(testingLine(waiting)).toBe("Agents: nothing yet · Yours: 1 review");
    const failed = itemTesting(
      item({
        comments: [
          card,
          {
            id: "r1",
            kind: "result",
            by: "Rigo",
            at: at(13),
            testId: "t1",
            outcome: "fail",
            text: "Fail. Too tall",
          },
        ],
      }),
    );
    expect(failed.review).toEqual([]);
    expect(failed.reviewed).toEqual([
      { id: "r1", at: at(13), outcome: "fail", title: "The Testing section" },
    ]);
    expect(failed.yours).toMatch(/^You asked for changes/);
  });

  it("keeps proofs out of the thread when the Testing section shows them", () => {
    const withProof = item({ comments: [proof("p1", 10, "code")] });
    expect(itemThread(withProof)).toEqual([]);
  });

  it("names a waiting card his review in the item's Next line and its kicker", () => {
    const waiting = item({ status: "test", summary: { move: "you" }, comments: [card] });
    const asks = waitingAsks({
      items: [waiting],
      asks: null,
      needs: [],
      ticket: null,
      now: new Date(at(14)),
    });
    expect(itemLines(waiting, asks).next).toBe("You: review it below.");
    expect(waitingKicker(asks[0]!)).toMatch(/^Waiting on you · your review/);
  });

  it("a review shows the agent's latest end-to-end pictures and leads with what he judges (#217)", () => {
    const shot = (id: string, images: string[], level = "e2e") => ({
      id,
      kind: "proof",
      level,
      by: "agent",
      at: "2026-12-26T10:00:00.000Z",
      text: `walked ${id}`,
      images,
    });
    const judged = { ...card, judge: "Whether the restored county reads clearly" };
    const withProofs = item({
      comments: [shot("p1", ["a.png"]), shot("p2", ["b.png"], "code"), shot("p3", []), judged],
    });
    expect(reviewPictures(withProofs)).toEqual({ text: "walked p1", images: ["a.png"] });
    expect(itemTesting(withProofs).review[0]?.judge).toBe(
      "Whether the restored county reads clearly",
    );
    expect(reviewPictures(item({ comments: [card] }))).toBeNull();
  });
});
