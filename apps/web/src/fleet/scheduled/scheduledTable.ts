import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";

/** Fleet fork: every machine's scheduled tasks as one table, grouped the way Rigo asks. */
export type GroupBy = "none" | "cadence" | "kind" | "repo" | "machine";

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  none: "No grouping",
  cadence: "One-time / recurring",
  kind: "Type",
  repo: "Repo",
  machine: "Machine",
};

export interface TaskRow {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly machine: string;
  readonly repo: string;
  readonly cadence: "Recurring" | "One-time" | "Webhook";
  readonly kind: string;
  readonly timeZone: string | undefined;
}

export interface MachineTasks {
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly timeZone: string | undefined;
}

function cadenceOf(task: ScheduledTask): TaskRow["cadence"] {
  if (task.schedule.type === "webhook") return "Webhook";
  return task.schedule.type === "once" ? "One-time" : "Recurring";
}

/**
 * The task's type: the skill or command its prompt starts with ("/my-setup:nightly-sync" is
 * "nightly-sync"), "Webhook" for webhook tasks, otherwise "Prompt".
 */
export function kindOf(task: ScheduledTask): string {
  const command = /^\s*\/([\w.:-]+)/.exec(task.prompt)?.[1];
  if (command) return command.split(":").pop() || command;
  return task.schedule.type === "webhook" ? "Webhook" : "Prompt";
}

export function taskRows(
  machines: ReadonlyArray<MachineTasks>,
  repoOf: (environmentId: EnvironmentId, projectId: string) => string | undefined,
): TaskRow[] {
  return machines.flatMap((machine) =>
    machine.tasks.map((task) => ({
      key: `${machine.environmentId}:${task.id}`,
      environmentId: machine.environmentId,
      task,
      machine: machine.machine,
      repo: repoOf(machine.environmentId, task.projectId) ?? "Unknown repo",
      cadence: cadenceOf(task),
      kind: kindOf(task),
      timeZone: machine.timeZone,
    })),
  );
}

const nextRun = (row: TaskRow) =>
  row.task.enabled && row.task.nextRunAt
    ? Date.parse(row.task.nextRunAt)
    : Number.POSITIVE_INFINITY;

/** Groups in name order; inside a group, the next to run first, paused tasks last. */
export function groupRows(
  rows: ReadonlyArray<TaskRow>,
  by: GroupBy,
): Array<{ readonly name: string; readonly rows: TaskRow[] }> {
  const sorted = rows.toSorted(
    (a, b) => nextRun(a) - nextRun(b) || a.task.title.localeCompare(b.task.title),
  );
  if (by === "none") return [{ name: "", rows: sorted }];
  const groups = new Map<string, TaskRow[]>();
  for (const row of sorted) {
    const name = by === "cadence" ? row.cadence : row[by];
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return [...groups.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, rows]) => ({ name, rows }));
}
