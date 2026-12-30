import * as Schema from "effect/Schema";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  PencilIcon,
} from "lucide-react";
import { useLocation } from "@tanstack/react-router";
import { type KeyboardEvent, type ReactNode, useState } from "react";

import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

import { LOOK_DOT, useOpenItem } from "../desktopHome/desktopParts";
import { type CrewMember, useItemsHome } from "../home/itemsHomeData";
import { useOneList, WordChips } from "../needs/OneList";
import { repoPart } from "../needs/oneList.logic";
import { postHub } from "../hubPost";
import { failToast, useOpenChat } from "../phoneNow/phoneParts";
import { type HomeRepo, refreshHubHome } from "../phoneRepos/phoneReposData";
import { timeAgo } from "../workItems/workItems";
import { useReleaseFlag } from "../releaseFlags";
import {
  agentHeading,
  agentWork,
  ALL_REPOS,
  crewKind,
  crewLine,
  crewText,
  type PanelCard,
  type PanelCardState,
  pickRepo,
  repoAgentCards,
  repoSteps,
  stagesLine,
  titlesLine,
  titleSetter,
} from "./repoAgentCards.logic";
import { useScreenNow } from "../useScreenNow";
import { AGENT_STATUS_WORD } from "../agentStatus";

const TITLE_MAX = 60;

const PICK_KEY = "t3-fleet:panel-repo";
const Picked = Schema.NullOr(Schema.String);

const DOT: Record<PanelCardState, string> = {
  you: LOOK_DOT.waiting,
  working: LOOK_DOT.working,
  idle: LOOK_DOT.idle,
  none: LOOK_DOT.none,
};

/** The one agent status wording ("Stopped" for an agent with no live chat). */
const ONE_WORD: Record<PanelCardState, string> = {
  you: AGENT_STATUS_WORD.you,
  working: AGENT_STATUS_WORD.working,
  idle: AGENT_STATUS_WORD.idle,
  none: AGENT_STATUS_WORD.stopped,
};

const GROUPS: ReadonlyArray<{ readonly kind: PanelCard["kind"]; readonly title: string }> = [
  // Rigo (15 Dec): tickets first, where someone is waiting on an answer.
  { kind: "ticket", title: "Tickets" },
  { kind: "agent", title: "Agents" },
  { kind: "chat", title: "Chats with Work Items" },
];

/**
 * Fleet fork: the Repos view as one repo at a time. Pick a repo (remembered), see a card per agent
 * chat: what waits on Rigo, what it's on, its Work Items by stage. Built from the hub home and the
 * Work Items summary the panel already reads, so it adds no reads of its own. "All repos" shows
 * the list the view had before.
 */
