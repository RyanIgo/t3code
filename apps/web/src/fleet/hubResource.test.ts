import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { hubQueryClient } from "./hubQueryClient";
import { createHubResource } from "./hubResource";
import { forceHubFewerCalls } from "./hubRealtime";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  hubQueryClient.clear();
});

// Both stores answer the same: the hand-written one (whoami's, `legacy`) and the shared cache.
const PATHS = [
  { name: "hand-written store", legacy: true },
  { name: "shared cache", legacy: false },
] as const;

describe.each(PATHS)("createHubResource on the $name", ({ legacy }) => {
  // #94: a hub read that fails is an error the view can show, not a quiet "not loaded".
  describe("createHubResource status (#94)", () => {
    it("records an error status and keeps the last good read's time", async () => {
      let answer = json({ n: 1 });
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(answer)),
      );
      const resource = createHubResource(
        "/fleet/x",
        (body) => body as { n: number } | null,
        null,
        undefined,
        { legacy },
      );
      await resource.refresh();
      const ok = resource.readStatus();
      expect(ok).toMatchObject({ loaded: true, error: null });
      answer = json({ error: "boom" }, 500);
      await resource.refresh();
      expect(resource.current()).toEqual({ n: 1 });
      expect(resource.readStatus()).toEqual({ loaded: true, error: "500", lastOkAt: ok.lastOkAt });
    });

    it("treats an answer that doesn't decode as a failure and keeps the old value", async () => {
      let answer = json({ ok: true });
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(answer)),
      );
      const resource = createHubResource(
        "/fleet/y",
        (body) => ((body as { ok?: boolean }).ok === true ? "good" : null),
        null,
        undefined,
        { invalid: (value) => value === null, legacy },
      );
      await resource.refresh();
      expect(resource.current()).toBe("good");
      answer = json({ nope: 1 });
      await resource.refresh();
      expect(resource.current()).toBe("good");
      expect(resource.readStatus().error).toBe("bad answer");
    });
  });

  // #94: whoami's owner check re-reads on a timer, so a failed first read recovers without a reload.
  describe("periodic refresh (#94)", () => {
    it("re-reads on its timer while refreshWhen allows, so a failed read recovers", async () => {
      vi.useFakeTimers();
      vi.stubGlobal("document", {
        visibilityState: "visible",
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      });
      let answer = () => json({ error: "down" }, 503);
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(answer())),
      );
      let allowed = true;
      const resource = createHubResource(
        "/fleet/whoami-test",
        (body) => body as unknown,
        null,
        60_000,
        {
          refreshWhen: () => allowed,
          legacy,
        },
      );
      const stop = resource.subscribe(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(resource.readStatus().error).toBe("503");
      answer = () => json({ owner: true });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(resource.current()).toEqual({ owner: true });
      expect(resource.readStatus().error).toBeNull();
      allowed = false;
      answer = () => json({ owner: false });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(resource.current()).toEqual({ owner: true });
      stop();
    });
  });
});

describe("the hand-written store's poll", () => {
  it("stops when the last reader leaves, and starts again with a read", async () => {
    forceHubFewerCalls(true);
    vi.useFakeTimers();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    const fetchMock = vi.fn(() => Promise.resolve(json({ n: 1 })));
    vi.stubGlobal("fetch", fetchMock);
    const resource = createHubResource("/fleet/poll-test", (body) => body, null, 1_000, {
      legacy: true,
    });
    const stop = resource.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const again = resource.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    again();
    forceHubFewerCalls(null);
  });
});
