import { describe, expect, it } from "vite-plus/test";

import {
  appActionBlock,
  appActionLabel,
  appPaneTarget,
  loopbackPort,
  machineAppUrl,
} from "./appLinks";

describe("loopbackPort", () => {
  it("reads localhost and 127.0.0.1 ports, with protocol defaults", () => {
    expect(loopbackPort("http://localhost:3000/projects/1")).toBe(3000);
    expect(loopbackPort("http://127.0.0.1:5173")).toBe(5173);
    expect(loopbackPort("http://localhost/")).toBe(80);
    expect(loopbackPort("https://bb-igo.tail0392d7.ts.net:3000")).toBeNull();
    expect(loopbackPort(null)).toBeNull();
    expect(loopbackPort("not a url")).toBeNull();
  });
});

describe("machineAppUrl", () => {
  it("rewrites localhost to the machine's Tailscale name over https, keeping path and query", () => {
    expect(
      machineAppUrl(
        "http://localhost:3000/projects/2633090/home?tab=1#top",
        "https://bb-igo.tail0392d7.ts.net",
      ),
    ).toBe("https://bb-igo.tail0392d7.ts.net:3000/projects/2633090/home?tab=1#top");
  });

  it("uses plain http on a bare tailnet IP", () => {
    expect(machineAppUrl("http://127.0.0.1:5173/x", "http://100.88.1.2:3773")).toBe(
      "http://100.88.1.2:5173/x",
    );
  });

  it("has no answer when the machine's address can't carry the port", () => {
    expect(machineAppUrl("http://localhost:3000", null)).toBeNull();
    expect(machineAppUrl("http://localhost:3000", "https://relay.example.com")).toBeNull();
    expect(machineAppUrl("http://localhost:3000", "http://192.168.1.5:3773")).toBeNull();
  });

  it("leaves other addresses as they are", () => {
    expect(machineAppUrl("https://example.com/a", null)).toBe("https://example.com/a");
  });
});

describe("appPaneTarget", () => {
  const base = {
    url: "http://localhost:3000/projects/2633090/home",
    machine: "BB-Igo",
    connected: true,
    serverBrowser: true,
    machineBaseUrl: "https://bb-igo.tail0392d7.ts.net",
  };

  it("opens in the machine's own browser when it has one, so localhost means that machine", () => {
    expect(appPaneTarget(base)).toEqual({ kind: "machine-browser", url: base.url });
  });

  it("says the machine is offline instead of showing nothing", () => {
    expect(appPaneTarget({ ...base, connected: false })).toEqual({
      kind: "unreachable",
      reason: "BB-Igo is offline, so its localhost:3000 can't open here.",
    });
  });

  it("frames the machine's own address when it has no browser", () => {
    expect(appPaneTarget({ ...base, serverBrowser: false })).toEqual({
      kind: "frame",
      url: "https://bb-igo.tail0392d7.ts.net:3000/projects/2633090/home",
    });
  });

  it("says a port isn't exposed when no address reaches it", () => {
    const target = appPaneTarget({ ...base, serverBrowser: false, machineBaseUrl: null });
    expect(target.kind).toBe("unreachable");
    expect(target.kind === "unreachable" && target.reason).toMatch(
      /^Port 3000 on BB-Igo isn't exposed/,
    );
  });

  it("frames a non-local address as it is, even from an offline machine's chat", () => {
    expect(appPaneTarget({ ...base, url: "https://example.com/x", connected: false })).toEqual({
      kind: "frame",
      url: "https://example.com/x",
    });
  });
});

describe("appActionBlock", () => {
  it("names an offline machine first", () => {
    expect(appActionBlock({ machine: "BB-Igo", connected: false, canSend: false })).toBe(
      "Machine offline: BB-Igo isn't connected",
    );
  });

  it("says when the agent can't be reached, and nothing when Start can go", () => {
    expect(appActionBlock({ machine: "BB-Igo", connected: true, canSend: false })).toBe(
      "This chat's agent can't be reached from here",
    );
    expect(appActionBlock({ machine: "BB-Igo", connected: true, canSend: true })).toBeNull();
  });
});

describe("appActionLabel", () => {
  it("shows Starting… then Running", () => {
    expect(appActionLabel("start", "waiting")).toBe("Starting…");
    expect(appActionLabel("start", "done")).toBe("Running");
    expect(appActionLabel("stop", "done")).toBe("Stopped");
    expect(appActionLabel("start", "stalled")).toMatch(/says why in the chat/);
  });
});
