import { describe, expect, it } from "vite-plus/test";

import { fleetPreviewRedirectTarget } from "./fleetPreviewRedirect.logic";

const hosted = "https://preview.example.ts.net:8740";

describe("fleetPreviewRedirectTarget", () => {
  it("sends a page opened at localhost to the hosted address, keeping the path", () => {
    expect(fleetPreviewRedirectTarget("localhost:5740", "/hub/repos?x=1", "document", hosted)).toBe(
      "https://preview.example.ts.net:8740/hub/repos?x=1",
    );
    expect(fleetPreviewRedirectTarget("127.0.0.1:5740", "/", "document", hosted)).toBe(
      "https://preview.example.ts.net:8740/",
    );
  });

  it("leaves the hosted address, scripts and setups without a hosted URL alone", () => {
    expect(
      fleetPreviewRedirectTarget("preview.example.ts.net:8740", "/hub/repos", "document", hosted),
    ).toBeUndefined();
    expect(
      fleetPreviewRedirectTarget("localhost:5740", "/src/main.tsx", "script", hosted),
    ).toBeUndefined();
    expect(
      fleetPreviewRedirectTarget("localhost:5740", "/", "document", undefined),
    ).toBeUndefined();
  });
});
