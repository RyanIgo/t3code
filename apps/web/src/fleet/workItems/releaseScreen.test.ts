import { describe, expect, it } from "vite-plus/test";

import { parseItemsMeta } from "./workItems";
import {
  deploysHref,
  holdsReleases,
  releaseChatOf,
  releaseLine,
  releaseMachines,
} from "./releaseScreen";

const NOW = new Date("2026-12-29T23:00:00.000Z");
const meta = (body: Record<string, unknown>) => parseItemsMeta(body);
const done = {
  id: "d105",
  number: 105,
  status: "done",
  requestedAt: "2026-12-29T12:00:00.000Z",
  finishedAt: "2026-12-29T12:30:00.000Z",
  requestBatch: "b105",
};
const batch105 = { id: "b105", number: 105, status: "used", items: [239], deploy: "d105" };
const next = (items: number[]) => ({
  number: 106,
  items,
  later: [],
  out: [],
  earlier: [],
  blocked: [],
  older: [],
});

describe("releaseLine", () => {
  it("shows the deploy going with its step and what goes next", () => {
    const line = releaseLine(
      meta({
        batches: [batch105, { id: "b106", number: 106, status: "approved", items: [240] }],
        deploys: [
          {
            ...done,
            status: "running",
            finishedAt: null,
            steps: [{ at: "2026-12-29T12:10:00.000Z", text: "Hub deployed" }],
          },
          {
            id: "d106",
            number: 106,
            status: "queued",
            requestedAt: "2026-12-29T12:20:00.000Z",
            requestBatch: "b106",
          },
        ],
      }),
      NOW,
    );
    expect(line).toBe("Release 105 deploying · Hub deployed · Release 106 goes next");
  });

  it("names the next release and how many items are ready", () => {
    expect(
      releaseLine(
        meta({ batches: [batch105], deploys: [done], nextRelease: next([240, 241]) }),
        NOW,
      ),
    ).toBe("Next: Release 106 · 2 ready to deploy");
  });

  it("says the last release and that nothing waits", () => {
    expect(releaseLine(meta({ batches: [batch105], deploys: [done] }), NOW)).toMatch(
      /^Release 105 live .+ · nothing waiting$/,
    );
    expect(releaseLine(meta({}), NOW)).toBe("No releases yet · nothing waiting");
  });
});

describe("releaseChatOf", () => {
  const quiet = { threadId: "maint", meta: meta({}) };
  const dev = { threadId: "dev", meta: meta({ batches: [batch105], deploys: [done] }) };
  it("picks the chat that holds the repo's releases, never a chat without any", () => {
    expect(holdsReleases(quiet.meta)).toBe(false);
    expect(releaseChatOf([quiet, dev])?.threadId).toBe("dev");
    expect(releaseChatOf([quiet])).toBeNull();
  });
  it("prefers the chat deploying now, then the one with work waiting", () => {
    const waiting = { threadId: "dev2", meta: meta({ nextRelease: next([240]) }) };
    expect(releaseChatOf([dev, waiting])?.threadId).toBe("dev2");
    const going = {
      threadId: "dev3",
      meta: meta({ deploys: [{ ...done, id: "d9", status: "running", finishedAt: null }] }),
    };
    expect(releaseChatOf([dev, waiting, going])?.threadId).toBe("dev3");
  });
});

describe("deploysHref", () => {
  it("opens the chat's Work Items on Deploys, or the hub's page with no machine", () => {
    expect(deploysHref("t1", "env1")).toBe("/env1/t1?items&panel=deploys");
    expect(deploysHref("t1", null)).toBe("/hub/items?thread=t1&panel=deploys");
  });
});

describe("releaseMachines", () => {
  it("reads online from the sidebar, not the updater's last report", () => {
    const updates = {
      machines: {
        zbook: { machine: "zbook-host", environmentId: "env-z", seenAt: "2026-12-01T00:00:00Z" },
        envy: {
          machine: "ENVY",
          seenAt: "2026-12-01T00:00:00Z",
          clientBehind: true,
        },
      },
    };
    expect(
      releaseMachines(
        [
          { environmentId: "env-z", label: "ZBook", connected: true },
          { environmentId: "env-e", label: "ENVY", connected: true },
          { environmentId: "env-m", label: "Mac mini", connected: false },
        ],
        updates,
      ),
    ).toEqual([
      { machine: "ZBook", tone: "ok", text: "Current" },
      { machine: "ENVY", tone: "behind", text: "New version ready" },
      { machine: "Mac mini", tone: "off", text: "Offline" },
    ]);
  });
});
