import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeftIcon, RefreshCwIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useEnvironments } from "~/state/environments";

import {
  bars,
  beforeText,
  costText,
  coverage,
  dayOf,
  dayText,
  earlier,
  gapLines,
  type History,
  hoursText,
  MEANINGS,
  momentText,
  pickedRange,
  presetRange,
  PRESETS,
  type ProgressRange,
  type ProgressSearch,
  type RangeId,
  rangeOf,
  rangeText,
  type Source,
  type Sums,
  typeText,
} from "./progress.logic";
import { PHONE_FIXES_FLAG } from "../phoneTabs/phoneFixes";
import { useReleaseFlag } from "../releaseFlags";
import { useHistoryReport } from "./progressData";

const None = (props: { readonly children: ReactNode }) => (
  <span className="text-muted-foreground text-xs">{props.children}</span>
);
const Failed = (props: { readonly children: ReactNode }) => (
  <span className="text-destructive text-xs">{props.children}</span>
);

function Tile(props: {
  readonly value: ReactNode;
  readonly label: string;
  readonly notes: ReadonlyArray<ReactNode>;
}) {
  return (
    <div className="rounded-lg border p-2.5">
      <div className="font-semibold text-xl tabular-nums">{props.value}</div>
      <div>{props.label}</div>
      {props.notes.map((note, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- fixed notes in a fixed order
        <div key={index} className="text-muted-foreground text-xs">
          {note}
        </div>
      ))}
    </div>
  );
}

const onlyIf = (shown: unknown, note: ReactNode): ReadonlyArray<ReactNode> => (shown ? [note] : []);

/** `sums`: the totals, or one repo's row, which has no time before to compare with. */
function Tiles(props: {
  readonly history: History;
  readonly range: ProgressRange;
  readonly sums: Sums;
  readonly compare: boolean;
}) {
  const { history, range, sums, compare } = props;
  const before = (source: Source, value: (totals: Sums) => string | null) => {
    const text = compare ? earlier(history, source, value) : null;
    return onlyIf(text, `${text} ${beforeText(range.days)}`);
  };
  const has = (source: Source) => coverage(history.since[source], range) !== "none";
  const notYet = <None>not yet</None>;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <Tile
        value={has("delivered") ? sums.delivered : notYet}
        label="delivered"
        notes={before("delivered", (t) => String(t.delivered))}
      />
      <Tile
        value={has("releases") ? sums.releases.done : notYet}
        label="releases"
        notes={[
          ...onlyIf(sums.releases.failed, <Failed>{sums.releases.failed} more failed</Failed>),
          ...before("releases", (t) => String(t.releases.done)),
        ]}
      />
      <Tile
        value={has("tests") ? sums.tests.passed : notYet}
        label="tests passed"
        notes={[
          ...onlyIf(sums.tests.failed, <Failed>{sums.tests.failed} failed</Failed>),
          ...before("tests", (t) => `${t.tests.passed} / ${t.tests.failed} failed`),
        ]}
      />
      <Tile
        value={has("runs") ? <AgentTime sums={sums} /> : notYet}
        label="agent time"
        notes={[
          ...onlyIf(sums.runs, `${sums.runs} ${sums.runs === 1 ? "run" : "runs"}`),
          ...before("runs", (t) => hoursText(t.agentRunTimeSumMs)),
        ]}
      />
      <Tile
        value={has("ownTime") ? hoursText(sums.ownTimeEstimateMs) : notYet}
        label="your time, estimate"
        notes={before("ownTime", (t) => hoursText(t.ownTimeEstimateMs))}
      />
      <Tile
        value={has("runs") ? <Cost sums={sums} /> : notYet}
        label="AI cost, estimate"
        notes={[
          "at list prices",
          ...before("runs", (t) => (t.costUsd === null ? null : costText(t.costUsd))),
        ]}
      />
    </div>
  );
}

/** No runs received is not 0 hours: another machine may have them. */
const AgentTime = ({ sums }: { sums: Pick<Sums, "runs" | "agentRunTimeSumMs"> }) =>
  sums.runs === 0 && sums.agentRunTimeSumMs === 0 ? (
    <None>–</None>
  ) : (
    hoursText(sums.agentRunTimeSumMs)
  );
const Cost = ({ sums }: { sums: Pick<Sums, "runs" | "costUsd"> }) =>
  sums.costUsd !== null ? (
    costText(sums.costUsd)
  ) : sums.runs === 0 ? (
    <None>–</None>
  ) : (
    <None>unknown</None>
  );

