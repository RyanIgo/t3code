import { RefreshCwIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

import { itemHref } from "../fleetLinks";
import { useReleaseFlag } from "../releaseFlags";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { costText, hoursText, rangeText } from "../progress/progress.logic";
import {
  type AgentLogEntry,
  type Goal,
  type GoalStatus,
  milestonesText,
  STATUS_TEXT,
  type Summary,
  type WeekId,
  weekRange,
} from "./summary.logic";
import { useFridaySummary } from "./summaryData";
import { AgentLogContextView, AgentLogSection, type AgentLogView, AgentLogWeek } from "./AgentLog";

const DOT: Record<GoalStatus, string> = {
  green: "bg-success",
  amber: "bg-warning",
  red: "bg-destructive",
};
const LABEL: Record<GoalStatus, string> = {
  green: "text-success-foreground",
  amber: "text-warning-foreground",
  red: "text-destructive",
};

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">{props.title}</h2>
      {props.children}
    </section>
  );
}

const Empty = (props: { readonly children: ReactNode }) => (
  <p className="text-muted-foreground">{props.children}</p>
);

function GoalRow({ goal }: { goal: Goal }) {
  const link =
    goal.threadId && goal.number !== null
      ? { href: itemHref(goal.threadId, goal.environmentId, goal.number), label: "Open charter" }
      : null;
  return (
    <li className="flex gap-2.5 rounded-lg border bg-card p-3">
      <span aria-hidden className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", DOT[goal.status])} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{goal.title}</span>
          <span className={cn("text-xs font-medium", LABEL[goal.status])}>
            {STATUS_TEXT[goal.status]}
          </span>
        </div>
        <p>{goal.why}</p>
        <p className="text-muted-foreground text-xs">
          {[goal.app, goal.milestones ? milestonesText(goal.milestones) : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {goal.more?.length ? (
          <ul className="text-muted-foreground text-xs">
            {goal.more.map((line) => (
              <li key={line}>Also: {line}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {link ? <OpenNeedLink link={link} className="self-start" /> : null}
    </li>
  );
}

function Spend({ spend }: { spend: Summary["spend"] }) {
  if (!spend) return <Empty>No run history for these days.</Empty>;
  const cost = spend.costUsd === null ? "not known" : costText(spend.costUsd);
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-lg border p-2.5">
        <div className="font-semibold text-xl tabular-nums">{cost}</div>
        <div>AI spend{spend.pricesKnown ? "" : " (some runs not priced)"}</div>
      </div>
      <div className="rounded-lg border p-2.5">
        <div className="font-semibold text-xl tabular-nums">{hoursText(spend.agentMs)}</div>
        <div>agent time, {spend.runs === 1 ? "1 run" : `${spend.runs} runs`}</div>
      </div>
    </div>
  );
}

type Opened = { readonly key: string; readonly view: AgentLogView };
const logKey = (entry: AgentLogEntry) => `${entry.threadId}#${entry.number}`;

function Report(props: {
  readonly summary: Summary;
  readonly onOpen: (entry: AgentLogEntry, view: AgentLogView) => void;
}) {
  const { summary } = props;
  const agentLogOn = useReleaseFlag("b00990575d9d-ok");
  return (
    <>
      <Section title="Goals">
        {summary.goals.length ? (
          <ul className="flex flex-col gap-2">
            {summary.goals.map((goal) => (
              <GoalRow key={`${goal.kind}:${goal.app}:${goal.title}`} goal={goal} />
            ))}
          </ul>
        ) : (
          <Empty>No charters or Now objectives set.</Empty>
        )}
      </Section>
      {agentLogOn && summary.agentLog ? (
        <Section title="Agent log">
          <AgentLogSection entries={summary.agentLog} onOpen={props.onOpen} />
        </Section>
      ) : null}
      <Section title="What shipped">
        {summary.shipped.length ? (
          <ul className="flex flex-col gap-2">
            {summary.shipped.map((repo) => (
              <li key={repo.app}>
                <div className="font-medium">{repo.app}</div>
                <ul className="list-disc pl-5">
                  {repo.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  {repo.more ? (
                    <li className="text-muted-foreground">and {repo.more} more</li>
                  ) : null}
                </ul>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing went live these days.</Empty>
        )}
      </Section>
      <Section title="Spend">
        <Spend spend={summary.spend} />
      </Section>
      <Section title="Your decisions">
        {summary.decisions.length ? (
          <ul className="flex flex-col gap-2">
            {summary.decisions.map((decision) => (
              <li key={decision.id} className="flex gap-2 rounded-lg border bg-card p-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p>{decision.text}</p>
                  <p className="text-muted-foreground text-xs">
                    {[decision.app, decision.item].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <OpenNeedLink
                  className="self-start"
                  link={{
                    href: itemHref(decision.threadId, decision.environmentId, decision.number),
                    label: "Open",
                  }}
                />
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing waits on you.</Empty>
        )}
      </Section>
    </>
  );
}

/** Fleet fork: the week at executive level: goals, what shipped, spend, his decisions. */
export function SummaryPage() {
  const [week, setWeek] = useState<WeekId>("this");
  const range = weekRange(week);
  const report = useFridaySummary(range);
  const answer = report.data;
  const [opened, setOpenedState] = useState<Opened | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const setOpened = (next: Opened | null) => {
    setOpenedState(next);
    scroller.current?.scrollTo({ top: 0 });
  };
  const openedEntry =
    opened && answer?.kind === "summary"
      ? (answer.summary.agentLog?.find((entry) => logKey(entry) === opened.key) ?? null)
      : null;
  return (
    <div ref={scroller} className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="flex max-w-3xl flex-col gap-5 p-4 text-sm">
        <div className="flex flex-col gap-2">
          <h1 className="font-semibold text-lg">Friday summary</h1>
          <ToggleGroup
            aria-label="Week shown"
            value={[week]}
            onValueChange={([next]) => {
              if (next === "this" || next === "last") setWeek(next);
            }}
          >
            <ToggleGroupItem value="this" className="max-md:min-h-11">
              This week
            </ToggleGroupItem>
            <ToggleGroupItem value="last" className="max-md:min-h-11">
              Last week
            </ToggleGroupItem>
          </ToggleGroup>
          <p className="text-muted-foreground">{rangeText(range)}</p>
        </div>
        {opened && openedEntry ? (
          opened.view === "week" ? (
            <AgentLogWeek
              entry={openedEntry}
              onBack={() => setOpened(null)}
              onContext={() => setOpened({ key: opened.key, view: "context" })}
            />
          ) : (
            <AgentLogContextView
              entry={openedEntry}
              onBack={() => setOpened({ key: opened.key, view: "week" })}
            />
          )
        ) : answer?.kind === "summary" ? (
          <Report
            summary={answer.summary}
            onOpen={(entry, view) => setOpened({ key: logKey(entry), view })}
          />
        ) : answer?.kind === "missing" ? (
          <Empty>This hub doesn't have the Friday summary yet.</Empty>
        ) : report.error ? (
          <p role="alert" className="flex items-center gap-2 text-destructive">
            Couldn't load ({report.error.message})
            <Button size="xs" variant="outline" onClick={() => void report.refetch()}>
              <RefreshCwIcon /> Retry
            </Button>
          </p>
        ) : (
          <p className="text-muted-foreground">Loading…</p>
        )}
      </div>
    </div>
  );
}
