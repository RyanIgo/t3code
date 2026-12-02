import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { groupRows, kindOf, taskRows } from "./scheduledTable";

const task = (over: Record<string, unknown>) =>
  ({
    id: "t",
    title: "Task",
    prompt: "do it",
    enabled: true,
    projectId: "p1",
    schedule: { type: "fixed", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
    nextRunAt: "2026-12-03T12:30:00Z",
    ...over,
  }) as unknown as ScheduledTask;

const env = (id: string) => id as EnvironmentId;

describe("scheduled tasks table", () => {
  it("names a task's type by the skill its prompt starts with", () => {
    expect(kindOf(task({ prompt: "/my-setup:nightly-sync HP-Igo" }))).toBe("nightly-sync");
    expect(kindOf(task({ prompt: "Check the build" }))).toBe("Prompt");
    expect(kindOf(task({ schedule: { type: "webhook" } }))).toBe("Webhook");
  });

  it("groups across machines by repo, next run first and paused last", () => {
    const rows = taskRows(
      [
        {
          environmentId: env("a"),
          machine: "hp-igo",
          timeZone: undefined,
          tasks: [
            task({ id: "1", title: "Late", nextRunAt: "2026-12-04T00:00:00Z" }),
            task({ id: "2", title: "Paused", enabled: false }),
          ],
        },
        {
          environmentId: env("b"),
          machine: "BB-Igo",
          timeZone: undefined,
          tasks: [task({ id: "3", title: "Soon", projectId: "p2", schedule: { type: "once" } })],
        },
      ],
      (_environment, projectId) => (projectId === "p1" ? "claude-setup" : "precon"),
    );
    expect(groupRows(rows, "repo").map((g) => [g.name, g.rows.map((r) => r.task.title)])).toEqual([
      ["claude-setup", ["Late", "Paused"]],
      ["precon", ["Soon"]],
    ]);
    expect(groupRows(rows, "cadence").map((g) => g.name)).toEqual(["One-time", "Recurring"]);
    expect(groupRows(rows, "none")[0]!.rows.map((r) => r.machine)).toEqual([
      "BB-Igo",
      "hp-igo",
      "hp-igo",
    ]);
  });
});