const CHART_PX = 96;

function DeliveredChart({ history }: { history: History }) {
  const chart = bars(history);
  const top = Math.max(1, ...chart.bars.map((bar) => bar.value ?? 0));
  return (
    <section>
      <h2 className="mb-2 font-semibold">Delivered per {chart.by}</h2>
      <div className="overflow-x-auto">
        <ol className="flex items-end gap-1 text-center text-xs tabular-nums sm:gap-2">
          {chart.bars.map((bar) => (
            <li key={bar.key} className="min-w-5 max-w-16 flex-1 whitespace-nowrap">
              <div>{bar.value ?? <None>–</None>}</div>
              <div
                className="rounded-t-sm bg-primary"
                style={{
                  height: bar.value === null ? 0 : Math.max(1, (bar.value / top) * CHART_PX),
                }}
              />
              <div className="border-t pt-0.5 text-muted-foreground">{bar.label}</div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** A heading cell: names to the left, numbers to the right. */
const Head = (props: { readonly children: ReactNode; readonly name?: boolean }) => (
  <TableHead>
    <div className={props.name ? "" : "text-right whitespace-normal"}>{props.children}</div>
  </TableHead>
);
const Num = (props: { readonly children: ReactNode }) => (
  <TableCell>
    <div className="text-right tabular-nums">{props.children}</div>
  </TableCell>
);

/** A repo's figures, in the table's column order; the phone stacks them under the name. */
function repoFigures(
  sums: Sums,
): ReadonlyArray<{ readonly label: string; readonly value: ReactNode }> {
  return [
    { label: "Delivered", value: sums.delivered },
    {
      label: "Releases",
      value: (
        <>
          {sums.releases.done}
          {sums.releases.failed ? <Failed> +{sums.releases.failed} failed</Failed> : null}
        </>
      ),
    },
    {
      label: "Tests passed",
      value: (
        <>
          {sums.tests.passed}
          {sums.tests.failed ? <Failed> / {sums.tests.failed} failed</Failed> : null}
        </>
      ),
    },
    { label: "Agent time", value: <AgentTime sums={sums} /> },
    { label: "Your time (est.)", value: hoursText(sums.ownTimeEstimateMs) },
    { label: "AI cost (est.)", value: <Cost sums={sums} /> },
  ];
}

function RepoCells({ sums }: { sums: Sums }) {
  return (
    <>
      {repoFigures(sums).map((figure) => (
        <Num key={figure.label}>{figure.value}</Num>
      ))}
    </>
  );
}

/** Under 480px wide, each repo is a block with its figures in two columns, not a wide row. */
function RepoStack(props: {
  readonly rows: ReadonlyArray<{ readonly app: string } & Sums>;
  readonly totals: Sums;
  readonly search: ProgressSearch;
}) {
  const block = (key: string, name: ReactNode, sums: Sums) => (
    <li key={key} className="rounded-lg border bg-card p-3">
      {name}
      <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {repoFigures(sums).map((figure) => (
          <div key={figure.label} className="flex min-w-0 flex-col">
            <dt className="text-xs text-muted-foreground">{figure.label}</dt>
            <dd className="tabular-nums">{figure.value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
  return (
    <ul className="flex flex-col gap-2 min-[481px]:hidden">
      {props.rows.map((row) =>
        block(
          row.app,
          <Link
            to="/hub/$page"
            params={{ page: "progress" }}
            search={{ ...props.search, repo: row.app }}
            className="flex min-h-11 items-center font-semibold hover:underline"
          >
            {row.app}
          </Link>,
          row,
        ),
      )}
      {block("total", <b className="font-semibold">Total</b>, props.totals)}
    </ul>
  );
}

function RepoTable(props: { readonly history: History; readonly search: ProgressSearch }) {
  const rows = props.history.repos.toSorted(
    (a, b) => b.delivered - a.delivered || b.ownTimeEstimateMs - a.ownTimeEstimateMs,
  );
  const stack = useReleaseFlag(PHONE_FIXES_FLAG);
  return (
    <section>
      <h2 className="mb-1 font-semibold">By repo</h2>
      {stack ? <RepoStack rows={rows} totals={props.history.totals} search={props.search} /> : null}
      <Table className={stack ? "max-[480px]:hidden" : undefined}>
        <TableHeader>
          <TableRow>
            <Head name>Repo</Head>
            <Head>Delivered</Head>
            <Head>Releases</Head>
            <Head>Tests passed</Head>
            <Head>Agent time</Head>
            <Head>Your time (est.)</Head>
            <Head>AI cost (est.)</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.app}>
              <TableCell>
                <Link
                  to="/hub/$page"
                  params={{ page: "progress" }}
                  search={{ ...props.search, repo: row.app }}
                  className="block min-w-28 whitespace-normal font-medium hover:underline"
                >
                  {row.app}
                </Link>
              </TableCell>
              <RepoCells sums={row} />
            </TableRow>
          ))}
          <TableRow>
            <TableCell>
              <b className="font-semibold">Total</b>
            </TableCell>
            <RepoCells sums={props.history.totals} />
          </TableRow>
        </TableBody>
      </Table>
    </section>
  );
}

function DeviceTable({ history }: { history: History }) {
  const { environments } = useEnvironments();
  const labels = new Map(environments.map((entry) => [String(entry.environmentId), entry.label]));
  const rows = history.machines
    .map((row) => ({ ...row, name: labels.get(row.environmentId) ?? row.machine }))
    .toSorted((a, b) => b.agentRunTimeSumMs - a.agentRunTimeSumMs || a.name.localeCompare(b.name));
  return (
    <section>
      <h2 className="mb-1 font-semibold">By device</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <Head name>Device</Head>
            <Head>Agent time</Head>
            <Head>Runs</Head>
            <Head>AI cost (est.)</Head>
            <Head>Last run received</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.environmentId}>
              <TableCell>
                <div className="wrap-anywhere min-w-36 whitespace-normal font-medium">
                  {row.name}
                </div>
              </TableCell>
              {row.lastRunAt === null ? (
                <TableCell colSpan={4}>
                  <div className="text-muted-foreground">nothing received yet</div>
                </TableCell>
              ) : (
                <>
                  <Num>{hoursText(row.agentRunTimeSumMs)}</Num>
                  <Num>{row.runs}</Num>
                  <Num>
                    <Cost sums={row} />
                  </Num>
                  <Num>{momentText(row.lastRunAt)}</Num>
                </>
              )}
            </TableRow>
          ))}
          <TableRow>
            <TableCell>
              <b className="font-semibold">Total</b>
            </TableCell>
            <Num>
              <AgentTime sums={history.totals} />
            </Num>
            <Num>{history.totals.runs}</Num>
            <Num>
              <Cost sums={history.totals} />
            </Num>
            <Num> </Num>
          </TableRow>
        </TableBody>
      </Table>
    </section>
  );
}

function DeliveredList(props: { readonly items: History["delivered"] }) {
  const items = props.items ?? [];
  return (
    <section>
      <h2 className="mb-1 font-semibold">What was delivered</h2>
      {items.length === 0 ? (
        <p className="text-muted-foreground">Nothing in these days.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <Head name>Item</Head>
              <Head name>Type</Head>
              <Head name>When</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => {
              const title = item.title ?? `#${item.number ?? "?"}`;
              return (
                <TableRow key={`${item.threadId}:${item.number}:${item.at}`}>
                  <TableCell>
                    <div className="min-w-44 whitespace-normal">
                      {item.number === null || item.threadId === null ? (
                        title
                      ) : (
                        <Link
                          // The chat's own Work Items: the repo's page lists only open ones.
                          to="/hub/$page"
                          params={{ page: "items" }}
                          search={{ thread: item.threadId, item: item.number }}
                          className="font-medium hover:underline"
                        >
                          {title}
                        </Link>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>{typeText(item.type)}</TableCell>
                  <TableCell>{dayText(item.day)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

function RangePicker(props: {
  readonly range: ProgressRange;
  readonly today: string;
  readonly onPick: (range: RangeId, dates: { from: string; to: string }) => void;
}) {
  const { range, today, onPick } = props;
  // A thumb-sized range switch on the phone.
  const touch = useReleaseFlag(PHONE_FIXES_FLAG) ? "max-md:min-h-11" : undefined;
  // A date being typed isn't a range yet; the address changes once both are.
  const [draft, setDraft] = useState({ from: range.from, to: range.to });
  const pick = (next: typeof draft) => {
    setDraft(next);
    const dates = pickedRange(next.from, next.to, today);
    if (dates) onPick("dates", dates);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        aria-label="Days shown"
        value={[range.id]}
        onValueChange={([next]) => {
          if (next === "dates") onPick("dates", { from: range.from, to: range.to });
          else if (next) onPick(next as RangeId, presetRange(next as "week", today));
        }}
      >
        {PRESETS.map(({ id, label }) => (
          <ToggleGroupItem key={id} value={id} className={touch}>
            {label}
          </ToggleGroupItem>
        ))}
        <ToggleGroupItem value="dates" className={touch}>
          Pick dates
        </ToggleGroupItem>
      </ToggleGroup>
      {range.id === "dates" ? (
        <div className="flex items-center gap-1.5">
          <Input
            nativeInput
            type="date"
            size="sm"
            aria-label="From"
            max={today}
            value={draft.from}
            onChange={(event) => pick({ ...draft, from: event.target.value })}
          />
          <span className="text-muted-foreground">to</span>
          <Input
            nativeInput
            type="date"
            size="sm"
            aria-label="To"
            max={today}
            value={draft.to}
            onChange={(event) => pick({ ...draft, to: event.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}

function Notes(props: {
  readonly history: History;
  readonly range: ProgressRange;
  readonly sums: Sums;
}) {
  const gaps = gapLines(props.history, props.range, props.sums);
  return (
    <div className="flex flex-col gap-1 text-muted-foreground text-xs">
      {gaps.map((line) => (
        <p key={line} className="text-foreground">
          {line}
        </p>
      ))}
      {MEANINGS.map(([name, meaning]) => (
        <p key={name}>
          <b className="font-medium text-foreground">{name}</b>: {meaning}
        </p>
      ))}
    </div>
  );
}

function Report(props: {
  readonly history: History;
  readonly range: ProgressRange;
  readonly search: ProgressSearch;
}) {
  const { history, range, search } = props;
  const { repo } = search;
  if (repo !== undefined) {
    const row = history.repos.find((entry) => entry.app === repo);
    return (
      <>
        {row ? (
          <Tiles history={history} range={range} sums={row} compare={false} />
        ) : (
          <p className="text-muted-foreground">Nothing recorded for this repo in these days.</p>
        )}
        {row ? <DeliveredList items={history.delivered} /> : null}
        <Notes history={history} range={range} sums={row ?? history.totals} />
      </>
    );
  }
  return (
    <>
      <Tiles history={history} range={range} sums={history.totals} compare />
      <DeliveredChart history={history} />
      <RepoTable history={history} search={search} />
      <DeviceTable history={history} />
      <Notes history={history} range={range} sums={history.totals} />
    </>
  );
}

/** Fleet fork: what was delivered and the time and AI cost spent, for any range of New York days. */
export function ProgressPage({ search }: { search: ProgressSearch }) {
  const [today] = useState(() => dayOf(new Date()));
  const navigate = useNavigate();
  const range = rangeOf(search, today);
  const { repo } = search;
  const report = useHistoryReport(range, repo);
  const answer = report.data;
  // Opening a repo keeps exactly the days on screen.
  const shown: ProgressSearch = { range: range.id, from: range.from, to: range.to };
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="flex max-w-3xl flex-col gap-5 p-4 text-sm">
        <div className="flex flex-col gap-2">
          {repo === undefined ? null : (
            <Link
              to="/hub/$page"
              params={{ page: "progress" }}
              search={shown}
              className="flex w-fit items-center gap-0.5 text-muted-foreground hover:text-foreground"
            >
              <ChevronLeftIcon className="size-4" /> All repos
            </Link>
          )}
          <h1 className="font-semibold text-lg">{repo ?? "Progress · all repos"}</h1>
          <RangePicker
            // A link, Back or a preset sets the dates anew.
            key={`${range.from}/${range.to}`}
            range={range}
            today={today}
            onPick={(id, dates) =>
              void navigate({
                to: "/hub/$page",
                params: { page: "progress" },
                search: { range: id, ...dates, ...(repo === undefined ? {} : { repo }) },
              })
            }
          />
          <p className="text-muted-foreground">
            {rangeText(range)}
            {repo === undefined ? `, compared with ${beforeText(range.days)}` : ""}
          </p>
        </div>
        {answer?.kind === "history" ? (
          <Report history={answer.history} range={range} search={{ ...shown, ...search }} />
        ) : answer?.kind === "missing" ? (
          <p className="text-muted-foreground">
            This hub doesn't keep the history this page reads yet. It starts with the release that
            turns it on.
          </p>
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
