import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { changeWorkItems, freshWorkItems } from "./workItemsStore";

// #7: Won't do then Reopen. The tap shows at once, a refusal puts it back, and a read that left
// before the change can't paint the old status over it.
const item = (status: string, summary: Record<string, unknown>) => ({
  id: "a",
  number: 1,
  type: "bug",
  title: "t",
  status,
  updatedAt: "2026-12-08T10:00:00Z",
  comments: [],
  summary,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("changeWorkItems", () => {
  it("moves the item before the hub answers, then takes the hub's answer", async () => {
    const thread = "t-optimistic";
    let hub = { items: [item("test", { move: "you" })] };
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Promise<Response>((resolve) => (answer = resolve))
          : Promise.resolve(json(hub)),
      ),
    );
    await freshWorkItems(thread);
    const sent = changeWorkItems(thread, {
      op: "status",
      item: "a",
      status: "done",
      outcome: "wontdo",
      reason: "Not needed",
    });
    // Before the hub answers, the store already shows it closed as Won't do.
    const seen = await vi.waitFor(async () => {
      const stale = await freshWorkItems(thread);
      return stale.items[0]!.summary;
    });
    // A read that answered while the change was out must not undo it.
    expect(seen).toMatchObject({ move: "done", wontDo: "Not needed" });
    hub = { items: [item("done", { move: "done", wontDo: "Not needed" })] };
    answer(json({ item: { id: "a", number: 1 } }));
    await sent;
    expect((await freshWorkItems(thread)).items[0]!.summary.wontDo).toBe("Not needed");
  });

  it("puts the item back when the hub refuses, and says why", async () => {
    const thread = "t-refused";
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        Promise.resolve(
          init?.method === "POST"
            ? json({ error: "Say why it won't be done." }, 400)
            : json({ items: [item("test", { move: "you" })] }),
        ),
      ),
    );
    await freshWorkItems(thread);
    await expect(
      changeWorkItems(thread, { op: "status", item: "a", status: "done", outcome: "wontdo" }),
    ).rejects.toThrow("Say why it won't be done.");
    const { items } = await freshWorkItems(thread);
    expect(items[0]).toMatchObject({ status: "test" });
    expect(items[0]!.summary.move).toBe("you");
  });
});
