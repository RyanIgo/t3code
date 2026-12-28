import { ChevronLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { itemHref } from "../fleetLinks";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { costText } from "../progress/progress.logic";
import { type AgentLogEntry, agentTimeText, contextText, milestonesText } from "./summary.logic";

export type AgentLogView = "week" | "context";

// One hue, lighter as the day goes on; the weekend in gray.
const WINDOW_TONES = ["bg-primary", "bg-primary/60", "bg-primary/30", "bg-muted-foreground/40"];
const toneOf = (index: number, count: number) =>
  index === count - 1 ? WINDOW_TONES[3] : WINDOW_TONES[Math.min(index, 2)];

const TONE_TEXT = {
  good: "text-success-foreground",
  warn: "text-warning-foreground",
  none: "text-muted-foreground",
};

const DAY_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const whenText = (at: string) => DAY_TIME.format(Date.parse(at));

const spendText = (usd: number | null) => (usd === null ? "not known" : costText(usd));

function Tile(props: { readonly value: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border p-2">
      <div className="font-semibold text-lg tabular-nums">{props.value}</div>
      <div className="text-muted-foreground text-xs">{props.children}</div>
    </div>
  );
}

function WindowBar({ entry }: { entry: AgentLogEntry }) {
  const total = entry.windows.reduce((sum, w) => sum + (entry.byWindow[w.key] ?? 0), 0);
  return (
    <div className="flex flex-col gap-1">
      {total > 0 ? (
        <div
          className="flex h-2.5 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={entry.windows
            .map((w) => `${w.label}: ${agentTimeText(entry.byWindow[w.key] ?? 0)}`)
            .join(", ")}
        >
          {entry.windows.map((w, index) => {
            const share = (entry.byWindow[w.key] ?? 0) / total;
            return share > 0 ? (
              <div
                key={w.key}
                className={toneOf(index, entry.windows.length)}
                style={{ width: `${share * 100}%` }}
              />
            ) : null;
          })}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
        {entry.windows.map((w, index) => (
          <span key={w.key} className="inline-flex items-center gap-1">
            <span
              aria-hidden
              className={cn("size-2 rounded-sm", toneOf(index, entry.windows.length))}
            />
            {w.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ContextTile(props: { readonly entry: AgentLogEntry; readonly onOpen: () => void }) {
  const text = contextText(props.entry.context);
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="min-w-0 rounded-lg border p-2 text-left hover:bg-accent"
    >
      <div className={cn("font-semibold text-lg", TONE_TEXT[text.tone])}>{text.headline}</div>
      <div className="text-muted-foreground text-xs">context: {text.line}</div>
    </button>
  );
}

/** Screen 1: one card per charter on the Friday summary. */
export function AgentLogSection(props: {
  readonly entries: ReadonlyArray<AgentLogEntry>;
  readonly onOpen: (entry: AgentLogEntry, view: AgentLogView) => void;
}) {
  if (props.entries.length === 0)
    return <p className="text-muted-foreground">No charters this week.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {props.entries.map((entry) => (
        <li
          key={`${entry.threadId}#${entry.number}`}
          className="flex flex-col gap-2 rounded-lg border bg-card p-3"
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{entry.title}</span>
            <span className="text-muted-foreground text-xs">
              {[entry.app, milestonesText(entry.milestones)].filter(Boolean).join(" · ")}
            </span>
            <Button
              size="xs"
              variant="outline"
              className="ml-auto"
              onClick={() => props.onOpen(entry, "week")}
            >
              Open week
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Tile value={agentTimeText(entry.agentMs)}>agent time</Tile>
            <Tile value={entry.agentMs > 0 ? spendText(entry.costUsd) : "–"}>AI spend</Tile>
            <ContextTile entry={entry} onOpen={() => props.onOpen(entry, "context")} />
          </div>
          {entry.agentMs > 0 ? (
            <WindowBar entry={entry} />
          ) : (
            <p className="text-muted-foreground">No agent work this week.</p>
          )}
          <p>This week: {entry.week}</p>
        </li>
      ))}
    </ul>
  );
}

function Back(props: { readonly onBack: () => void; readonly children: ReactNode }) {
  return (
    <Button size="xs" variant="ghost" className="self-start" onClick={props.onBack}>
      <ChevronLeftIcon /> {props.children}
    </Button>
  );
}

const openItem = (entry: AgentLogEntry, number: number) => ({
  href: itemHref(entry.threadId, entry.environmentId, number),
  label: "Open",
});

/** Screen 2: one charter's week: outcomes, then agent time by Rigo's windows. */
export function AgentLogWeek(props: {
  readonly entry: AgentLogEntry;
  readonly onBack: () => void;
  readonly onContext: () => void;
}) {
  const { entry } = props;
  const sum = (key: string) =>
    entry.rows.reduce((total, row) => total + (row.byWindow[key] ?? 0), 0);
  return (
    <div className="flex flex-col gap-4">
      <Back onBack={props.onBack}>Friday summary</Back>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-semibold text-base">{entry.title}</h2>
        <OpenNeedLink
          link={{ ...openItem(entry, entry.number), label: "Open charter" }}
          look="text"
        />
      </div>
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Outcomes</h3>
        {entry.rows.length ? (
          <ul className="flex flex-col divide-y rounded-lg border">
            {entry.rows.map((row) => (
              <li key={row.number} className="flex items-baseline gap-2 p-2.5">
                <div className="min-w-0 flex-1">
                  <span className="font-medium">
                    {row.label} {row.name}
                  </span>
                  <span className="text-muted-foreground"> · {row.outcome}</span>
                </div>
                <OpenNeedLink link={openItem(entry, row.number)} look="text" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No milestones yet.</p>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Agent time by your windows</h3>
        <WindowBar entry={entry} />
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className="py-1 pr-2 text-left font-medium">Milestone</th>
                {entry.windows.map((w) => (
                  <th key={w.key} className="px-1 py-1 text-right font-medium">
                    {w.label}
                  </th>
                ))}
                <th className="py-1 pl-1 text-right font-medium">Spend</th>
              </tr>
            </thead>
            <tbody>
              {entry.rows.map((row) => (
                <tr key={row.number} className="border-b">
                  <td className="py-1 pr-2">{row.label}</td>
                  {entry.windows.map((w) => (
                    <td key={w.key} className="px-1 py-1 text-right">
                      {agentTimeText(row.byWindow[w.key] ?? 0)}
                    </td>
                  ))}
                  <td className="py-1 pl-1 text-right">
                    {row.agentMs > 0 ? spendText(row.costUsd) : "–"}
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-1 pr-2">Week</td>
                {entry.windows.map((w) => (
                  <td key={w.key} className="px-1 py-1 text-right">
                    {agentTimeText(sum(w.key))}
                  </td>
                ))}
                <td className="py-1 pl-1 text-right">{spendText(entry.costUsd)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-muted-foreground text-xs">
          Time agents actually ran, from the run history. Windows follow the charter's own check-in
          times when it sets them; otherwise 9:00, 12:30 and 4:00 New York.
        </p>
      </section>
      <section className="flex flex-col gap-1">
        <h3 className="font-semibold">Waiting for your review</h3>
        <p>
          {entry.review
            ? `Average ${agentTimeText(entry.review.averageMs)} from test card to your result (${entry.review.cards} card${entry.review.cards === 1 ? "" : "s"}).`
            : "No test cards answered this week."}
        </p>
      </section>
      <Button size="sm" variant="outline" className="self-start" onClick={props.onContext}>
        Did the context hold?
      </Button>
    </div>
  );
}

function Cases(props: {
  readonly entry: AgentLogEntry;
  readonly title: string;
  readonly empty: string;
  readonly cases: ReadonlyArray<{
    item: string;
    number: number;
    text: string;
    at: string;
    fixed?: boolean | undefined;
    where?: string | undefined;
  }>;
  readonly verb: string;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="font-semibold">
        {props.title} ({props.cases.length})
      </h3>
      {props.cases.length ? (
        <ul className="flex flex-col divide-y rounded-lg border">
          {props.cases.map((c) => (
            <li key={`${c.number}:${c.at}`} className="flex items-baseline gap-2 p-2.5">
              <div className="min-w-0 flex-1">
                <span className="font-medium">{c.item}</span> · "{c.text}"
                <span className="text-muted-foreground">
                  {" "}
                  · {c.where ?? props.verb} {whenText(c.at)}
                  {c.fixed === undefined
                    ? ""
                    : c.fixed
                      ? " · fixed and passed"
                      : " · not passed yet"}
                </span>
              </div>
              <OpenNeedLink link={openItem(props.entry, c.number)} look="text" />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{props.empty}</p>
      )}
    </section>
  );
}

/** Screen 3: whether the context held: three counts, then each case with its item. */
export function AgentLogContextView(props: {
  readonly entry: AgentLogEntry;
  readonly onBack: () => void;
}) {
  const { entry } = props;
  const { context } = entry;
  return (
    <div className="flex flex-col gap-4">
      <Back onBack={props.onBack}>{entry.title}</Back>
      <h2 className="font-semibold text-base">Did the context hold?</h2>
      <div className="grid grid-cols-3 gap-2">
        <Tile value={context.answered ? `${context.fromHub} / ${context.answered}` : "–"}>
          answered without opening the chat
        </Tile>
        <Tile value={context.corrections.length}>
          correction{context.corrections.length === 1 ? "" : "s"}
        </Tile>
        <Tile value={context.reAsks.length}>re-ask{context.reAsks.length === 1 ? "" : "s"}</Tile>
      </div>
      <Cases
        entry={entry}
        title="Answered outside the hub"
        verb="answered"
        empty="None: every answer this week came from the hub or your phone."
        cases={context.inChat}
      />
      <Cases
        entry={entry}
        title="Corrections"
        verb="failed"
        empty="None: no test card failed this week."
        cases={context.corrections}
      />
      <Cases
        entry={entry}
        title="Re-asks"
        verb="asked"
        empty="None: no agent asked something you had already answered on the same item."
        cases={context.reAsks}
      />
      <p className="text-muted-foreground text-xs">
        Counted from the hub: where each answer came from (the hub or your phone, or the chat), the
        test cards you failed, and a question asked again on an item after you answered it there.
      </p>
    </div>
  );
}