export function RepoAgentPanel(props: {
  readonly repos: ReadonlyArray<HomeRepo>;
  /** Opens a repo's page. */
  readonly onOpenRepo: (app: string) => void;
  /** After any pick (closes the phone drawer). */
  readonly onPicked?: () => void;
  /** What "All repos" shows. */
  readonly allRepos: ReactNode;
}) {
  const [remembered, setRemembered] = useLocalStorage<string | null, string | null>(
    PICK_KEY,
    null,
    Picked,
  );
  const now = useScreenNow();
  // On a repo page the picker starts on that repo; a pick made on the page holds until it changes.
  const pathname = useLocation({ select: (location) => location.pathname });
  const [pickedHere, setPickedHere] = useState<{
    readonly path: string;
    readonly app: string;
  } | null>(null);
  const choice = pickRepo(props.repos, remembered, {
    pathname,
    pickedHere: pickedHere?.path === pathname ? pickedHere.app : null,
  });
  const all = choice === ALL_REPOS;
  const app = all ? null : choice;
  const repo = props.repos.find((entry) => entry.app === app) ?? null;
  const pick = (picked: string | null) => {
    setRemembered(picked);
    setPickedHere(picked ? { path: pathname, app: picked } : null);
  };
  const steps = repoSteps(props.repos, app);
  // The repo to go back to once the order is set.
  const [orderedFrom, setOrderedFrom] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <select
          aria-label="Repo"
          value={all ? ALL_REPOS : (app ?? "")}
          onChange={(event) => pick(event.target.value || null)}
          className={cn(
            "min-w-0 flex-1 rounded-md border bg-background px-2 text-sm font-medium text-foreground in-data-[fleet-touch]:h-11",
            steps ? "h-9" : "h-8",
          )}
        >
          {props.repos.length === 0 ? <option value="">Loading the repos…</option> : null}
          {props.repos.map((entry) => (
            <option key={entry.app} value={entry.app}>
              {entry.app}
            </option>
          ))}
          <option value={ALL_REPOS}>All repos</option>
        </select>
        {steps ? (
          <div className="flex shrink-0 gap-1">
            <StepButton
              label={`Previous repo: ${steps.previous}`}
              onStep={() => pick(steps.previous)}
            >
              <ChevronLeftIcon className="size-5" />
            </StepButton>
            <StepButton label={`Next repo: ${steps.next}`} onStep={() => pick(steps.next)}>
              <ChevronRightIcon className="size-5" />
            </StepButton>
          </div>
        ) : null}
        {repo && !steps ? (
          <SharedTooltipTrigger
            side="bottom"
            label={`Open ${repo.app}'s repo page`}
            render={
              <button
                type="button"
                aria-label={`Open ${repo.app}'s repo page`}
                onClick={() => {
                  props.onPicked?.();
                  props.onOpenRepo(repo.app);
                }}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border text-muted-foreground hover:bg-muted/60 hover:text-foreground in-data-[fleet-touch]:size-11"
              />
            }
          >
            <ArrowUpRightIcon className="size-4" />
          </SharedTooltipTrigger>
        ) : null}
      </div>
      {steps ? (
        <div className="-my-1 flex items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {all
              ? "Drag the dots to set the order"
              : `${props.repos.findIndex((entry) => entry.app === app) + 1} of ${props.repos.length}`}
          </span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              if (all) return pick(orderedFrom ?? props.repos[0]?.app ?? null);
              setOrderedFrom(app);
              pick(ALL_REPOS);
            }}
          >
            {all ? "Done" : "Change order"}
          </Button>
        </div>
      ) : null}
      {all ? (
        props.allRepos
      ) : repo ? (
        <RepoCards
          repo={repo}
          now={now}
          onOpenRepo={() => props.onOpenRepo(repo.app)}
          onPicked={props.onPicked}
        />
      ) : null}
    </div>
  );
}

