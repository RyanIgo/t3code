import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import type { ComponentType } from "react";
import { useLocale, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { useProjects } from "../../state/entities";
import { scheduleLabel } from "../../components/settings/scheduledTasksSettings.logic";
import {
  GROUP_BY_LABELS,
  type GroupBy,
  groupRows,
  type MachineTasks,
  taskRows,
} from "./scheduledTable";
import { setScheduledView, useScheduledView } from "./scheduledView";
import { useLeftHalfMore } from "../leftHalf";

const STATUS_CLASS: Record<string, string> = { failed: "font-medium text-destructive" };

/** Fleet fork: List / Table switch and the table's grouping, beside "New task". */
export function ScheduledViewControls() {
  const view = useScheduledView();
  return (
    <span className="flex items-center gap-2 text-xs">
      {view.mode === "table" ? (
        <label className="flex items-center gap-1 text-muted-foreground">
          Group by
          <select
            className="rounded border bg-background px-1 py-0.5 text-foreground"
            value={view.groupBy}
            onChange={(event) => setScheduledView({ groupBy: event.target.value as GroupBy })}
          >
            {Object.entries(GROUP_BY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <span className="flex overflow-hidden rounded border">
        {(["table", "list"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={view.mode === mode}
            onClick={() => setScheduledView({ mode })}
            className={`px-2 py-0.5 ${view.mode === mode ? "bg-accent text-foreground" : "text-muted-foreground"}`}
          >
            {mode === "table" ? "Table" : "List"}
          </button>
        ))}
      </span>
    </span>
  );
}

/** Fleet fork: every machine's scheduled tasks in one table; a row opens its editor. */
export function ScheduledTasksTable(props: {
  readonly machines: ReadonlyArray<MachineTasks>;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
  /** The settings page's own "in 3 h" label, passed in to keep the imports one-way. */
  readonly RelativeLabel: ComponentType<{ value: string | null }>;
}) {
  const { RelativeLabel } = props;
  const view = useScheduledView();
  // In half a window the task column gives way (its text truncates) so the run columns stay in view.
  const fit = useLeftHalfMore();
  const cell = fit ? "px-3 py-1.5" : "whitespace-nowrap px-3 py-1.5";
  const projects = useProjects();
  const messages = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const rows = taskRows(
    props.machines,
    (environmentId, projectId) =>
      projects.find((p) => p.environmentId === environmentId && p.id === projectId)?.title,
  );
  const groups = groupRows(rows, view.groupBy);
  const hide = (column: GroupBy) => view.groupBy === column;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-xs">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            <th className="px-3 py-1.5 font-normal">Task</th>
            {hide("machine") ? null : <th className="px-3 py-1.5 font-normal">Machine</th>}
            {hide("repo") ? null : <th className="px-3 py-1.5 font-normal">Repo</th>}
            {hide("kind") ? null : <th className="px-3 py-1.5 font-normal">Type</th>}
            <th className="px-3 py-1.5 font-normal">Schedule</th>
            <th className="px-3 py-1.5 font-normal">Next run</th>
            <th className="px-3 py-1.5 font-normal">Last run</th>
          </tr>
        </thead>
        {groups.map((group, index) => (
          <tbody key={group.name || "all"}>
            {group.name ? (
              <tr className={index === 0 ? "border-t" : "border-t-4 border-t-border"}>
                <td colSpan={7} className="bg-muted/70 px-3 py-2">
                  <span className="border-l-2 border-primary pl-2 font-semibold text-sm">
                    {group.name}
                  </span>
                  <span className="ml-2 rounded-full bg-background px-1.5 py-0.5 text-muted-foreground tabular-nums">
                    {group.rows.length}
                  </span>
                </td>
              </tr>
            ) : null}
            {group.rows.map((row) => (
              <tr
                key={row.key}
                onClick={() => props.onEdit(row.environmentId, row.task)}
                className={`cursor-pointer border-t hover:bg-accent/50 ${row.task.enabled ? "" : "text-muted-foreground"}`}
              >
                <td
                  className={fit ? "w-full max-w-0 min-w-32 px-3 py-1.5" : "max-w-md px-3 py-1.5"}
                >
                  <div className="truncate font-medium">{row.task.title}</div>
                  <div className="truncate text-muted-foreground">{row.task.prompt}</div>
                </td>
                {hide("machine") ? null : <td className={cell}>{row.machine}</td>}
                {hide("repo") ? null : <td className={cell}>{row.repo}</td>}
                {hide("kind") ? null : <td className={cell}>{row.kind}</td>}
                <td className={fit ? "min-w-28 px-3 py-1.5" : "min-w-44 px-3 py-1.5"}>
                  {scheduleLabel(
                    row.task.schedule,
                    timestampFormat,
                    row.timeZone,
                    row.task.nextRunAt,
                    messages,
                    locale,
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5">
                  {row.task.enabled ? <RelativeLabel value={row.task.nextRunAt} /> : "Paused"}
                </td>
                <td className={cell}>
                  <span className={STATUS_CLASS[row.task.lastRunStatus] ?? ""}>
                    {row.task.lastRunAt ? row.task.lastRunStatus : "never"}
                  </span>{" "}
                  {row.task.lastRunAt ? (
                    <span className="text-muted-foreground">
                      <RelativeLabel value={row.task.lastRunAt} />
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
