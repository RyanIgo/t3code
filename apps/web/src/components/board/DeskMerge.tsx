/**
 * Fleet fork: the Merge page, one ready PR on its own screen and address. Everything is on the
 * left: what ships, the gates, then Merge now, Merge when I next release, or Delay. Nothing
 * merges by itself: the release list waits for his "Release now".
 */
import { type ReactNode, useState } from "react";

import type { CardChatState } from "./boardCards.logic";
import { mergePageUrl } from "./deskChat.logic";
import type { DeskItem } from "./desk.logic";
import { releaseList, type DeskNotes } from "./deskNotes.logic";
import { saveMergeAsked, saveReleaseMark } from "./deskNotesStore";
import { DeskHeading, openExternal } from "./DeskParts";
import type { DeskPr } from "./deskPrs.logic";
import { useSendToChat } from "./deskSend";
import { type SheetSummary, sheetsTestingPr, testPageUrl, useHubSheets } from "./deskSheets";
import { MergeProgress, SentState, StageBar } from "./DeskStage";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const nowIso = () => new Date().toISOString();

const mergeAsk = (pr: DeskPr, note: string) =>
  `Rigo approved merging ${pr.url} now. Merge it (gh pr merge --merge), watch its deploy, and reply in one line with what's live.${note ? `\n\nRigo's note: ${note}` : ""}`;

