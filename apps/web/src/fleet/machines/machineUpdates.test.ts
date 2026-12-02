import { describe, expect, it } from "vite-plus/test";

import {
  appLine,
  inFlight,
  matchesEnvironment,
  readyToInstall,
  rulesLine,
  type UpdateMachine,
  type Updates,
} from "./machineUpdates";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const machine = (over: Partial<UpdateMachine> = {}): UpdateMachine => ({
  machine: "hp-igo",
  environmentId: "env-1",
  seenAt: "2026-12-02T11:59:00Z",
  ok: true,
  behind: 0,
  clientBehind: false,
  ...over,
});
const updates = (m: UpdateMachine, over: Partial<Updates> = {}): Updates => ({
  machines: { [m.machine]: m },
  ...over,
});

describe("rulesLine", () => {
  it("is current when nothing waits", () => {
    expect(rulesLine(updates(machine()), machine()).tone).toBe("ok");
  });
  it("counts changes waiting", () => {
    const m = machine({ behind: 2 });
    expect(rulesLine(updates(m), m).text).toMatch(/^2 new changes/);
  });
  it("shows updating while a request is unanswered", () => {
    const m = machine({ requestDone: "old" });
    expect(rulesLine(updates(m, { request: { id: "new", at: "" } }), m).text).toBe("Updating now…");
  });
});

describe("appLine", () => {
  it("offers install only on an idle machine", () => {
    const m = machine({ clientBehind: true });
    expect(appLine(updates(m), m, [], NOW).offer).toBe(true);
    expect(appLine(updates(m), m, [{ working: true }], NOW).offer).toBeUndefined();
    expect(appLine(updates(m), m, null, NOW).offer).toBeUndefined();
  });
  it("flags an install that went quiet", () => {
    const m = machine({ clientBehind: true });
    const u = updates(m, {
      install: { id: "i1", at: "2026-12-02T10:00:00Z", machines: ["hp-igo"] },
    });
    expect(appLine(u, m, [], NOW).tone).toBe("bad");
  });
});

describe("readyToInstall / inFlight", () => {
  it("skips asleep and busy machines", () => {
    const asleep = machine({ machine: "a", clientBehind: true, seenAt: "2026-12-01T00:00:00Z" });
    const idle = machine({ machine: "b", environmentId: "env-b", clientBehind: true });
    const u: Updates = { machines: { a: asleep, b: idle } };
    expect(readyToInstall(u, [], NOW).map((m) => m.machine)).toEqual(["b"]);
    expect(inFlight(u, NOW)).toBe(false);
  });
});

describe("matchesEnvironment", () => {
  it("prefers the id, else the name", () => {
    expect(matchesEnvironment(machine(), "env-1", "x")).toBe(true);
    expect(matchesEnvironment(machine({ environmentId: undefined }), "z", "HP-Igo")).toBe(true);
  });
});
