import { CheckIcon, SendIcon, TriangleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";

import { SheetFrame } from "../phoneNow/NeedSheet";
import { InlinePanelProvider, PanelTitle } from "../phoneNow/panelTitle";
import {
  Segmented,
  SteerBody,
  type SteerPartHandle,
  type SteerPartResult,
} from "../phoneRepos/SteerSheet";
import type { SteerMode } from "../phoneRepos/steerSend";
import { splitSteer } from "./desktopHomeData";
import { useReleaseFlag } from "../releaseFlags";
import { WORK_LINE_FLAG } from "../workItems/workLine";

/**
 * Fleet fork: Steer, drawn in the desktop home's right-hand area. What was said is split by repo;
 * each part is the phone's Steer to untick or edit. One Send sends every part, says per repo what
 * went, and leaves only what failed.
 */
export function SteerInline(props: {
  readonly target: { readonly app: string | null; readonly text: string };
  readonly apps: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  return (
    <InlinePanelProvider>
      <SheetFrame>
        <PanelBody
          key={`${props.target.app ?? ""}:${props.target.text}`}
          initialApp={props.target.app}
          initialText={props.target.text}
          apps={props.apps}
          onClose={props.onClose}
        />
      </SheetFrame>
    </InlinePanelProvider>
  );
}

function RepoSelect(props: {
  readonly value: string | null;
  readonly apps: ReadonlyArray<string>;
  readonly any: string;
  readonly label: string;
  readonly onChange: (app: string | null) => void;
}) {
  return (
    <select
      aria-label={props.label}
      value={props.value ?? ""}
      onChange={(event) => props.onChange(event.target.value || null)}
      className="h-8 rounded-md border bg-background px-2 text-sm"
    >
      <option value="">{props.any}</option>
      {props.apps.map((app) => (
        <option key={app} value={app}>
          {app}
        </option>
      ))}
    </select>
  );
}

function PanelBody(props: {
  readonly initialApp: string | null;
  readonly initialText: string;
  readonly apps: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(props.initialApp);
  const [text, setText] = useState(props.initialText);
  const [draft, setDraft] = useState("");
  // A part with no repo named gets one picked here; a part sent in full leaves the panel.
  const [chosen, setChosen] = useState<ReadonlyMap<number, string>>(new Map());
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set());
  const [mode, setMode] = useState<SteerMode>("realtime");
  const [counts, setCounts] = useState<ReadonlyMap<number, number>>(new Map());
  const [results, setResults] = useState<ReadonlyArray<SteerPartResult>>([]);
  const [busy, setBusy] = useState(false);
  const twoButtons = useReleaseFlag(WORK_LINE_FLAG);
  const handles = useRef(new Map<number, SteerPartHandle>());
  // A repo picked and nothing said yet: one part for that repo, to type into.
  const segments =
    picked && !text.trim() ? [{ app: picked, text: "" }] : splitSteer(text, props.apps, picked);
  const left = segments
    .map((segment, index) => ({ segment, index }))
    .filter((entry) => !gone.has(entry.index));
  const ticked = left.reduce((sum, entry) => sum + (counts.get(entry.index) ?? 0), 0);
  const unpicked = left.filter((entry) => !entry.segment.app && !chosen.get(entry.index)).length;
  const reset = () => {
    setChosen(new Map());
    setGone(new Set());
    setCounts(new Map());
    setResults([]);
  };
  const countOf = (index: number) => (count: number) =>
    setCounts((current) =>
      current.get(index) === count ? current : new Map(current).set(index, count),
    );

  /** One Send for every repo's part, in order; what went through leaves, failures stay. */
  const sendAll = async (how: SteerMode = mode) => {
    if (busy || ticked === 0) return;
    setMode(how);
    setBusy(true);
    const done: SteerPartResult[] = [];
    const sentIn = new Set<number>();
    for (const { index } of left) {
      const handle = handles.current.get(index);
      if (!handle || (counts.get(index) ?? 0) === 0) continue;
      try {
        const result = await handle.send(how);
        done.push(result);
        if (result.failed.length === 0) sentIn.add(index);
      } catch (error) {
        const app = left.find((entry) => entry.index === index)?.segment.app ?? "A repo";
        done.push({
          app: chosen.get(index) ?? app,
          sent: 0,
          failed: [
            { label: "Send", error: error instanceof Error ? error.message : String(error) },
          ],
          switched: 0,
        });
      }
    }
    setResults(done);
    setGone((current) => new Set([...current, ...sentIn]));
    setBusy(false);
  };

  return (
    <>
      <PanelTitle>Steer</PanelTitle>
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        Across all repos, or pick one:
        <RepoSelect
          value={picked}
          apps={props.apps}
          any="Any repo"
          label="Which repo"
          onChange={(app) => {
            setPicked(app);
            reset();
          }}
        />
      </div>
      {results.length > 0 ? (
        <SteerResults results={results} mode={mode} pausedWord={twoButtons} />
      ) : null}
      {!text.trim() && !picked ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setText(draft.trim());
          }}
        >
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={`"Precon: vendor history next. Park drawing compare until Union County is live. BizDev, ship the Union map."`}
            aria-label="What to steer"
            className="min-h-24"
          />
          <p className="text-xs text-muted-foreground">
            Name the repo in each sentence and it's split by repo; nothing is sent until you press
            Send.
          </p>
          <Button type="submit" disabled={!draft.trim()}>
            Read it
          </Button>
        </form>
      ) : (
        left.map(({ segment, index }) => {
          const app = segment.app ?? chosen.get(index) ?? null;
          return (
            <section key={index} className="flex flex-col gap-2 rounded-xl border p-3">
              {segment.app ? null : (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">Which repo is this for?</span>
                  <RepoSelect
                    value={app}
                    apps={props.apps}
                    any="Pick a repo"
                    label="Repo for this part"
                    onChange={(next) => {
                      const map = new Map(chosen);
                      if (next) map.set(index, next);
                      else map.delete(index);
                      setChosen(map);
                      countOf(index)(0);
                    }}
                  />
                </div>
              )}
              {app ? (
                <SteerBody
                  key={app}
                  app={app}
                  chat={null}
                  items={[]}
                  meta={null}
                  initialText={segment.text}
                  bare
                  part={{
                    mode,
                    onCount: countOf(index),
                    handle: (handle: SteerPartHandle | null) => {
                      if (handle) handles.current.set(index, handle);
                      else handles.current.delete(index);
                    },
                  }}
                  onClose={() => setGone((current) => new Set([...current, index]))}
                />
              ) : (
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">{segment.text}</p>
              )}
            </section>
          );
        })
      )}
      {text.trim() || picked ? (
        left.length === 0 ? (
          <Button size="xl" onClick={props.onClose}>
            Done
          </Button>
        ) : twoButtons ? (
          <div className="flex flex-col gap-2 border-t pt-3">
            <p className="text-xs text-muted-foreground">
              Send now: the agents get it now. Save for later: held, no tokens used, until each
              chat's daily pickup; the chats it goes to are paused.
              {unpicked > 0
                ? ` ${unpicked} part${unpicked === 1 ? " has" : "s have"} no repo yet and won't be sent.`
                : ""}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                size="xl"
                variant="outline"
                disabled={ticked === 0 || busy}
                onClick={() => void sendAll("later")}
              >
                Save for later
              </Button>
              <Button
                size="xl"
                disabled={ticked === 0 || busy}
                onClick={() => void sendAll("realtime")}
              >
                <SendIcon />
                Send now{ticked > 0 ? ` (${ticked})` : ""}
              </Button>
            </div>
            <Button variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 border-t pt-3">
            <Segmented
              label="How it goes"
              value={mode}
              options={[
                { id: "realtime", label: "Realtime" },
                { id: "later", label: "Later" },
              ]}
              onChange={setMode}
            />
            <p className="text-xs text-muted-foreground">
              {mode === "realtime"
                ? "Realtime: the agents get it now."
                : "Later: saved, no tokens used, picked up at each chat's daily time."}
              {unpicked > 0
                ? ` ${unpicked} part${unpicked === 1 ? " has" : "s have"} no repo yet and won't be sent.`
                : ""}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button size="xl" variant="outline" onClick={props.onClose}>
                Cancel
              </Button>
              <Button size="xl" disabled={ticked === 0 || busy} onClick={() => void sendAll()}>
                <SendIcon />
                {mode === "later" ? "Save all" : "Send all"}
                {ticked > 0 ? ` (${ticked})` : ""}
              </Button>
            </div>
          </div>
        )
      ) : null}
    </>
  );
}

