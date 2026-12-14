import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  changeWorkItems,
  freshWorkItems,
  retryWorkItems,
  setQuietRefresh,
  WRITE_TIMEOUT_MESSAGE,
  WRITE_TIMEOUT_MS,
  workItemsStatus,
} from "./workItemsStore";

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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

// #94: a change the hub never answers gives up after 15 s and puts the item back, so Pass/Fail
// and Deploy don't stay grey; a read that fails says why instead of loading forever.
describe("hub that doesn't answer (#94)", () => {
  it("gives up a change after 15 s, puts the item back and says so", async () => {
    const thread = "t-hung";
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Promise<Response>((_resolve, reject) =>
              init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
            )
          : Promise.resolve(json({ items: [item("test", { move: "you" })] })),
      ),
    );
    await freshWorkItems(thread);
    vi.useFakeTimers();
    const sent = changeWorkItems(thread, {
      op: "status",
      item: "a",
      status: "done",
      outcome: "wontdo",
      reason: "x",
    });
    const outcome = sent.then(
      () => "answered",
      (error: Error) => error.message,
    );
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    expect(await outcome).toBe(WRITE_TIMEOUT_MESSAGE);
    vi.useRealTimers();
    const { items } = await freshWorkItems(thread);
    expect(items[0]).toMatchObject({ status: "test" });
  });

  it("records a failed read's status and keeps when it last worked", async () => {
    const thread = "t-500";
    let ok = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(ok ? json({ items: [] }) : json({ error: "boom" }, 500))),
    );
    await freshWorkItems(thread);
    const before = workItemsStatus(thread);
    expect(before).toMatchObject({ loaded: true, error: null });
    ok = false;
    await freshWorkItems(thread);
    expect(workItemsStatus(thread)).toMatchObject({
      loaded: true,
      error: "500",
      lastOkAt: before.lastOkAt,
    });
  });

  it("says a first read failed instead of staying unloaded and quiet", async () => {
    const thread = "t-401";
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("no", { status: 401 }))),
    );
    await freshWorkItems(thread);
    expect(workItemsStatus(thread)).toEqual({ loaded: false, error: "401", lastOkAt: null });
  });

  it("calls an HTML answer a bad answer", async () => {
    const thread = "t-html";
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response("<html>", { headers: { "content-type": "text/html" } })),
      ),
    );
    await freshWorkItems(thread);
    expect(workItemsStatus(thread).error).toBe("bad answer");
  });
});

// The list's red "Couldn't refresh (unreachable)" flashed all the time: every poll and hub event
// started its own 1 MB read, they stacked up, and one that timed out behind the others read as
// unreachable while the next one worked.
describe("quiet refresh", () => {
  it("joins the read on its way instead of starting another", async () => {
    const thread = "t-quiet-join";
    setQuietRefresh(thread, true);
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    const first = retryWorkItems(thread);
    const later = retryWorkItems(thread);
    const another = retryWorkItems(thread);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    answer(json({ items: [item("test", { move: "you" })] }));
    await first;
    // The callers that came while it was out get one more read between them, not one each.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    answer(json({ items: [item("test", { move: "you" })] }));
    await Promise.all([later, another]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("counts misses in a row, calls a timeout timed out, and clears on a good read", async () => {
    const thread = "t-quiet-misses";
    setQuietRefresh(thread, true);
    let fail: Error | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        fail ? Promise.reject(fail) : Promise.resolve(json({ items: [item("test", {})] })),
      ),
    );
    await freshWorkItems(thread);
    fail = new DOMException("signal timed out", "TimeoutError");
    await freshWorkItems(thread);
    expect(workItemsStatus(thread)).toMatchObject({ error: "timed out", misses: 1 });
    fail = new TypeError("Failed to fetch");
    await freshWorkItems(thread);
    expect(workItemsStatus(thread)).toMatchObject({ error: "unreachable", misses: 2 });
    fail = null;
    await freshWorkItems(thread);
    expect(workItemsStatus(thread)).toMatchObject({ error: null, misses: 0 });
  });

  it("leaves the store as it was with the flag off", async () => {
    const thread = "t-quiet-off";
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await freshWorkItems(thread);
    expect(workItemsStatus(thread)).toEqual({
      loaded: false,
      error: "unreachable",
      lastOkAt: null,
    });
  });
});
