import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { postHub } from "./hubPost";
import { HUB_UNREACHABLE, readOnlyBanner, saveRefusedAt } from "./hubStoreState";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("postHub (#99)", () => {
  it("sends JSON and returns the hub's answer", async () => {
    const fetch = vi.fn(() => Promise.resolve(json({ ok: true })));
    vi.stubGlobal("fetch", fetch);
    await expect(postHub("/fleet/snooze", { until: null })).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith(
      "/fleet/snooze",
      expect.objectContaining({ method: "POST", body: '{"until":null}' }),
    );
  });

  it("throws with the hub's own reason, else its status", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(json({ error: "Only Rigo snoozes." }, 403)));
    await expect(postHub("/fleet/snooze", {})).rejects.toThrow("Only Rigo snoozes.");
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("nope", { status: 502 })));
    await expect(postHub("/fleet/snooze")).rejects.toThrow("The hub answered 502");
  });
});

describe("postHub while the hub is read-only", () => {
  it("keeps the hub's words for a refused save and shows the banner until a save works", async () => {
    vi.stubGlobal("fetch", (path: string) =>
      Promise.resolve(
        path === "/fleet/status" ? json({ at: "x" }) : json({ error: HUB_UNREACHABLE }, 503),
      ),
    );
    await expect(postHub("/fleet/snooze", {})).rejects.toThrow(HUB_UNREACHABLE);
    const shown = readOnlyBanner({
      forced: false,
      state: null,
      lastOkAt: null,
      refusedAt: saveRefusedAt(),
      fallbackAt: "2026-12-15T10:00:00Z",
    });
    expect(shown).not.toBeNull();
    vi.stubGlobal("fetch", () => Promise.resolve(json({ ok: true })));
    await postHub("/fleet/snooze", {});
    expect(saveRefusedAt()).toBeNull();
  });
});