/** What each repo's part did: sent, saved for later, or what failed (left below to retry). */
function SteerResults(props: {
  readonly results: ReadonlyArray<SteerPartResult>;
  readonly mode: SteerMode;
  /** A chat Save for later held reads as paused, not switched to Later. */
  readonly pausedWord: boolean;
}) {
  return (
    <ul
      aria-label="What was sent"
      className="flex flex-col gap-1 rounded-xl border bg-muted/40 p-2 text-sm"
    >
      {props.results.map((result, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- one row per part sent, in the order sent
        <li key={index} className="flex flex-col">
          <span className="flex items-center gap-1.5">
            {result.failed.length === 0 ? (
              <CheckIcon className="size-4 shrink-0 text-success" />
            ) : (
              <TriangleAlertIcon className="size-4 shrink-0 text-destructive" />
            )}
            <span className="font-medium">{result.app}</span>
            <span className="text-muted-foreground">
              {result.sent > 0
                ? props.mode === "later"
                  ? `saved ${result.sent} for the pickup`
                  : `sent ${result.sent}`
                : ""}
              {result.failed.length > 0
                ? `${result.sent > 0 ? " · " : ""}${result.failed.length} didn't go through, left below`
                : ""}
              {result.switched > 0
                ? ` · ${result.switched} chat${result.switched === 1 ? "" : "s"} ${props.pausedWord ? "paused" : "switched to Later"}`
                : ""}
            </span>
          </span>
          {result.failed.map((failure) => (
            <span key={failure.label} className="ps-5.5 text-xs text-destructive">
              {failure.label}: {failure.error}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}
