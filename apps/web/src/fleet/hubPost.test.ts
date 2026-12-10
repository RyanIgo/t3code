import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { postHub } from "./hubPost";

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