/** One of the two arrows beside the repo drop-down. */
function StepButton(props: {
  readonly label: string;
  readonly onStep: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={props.label}
      render={
        <button
          type="button"
          aria-label={props.label}
          onClick={props.onStep}
          className="flex h-9 w-10 cursor-pointer items-center justify-center rounded-md border bg-background text-foreground hover:bg-muted in-data-[fleet-touch]:h-11 in-data-[fleet-touch]:w-12"
        />
      }
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

function RepoCards(props: {
  readonly repo: HomeRepo;
  readonly now: Date;
  readonly onOpenRepo: () => void;
  readonly onPicked: (() => void) | undefined;
}) {
  // Only the hub's Needs you list puts a card on Rigo.
  const list = useOneList();
  const cards = repoAgentCards(
    props.repo,
    useItemsHome(),
    props.now.getTime(),
    repoPart(list, props.repo.app),
  );
  if (cards.length === 0)
    return <p className="px-2 py-4 text-xs text-muted-foreground">No agent chats in this repo.</p>;
  return (
    <div className="flex flex-col gap-2" aria-label={`${props.repo.app}'s agent cards`}>
      {GROUPS.map((group) => {
        const shown = cards.filter((card) => card.kind === group.kind);
        if (shown.length === 0) return null;
        return (
          <section key={group.kind} className="flex flex-col gap-1">
            <h3 className="px-0.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
              {group.title}
            </h3>
            <ul className="flex flex-col gap-1">
              {shown.map((card) => (
                <li key={card.key}>
                  <AgentCard
                    app={props.repo.app}
                    card={card}
                    words={ONE_WORD}
                    now={props.now}
                    onOpenRepo={props.onOpenRepo}
                    onPicked={props.onPicked}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AgentCard(props: {
  readonly app: string;
  readonly card: PanelCard;
  readonly words: Record<PanelCardState, string>;
  readonly now: Date;
  readonly onOpenRepo: () => void;
  readonly onPicked: (() => void) | undefined;
}) {
  const { card } = props;
  const openChat = useOpenChat();
  // Rigo (15 Dec): the card of the chat that's open stands out.
  const route = useThreadRouteTarget();
  const active =
    card.threadId !== null &&
    route?.kind === "server" &&
    route.threadRef.threadId === card.threadId;
  const openItem = useOpenItem();
  const titled = card.agent;
  const [editing, setEditing] = useState(false);
  const heading = titled ? agentHeading(titled) : card.title;
  const setter = titled ? titleSetter(titled, card.threadId) : null;
  // "building" only for items a working helper is on; the rest are "with the agent".
  const split = useReleaseFlag("cb1825a18440-ok");
  const work = split ? agentWork(card) : null;
  const stages = stagesLine(card.stages, work ?? undefined);
  const building = titlesLine(work ? work.buildingTitles : card.inWork);
  const withAgent = work ? titlesLine(work.withAgentTitles) : null;
  const testing = titlesLine(card.inTest);
  const when = card.lastAt ? timeAgo(card.lastAt, props.now) : null;
  const open = () => {
    props.onPicked?.();
    if (card.threadId) openChat(card.threadId, card.environmentId);
    else props.onOpenRepo();
  };
  const question = card.question;
  const more = card.moreQuestions > 0 ? ` · +${card.moreQuestions} more` : "";
  const hover = [
    titled
      ? `${titled.letter} · ${titled.name}${titled.title ? `: ${titled.title.text}` : ""}`
      : card.title,
    titled?.title && setter
      ? `Title set by ${setter} ${timeAgo(titled.title.at, props.now)}`
      : null,
    props.words[card.state] + (when ? ` · ${when}` : ""),
    card.on ? `On: ${card.on}` : null,
    stages,
    building ? `Building: ${building}` : null,
    withAgent ? `With the agent: ${withAgent}` : null,
    testing ? `To test: ${testing}` : null,
    card.running ? "A run is going on its machine" : null,
    card.threadId ? null : "Opens the repo page",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div
      className={cn(
        "flex flex-col rounded-md border bg-card text-card-foreground",
        question ? "border-warning/70" : "border-border",
        active && "bg-primary/8 ring-2 ring-primary/60",
      )}
      aria-current={active ? "page" : undefined}
    >
      {titled && editing ? (
        <TitleEditor
          app={props.app}
          role={titled.role}
          letter={titled.letter}
          initial={titled.title?.text ?? ""}
          name={titled.name}
          onDone={() => setEditing(false)}
        />
      ) : (
        <div className="group/agent relative">
          <SharedTooltipTrigger
            side="right"
            label={<span className="whitespace-pre-line">{hover}</span>}
            render={
              <button
                type="button"
                onClick={open}
                className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-muted/60 in-data-[fleet-touch]:min-h-12 in-data-[fleet-touch]:justify-center in-data-[fleet-touch]:py-2 ipad:pe-10"
              />
            }
          >
            <span className={cn("flex gap-1.5", titled?.title ? "items-start" : "items-center")}>
              <span
                aria-label={props.words[card.state]}
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  DOT[card.state],
                  titled?.title && "mt-1.5",
                )}
              />
              {titled ? <AgentLetterBadge letter={titled.letter} name={titled.name} /> : null}
              <span
                className={cn(
                  "min-w-0 flex-1 text-sm font-medium",
                  titled?.title ? "line-clamp-2 leading-snug" : "truncate",
                )}
              >
                {heading}
              </span>
              {titled?.title ? null : (
                <CardMeta running={card.running} when={when} titled={titled !== null} />
              )}
              {titled ? (
                <span
                  aria-hidden
                  className={cn(
                    "w-5 shrink-0",
                    titled.title ? "block" : "hidden in-data-[fleet-touch]:block",
                  )}
                />
              ) : null}
            </span>
            {titled?.title ? (
              <span className="flex items-center gap-1.5 ps-3.5">
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {titled.name}
                </span>
                <CardMeta running={card.running} when={when} titled={false} />
              </span>
            ) : null}
            {card.waiting ? (
              <WordChips words={card.waiting.words} total={card.waiting.total} className="ps-3.5" />
            ) : null}
            {card.on ? (
              <span className="truncate ps-3.5 text-xs text-muted-foreground">On: {card.on}</span>
            ) : null}
            {stages ? (
              <span className="truncate ps-3.5 text-xs text-muted-foreground">{stages}</span>
            ) : null}
            {building ? (
              <span className="truncate ps-3.5 text-xs text-muted-foreground">
                Building: {building}
              </span>
            ) : null}
            {withAgent ? (
              <span className="truncate ps-3.5 text-xs text-muted-foreground">
                With the agent: {withAgent}
              </span>
            ) : null}
            {testing ? (
              <span className="truncate ps-3.5 text-xs text-muted-foreground">
                To test: {testing}
              </span>
            ) : null}
            {!card.on && !stages && !question ? (
              <span className="truncate ps-3.5 text-xs text-muted-foreground">
                {props.words[card.state]}
              </span>
            ) : null}
          </SharedTooltipTrigger>
          {titled ? (
            <SharedTooltipTrigger
              side="right"
              label="Edit what it's working on"
              render={
                <button
                  type="button"
                  aria-label={`Edit ${titled.name}'s title`}
                  onClick={() => setEditing(true)}
                  className="absolute top-1 right-1 flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 group-hover/agent:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 in-data-[fleet-touch]:opacity-100 ipad:size-9 ipad:opacity-100"
                />
              }
            >
              <PencilIcon className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
        </div>
      )}
      <CrewList card={card} onPicked={props.onPicked} />
      {question ? (
        <SharedTooltipTrigger
          side="right"
          label={
            <span className="whitespace-pre-line">
              {question.text + more + (question.number === null ? "\nOpens the chat" : "")}
            </span>
          }
          render={
            <button
              type="button"
              onClick={() => {
                props.onPicked?.();
                if (question.number !== null && card.threadId)
                  openItem(
                    { threadId: card.threadId, environmentId: card.environmentId },
                    question.number,
                  );
                else open();
              }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-1.5 rounded-b-md border-t border-warning/40 bg-warning-surface px-2 py-1 text-left text-xs font-medium hover:bg-warning/20 in-data-[fleet-touch]:min-h-11",
                question.urgent ? "text-destructive" : "text-warning-foreground",
              )}
            />
          }
        >
          <CircleHelpIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{question.text}</span>
          {card.moreQuestions > 0 ? (
            <span className="shrink-0 text-2xs">+{card.moreQuestions}</span>
          ) : null}
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

const CREW_DOT: Record<string, string> = {
  working: LOOK_DOT.working,
  waiting: LOOK_DOT.idle,
  done: "bg-success",
};
const CREW_WORD: Record<string, string> = { working: "working", waiting: "waiting", done: "done" };

/** The card's Helpers line; it opens to one row per helper, each opening its chat. */
function CrewList(props: {
  readonly card: PanelCard;
  readonly onPicked: (() => void) | undefined;
}) {
  const { card } = props;
  const [open, setOpen] = useState(false);
  const openChat = useOpenChat();
  const line = crewLine(card);
  if (!line) return null;
  const working = card.crew.some((member) => member.state === "working");
  return (
    <div className="border-t border-border/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-1.5 px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60 in-data-[fleet-touch]:min-h-11"
      >
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            working ? LOOK_DOT.working : LOOK_DOT.idle,
          )}
        />
        <span className="shrink-0 font-medium text-foreground">Helpers</span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            card.helperAsks > 0 && "text-warning-foreground",
          )}
        >
          {line}
        </span>
        <ChevronDownIcon
          className={cn("size-3 shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <ul className="flex flex-col pb-1">
          {card.crew.map((member) => (
            <li key={member.thread}>
              <CrewRow
                member={member}
                onOpen={() => {
                  props.onPicked?.();
                  openChat(member.thread, null);
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CrewRow(props: { readonly member: CrewMember; readonly onOpen: () => void }) {
  const { member } = props;
  const text = crewText(member);
  const asks = member.asks ?? 0;
  const word = asks > 0 ? "asks you" : (CREW_WORD[member.state] ?? member.state);
  return (
    <SharedTooltipTrigger
      side="right"
      label={
        <span className="whitespace-pre-line">
          {[
            `${crewKind(member.kind)} · ${word}`,
            text,
            member.title && member.title !== text ? `Chat: ${member.title}` : null,
            "Opens its chat",
          ]
            .filter(Boolean)
            .join("\n")}
        </span>
      }
      render={
        <button
          type="button"
          onClick={props.onOpen}
          className="flex w-full cursor-pointer items-center gap-1.5 py-0.5 ps-5 pe-2 text-left text-xs hover:bg-muted/60 in-data-[fleet-touch]:min-h-11"
        />
      }
    >
      <span
        aria-label={word}
        className={cn("size-1.5 shrink-0 rounded-full", CREW_DOT[member.state] ?? LOOK_DOT.idle)}
      />
      <span className="shrink-0 text-muted-foreground">{crewKind(member.kind, true)}</span>
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <span
        className={cn(
          "shrink-0 text-2xs",
          asks > 0 ? "font-medium text-warning-foreground" : "text-muted-foreground",
        )}
      >
        {word}
      </span>
    </SharedTooltipTrigger>
  );
}

/** A repo agent's letter: F front-end developer, D developer, M maintenance. */
function AgentLetterBadge(props: { readonly letter: string; readonly name: string }) {
  return (
    <span
      aria-label={props.name}
      className="flex size-4.5 shrink-0 items-center justify-center rounded bg-primary/12 text-2xs leading-none font-bold text-primary"
    >
      {props.letter}
    </span>
  );
}

/** The card's title in place: Enter saves it on the hub, Esc cancels, empty goes back to the name. */
function TitleEditor(props: {
  readonly app: string;
  readonly role: string;
  readonly letter: string;
  readonly name: string;
  readonly initial: string;
  readonly onDone: () => void;
}) {
  const [text, setText] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const save = () => {
    if (busy) return;
    if (text.trim() === props.initial.trim()) return props.onDone();
    setBusy(true);
    void postHub(`/fleet/records/${encodeURIComponent(props.app)}/${props.role}/title`, {
      title: text.trim(),
    })
      .then(() => {
        props.onDone();
        return refreshHubHome();
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      props.onDone();
    }
  };
  return (
    <div className="flex items-center gap-1.5 px-2 py-1.5">
      <AgentLetterBadge letter={props.letter} name={props.name} />
      <Input
        autoFocus
        size="sm"
        value={text}
        maxLength={TITLE_MAX}
        disabled={busy}
        aria-label={`What ${props.name} is working on`}
        placeholder={`${props.name}: what it's working on`}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={props.onDone}
        className="min-w-0 flex-1"
      />
    </div>
  );
}

/** A card's Running tag and how long ago; on a titled card the pencil takes the time's place on hover. */
function CardMeta(props: {
  readonly running: boolean;
  readonly when: string | null;
  readonly titled: boolean;
}) {
  return (
    <>
      {props.running ? (
        <span className="shrink-0 rounded-full bg-info/15 px-1.5 text-3xs leading-4 font-semibold text-info-foreground">
          {AGENT_STATUS_WORD.working}
        </span>
      ) : null}
      {props.when ? (
        <span
          className={cn(
            "shrink-0 text-2xs text-muted-foreground",
            props.titled && "group-hover/agent:invisible",
          )}
        >
          {props.when}
        </span>
      ) : null}
    </>
  );
}
