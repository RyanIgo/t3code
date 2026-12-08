import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { Textarea } from "~/components/ui/textarea";

import { SheetFrame } from "../phoneNow/NeedSheet";
import { SteerBody } from "../phoneRepos/SteerSheet";
import { splitSteer } from "./desktopHomeData";

/**
 * Fleet fork (#11): the desktop home's one Steer box, opened as a side panel. What was said is
 * split by the repo each sentence names (or all goes to the repo picked), and each repo's part is
 * the phone's Steer: what it understood, to untick or edit, before anything is sent. A repo card's
 * 🎙 Steer opens it with that repo picked.
 */
export function SteerPanel(props: {
  readonly target: { readonly app: string | null; readonly text: string } | null;
  readonly apps: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={props.target !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup
        side="right"
        showCloseButton
        className="w-[32rem] max-w-[calc(100vw-3rem)]"
        initialFocus={body}
      >
        {props.target ? (
          <SheetFrame ref={body}>
            <PanelBody
              key={`${props.target.app ?? ""}:${props.target.text}`}
              initialApp={props.target.app}
              initialText={props.target.text}
              apps={props.apps}
              onClose={props.onClose}
            />
          </SheetFrame>
        ) : null}
      </SheetPopup>
    </Sheet>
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
  // A part with no repo named gets one picked here; a part sent or cancelled leaves the panel.
  const [chosen, setChosen] = useState<ReadonlyMap<number, string>>(new Map());
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set());
  const segments = splitSteer(text, props.apps, picked);
  const left = segments
    .map((segment, index) => ({ segment, index }))
    .filter((entry) => !gone.has(entry.index));
  const leave = (index: number) => {
    const next = new Set([...gone, index]);
    setGone(next);
    if (segments.every((_, at) => next.has(at))) props.onClose();
  };

  return (
    <>
      <SheetTitle>Steer</SheetTitle>
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        Across all repos, or pick one:
        <RepoSelect
          value={picked}
          apps={props.apps}
          any="Any repo"
          label="Which repo"
          onChange={(app) => {
            setPicked(app);
            setChosen(new Map());
            setGone(new Set());
          }}
        />
      </div>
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
      ) : picked && !text.trim() ? (
        <SteerBody app={picked} chat={null} items={[]} meta={null} bare onClose={props.onClose} />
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
                  onClose={() => leave(index)}
                />
              ) : (
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">{segment.text}</p>
              )}
            </section>
          );
        })
      )}
    </>
  );
}
