import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { hubQueryClient } from "./hubQueryClient";
import { createHubResource } from "./hubResource";
import { whoamiRead } from "./onHub";

// The shared cache's flag at the Me stage on a live build: on only for hub owners.
vi.mock("./releaseFlagStage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./releaseFlagStage")>()),
  RELEASE_FLAGS: new Map([["b72269624f83", { stage: "me", what: "", item: null }]]),
}));

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  hubQueryClient.clear();
});

describe("the Me-stage path choice", () => {
  it("moves a view read before the owner check onto the shared cache once it says owner", async () => {
    vi.stubEnv("DEV", false);
    let needsAnswer = { n: 1 };
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) =>
        Promise.resolve(path === "/fleet/whoami" ? json({ owner: true }) : json(needsAnswer)),
      ),
    );
    const needs = createHubResource("/fleet/needs", (body) => body, null, undefined, {
      live: true,
    });
    const seen = vi.fn();
    const stop = needs.subscribe(seen);
    await vi.waitFor(() => expect(needs.current()).toEqual({ n: 1 }));
    expect(hubQueryClient.getQueryData(["hub", "needs"])).toBeUndefined();

    needsAnswer = { n: 2 };
    await whoamiRead.refresh();
    expect(needs.current()).toEqual({ n: 1 });
    await vi.waitFor(() => expect(hubQueryClient.getQueryData(["hub", "needs"])).toEqual({ n: 2 }));
    expect(needs.current()).toEqual({ n: 2 });
    expect(seen).toHaveBeenCalled();
    stop();
  });
});