export function MergePage(props: {
  readonly url: string;
  readonly pr: DeskPr | null;
  /** Every open PR, for releasing the whole list at once. */
  readonly prs: ReadonlyArray<DeskPr>;
  /** Who merges a PR: its own chat, else its app's planner. */
  readonly mergerOf: (pr: DeskPr) => CardChatState | null;
  readonly appOfSheet: (sheet: SheetSummary) => string;
  readonly notes: DeskNotes;
  readonly onOpenChat: (chat: CardChatState) => void;
  readonly onOpenItem: (item: DeskItem) => void;
  readonly onDelay: (pr: DeskPr, until: string) => void;
  readonly onBoard: () => void;
}) {
  const sendToChat = useSendToChat();
  const sheets = useHubSheets();
  const [note, setNote] = useState("");
  const [delay, setDelay] = useState("");
  const [sheetAsked, setSheetAsked] = useState(false);
  // Kept with the PR as it was, since the open-PR list drops it once it merges.
  const [sent, setSent] = useState<{
    at: string;
    what: string;
    one: boolean;
    pr: DeskPr | null;
  } | null>(null);
  const { pr } = props;
  const merger = pr ? props.mergerOf(pr) : null;
  const onList = props.notes.releases[props.url]?.onList === true;
  const listed = releaseList(props.notes);
  const ref = pr ? `${pr.repo.split("/").pop()}#${pr.number}` : "PR";
  const bar = (
    <StageBar
      stage="Merge"
      title={pr ? `${ref}: ${pr.title}` : "Pull request"}
      app={pr?.app ?? null}
      address={mergePageUrl(props.url)}
      more={[
        {
          label: "Open it on GitHub (if this screen can't load it)",
          onClick: () => openExternal(props.url),
        },
        ...(merger
          ? [{ label: "Open the chat that merges it", onClick: () => props.onOpenChat(merger) }]
          : []),
      ]}
      onBoard={props.onBoard}
    />
  );
  const frame = (body: ReactNode) => (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-2 border-b border-border py-2 ps-11 pe-3">
        {bar}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4 text-sm">{body}</div>
      </div>
    </div>
  );
  if (sent) {
    return frame(
      <>
        <DeskHeading>Nothing needed from you</DeskHeading>
        <SentState
          at={sent.at}
          what={sent.what}
          who={merger ? "The chat that merges it" : "The chat"}
          chat={merger}
          onNext={props.onBoard}
          {...(merger ? { onOpenResult: () => props.onOpenChat(merger) } : {})}
        />
        {sent.one && sent.pr ? (
          <MergeProgress
            repo={sent.pr.repo}
            number={sent.pr.number}
            askedAt={sent.at}
            who={merger ? "the chat" : "its chat"}
            chat={merger}
            {...(merger ? { onOpenChat: () => props.onOpenChat(merger) } : {})}
          />
        ) : null}
      </>,
    );
  }
  if (!pr) {
    return frame(
      <p className="text-muted-foreground">
        This pull request isn't open any more: it was merged or closed.
      </p>,
    );
  }
  const tested = sheetsTestingPr(sheets, pr, props.appOfSheet);
  const sheetGate = tested[0] ?? null;
  const sheetPassed =
    sheetGate !== null &&
    sheetGate.counts.fail + sheetGate.counts.blocked === 0 &&
    sheetGate.counts.pass + sheetGate.counts.skip >= sheetGate.counts.total;
  const gates = [
    {
      name: "Automated checks",
      // Unreadable (null) doesn't block: the hub's token can't see checks; he looks on GitHub.
      ok: pr.checks === "passing" || pr.checks === "none" || pr.checks === null,
      warn: pr.checks === null,
      text:
        pr.checks === "passing"
          ? "All pass"
          : pr.checks === "none"
            ? "This repo runs none"
            : pr.checks === "failing"
              ? "Failing"
              : pr.checks === "pending"
                ? "Still running"
                : "The hub can't read them: look on GitHub before merging",
      link: { label: "See them ↗", url: `${pr.url}/checks` },
    },
    {
      name: "Your test sheet",
      ok: sheetPassed,
      text: sheetGate
        ? `${sheetGate.counts.pass} of ${sheetGate.counts.total} passed${sheetGate.counts.fail ? `, ${sheetGate.counts.fail} failed` : ""}`
        : "No test sheet for this PR",
      link: sheetGate ? { label: "Open the sheet ↗", url: testPageUrl(sheetGate.id) } : null,
      warn: false,
    },
    {
      name: "Conflicts with main",
      ok: pr.mergeable === "mergeable",
      text:
        pr.mergeable === "conflicting"
          ? "Conflicts: the chat must rebase"
          : pr.mergeable === "mergeable"
            ? "None"
            : "Not known yet",
      link: null,
      warn: false,
    },
  ];
  const green = gates.every((gate) => gate.ok);
  // No sheet at all isn't something the chat fixes on its own: he asks for one or merges without.
  const sheetMissing =
    sheetGate === null && gates.every((gate) => gate.ok || gate.name === "Your test sheet");
  const askForSheet = async () => {
    if (!merger) return;
    const ok = await sendToChat(
      merger,
      `Publish a test sheet for ${ref} (${pr.url}) so I can test it before merging: put "PR #${pr.number}" in its title, with the app's URL and the command that starts it.`,
    );
    if (ok) setSheetAsked(true);
  };
  const mergeNow = async () => {
    if (!merger) return;
    const ok = await sendToChat(merger, mergeAsk(pr, note.trim()));
    if (ok) {
      saveMergeAsked(pr.url, pr.title);
      setSent({ at: nowIso(), what: `merge ${ref} now`, one: true, pr });
    }
  };
  const releaseAll = async () => {
    let count = 0;
    for (const entry of listed) {
      const listedPr = props.prs.find((candidate) => candidate.url === entry.url);
      const chat = listedPr ? props.mergerOf(listedPr) : null;
      if (!listedPr || !chat) continue;
      if (await sendToChat(chat, mergeAsk(listedPr, ""))) {
        saveMergeAsked(listedPr.url, listedPr.title);
        count += 1;
      }
    }
    setSent({
      at: nowIso(),
      what: `release: merge the ${count} PRs on your list`,
      one: false,
      pr: null,
    });
  };
  return frame(
    <>
      <section className="flex flex-col gap-0.5">
        <DeskHeading>
          {green ? "Required from you · 1 choice · about 1 min" : "Not ready to merge yet"}
        </DeskHeading>
        <span>
          {green
            ? "All gates are green. Merge now, put it on your release list, or delay it."
            : sheetMissing
              ? "No test sheet for it yet. Ask its chat for one, or merge without one."
              : "A gate below isn't green. The chat fixes it; this comes back to Now when it is."}
        </span>
      </section>
      <section className="flex flex-col gap-1">
        <DeskHeading>What ships</DeskHeading>
        <span className="font-medium">{pr.title}</span>
        {pr.item ? (
          <Button
            size="xs"
            variant="ghost"
            className="self-start"
            onClick={() => pr.item && props.onOpenItem(pr.item)}
          >
            The item: {pr.item.title}
          </Button>
        ) : null}
      </section>
      <section className="flex flex-col gap-1.5">
        <DeskHeading>Gates</DeskHeading>
        <ol className="flex flex-col gap-1.5">
          {gates.map((gate, index) => (
            <li
              key={gate.name}
              className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2"
            >
              <span className="text-xs text-muted-foreground">{index + 1}</span>
              <span className="font-medium">{gate.name}</span>
              <Badge variant={gate.ok && !gate.warn ? "success" : "warning"} size="sm">
                {gate.warn ? "?" : gate.ok ? "✓" : "✕"} {gate.text}
              </Badge>
              <span className="flex-1" />
              {gate.name === "Your test sheet" && sheetMissing && merger ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={sheetAsked}
                  onClick={() => void askForSheet()}
                >
                  {sheetAsked ? "Asked ✓" : "Ask its chat for a sheet"}
                </Button>
              ) : null}
              {gate.link ? (
                <Button
                  size="xs"
                  variant="ghost"
                  render={<a href={gate.link.url} target="_blank" rel="noreferrer" />}
                >
                  {gate.link.label}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
      <section className="flex flex-col gap-1.5">
        <label htmlFor="merge-note" className="text-xs font-medium">
          Your comments or steering (optional, sent with Merge now)
        </label>
        <Textarea
          id="merge-note"
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </section>
      <section aria-label="Your answer" className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-5 text-xs text-muted-foreground">1</span>
          <Button
            size="sm"
            disabled={!(green || sheetMissing) || !merger}
            onClick={() => void mergeNow()}
          >
            {green ? "Merge now" : sheetMissing ? "Merge without a sheet" : "Merge now"}
          </Button>
          <span className="text-xs text-muted-foreground">
            {merger
              ? "Its chat merges it and tells you what's live."
              : "No chat can merge it; open it on GitHub from ⋯ More."}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-5 text-xs text-muted-foreground">2</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => saveReleaseMark(pr.url, pr.title, !onList)}
          >
            {onList ? "Take it off the release list" : "Merge when I next release"}
          </Button>
          <span className="text-xs text-muted-foreground">
            {onList
              ? "On your release list. Nothing merges until you press Release now."
              : "Adds it to your release list; nothing merges by itself."}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-5 text-xs text-muted-foreground">3</span>
          <Input
            type="date"
            size="sm"
            aria-label="Delay until"
            className="w-40"
            value={delay}
            onChange={(event) => setDelay(event.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!delay}
            onClick={() => props.onDelay(pr, new Date(`${delay}T08:00:00`).toISOString())}
          >
            Delay until then
          </Button>
          <span className="text-xs text-muted-foreground">It comes back to Now that morning.</span>
        </div>
      </section>
      {listed.length > 0 ? (
        <section className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 p-3">
          <DeskHeading>Your release list · {listed.length}</DeskHeading>
          <ol className="flex flex-col gap-0.5">
            {listed.map((entry, index) => (
              <li key={entry.url}>
                {index + 1} · {entry.title || entry.url}
              </li>
            ))}
          </ol>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => void releaseAll()}
          >
            Release now: merge all {listed.length}
          </Button>
        </section>
      ) : null}
    </>,
  );
}
