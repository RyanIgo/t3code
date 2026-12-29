import { ChevronRightIcon, RocketIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { cn } from "~/lib/utils";

import { OtherChatsList, SupportChatsList } from "../chatRole/ChatRoleSelect";
import { linkClick } from "../fleetLinks";
import { useMachines } from "../machines/MachineHealth";
import { useHubUpdates } from "../machines/machineUpdates";
import { useReleaseFlag } from "../releaseFlags";
import { releaseCandidates, useDeploysLink } from "../workItems/RepoReleases";
import {
  RELEASE_SCREEN_FLAG,
  releaseChatOf,
  releaseLine,
  releaseMachines,
} from "../workItems/releaseScreen";
import { type Agent, type AgentChat, agentChat, type RepoPage } from "../phoneRepos/phoneReposData";
import { Linked } from "../workItems/LinkedText";
import { type Deploy, timeAgo } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import { cardThreadIds, type ChatData, RepoCards } from "./RepoCards";
import { useOneList, WordChips } from "../needs/OneList";
import { batchesIn, repoPart } from "../needs/oneList.logic";
import {
  type AgentGlance,
  agentGlance,
  type DeployGlance,
  deployGlance,
  type MachineState,
  machineStates,
} from "./repoGlance.logic";
import { useScreenNow } from "../useScreenNow";
import { otherChatsLine } from "./repoGlance.logic";
import { Tip } from "../TipButton";
import { openYourTurn, useTurnCount } from "../yourTurn/YourTurnDrawer";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";

/**
 * Fleet fork: the agents-first repo page, behind its release flag. Row 1: the tickets, then
 * the summary numbers and the deploy box. Row 2: one card per agent, each a glance that opens a
 * pop-up with its detail; a row in that pop-up (a question, an alert, a helper) opens its own.
 * Backlog and Work Items sit behind buttons in the page header (DesktopRepoPage), unchanged.
 */
export function RepoGlance(props: { readonly page: RepoPage; readonly more: ReactNode }) {
  const nowMs = useScreenNow().getTime();
  // The cards also read each open ticket's chat.
  const threadIds = cardThreadIds(props.page, nowMs);
  return (
    <WithChats threadIds={threadIds}>
      {(data) => <GlanceBody {...props} data={data} nowMs={nowMs} />}
    </WithChats>
  );
}

/** Each agent chat's Work Items, read live (one store per chat), handed down together. */
function WithChats(props: {
  readonly threadIds: ReadonlyArray<string>;
  readonly children: (data: ReadonlyMap<string, ChatData>) => ReactNode;
}) {
  const collect = (at: number, acc: ReadonlyMap<string, ChatData>): ReactNode => {
    const threadId = props.threadIds[at];
    if (threadId === undefined) return props.children(acc);
    return (
      <ChatReader
        key={threadId}
        threadId={threadId}
        render={(data) => collect(at + 1, new Map([...acc, [threadId, data]]))}
      />
    );
  };
  return <>{collect(0, new Map())}</>;
}

function ChatReader(props: {
  readonly threadId: string;
  readonly render: (data: ChatData) => ReactNode;
}) {
  const { items, meta, loaded } = useWorkItems(props.threadId);
  return <>{props.render({ items, meta, loaded })}</>;
}

interface AgentView {
  readonly agent: Agent;
  readonly chat: AgentChat | null;
  readonly glance: AgentGlance | null;
  readonly loaded: boolean;
}

function GlanceBody(props: {
  readonly page: RepoPage;
  readonly more: ReactNode;
  readonly data: ReadonlyMap<string, ChatData>;
  readonly nowMs: number;
}) {
  const { page, data, nowMs } = props;
  const now = new Date(nowMs);
  const views: ReadonlyArray<AgentView> = page.roster.map((agent) => {
    const chat = agentChat(agent, nowMs);
    const read = chat ? data.get(chat.threadId) : undefined;
    return {
      agent,
      chat,
      glance: read ? agentGlance(read.items, read.meta, now) : null,
      loaded: read?.loaded ?? false,
    };
  });
  const deploys = deployGlance([...data.values()].map((entry) => entry.meta));
  const updates = useHubUpdates();
  const sidebarMachines = useMachines();
  const oneScreen = useReleaseFlag(RELEASE_SCREEN_FLAG);
  // The machines as the sidebar lists them, so both say the same.
  const machines = oneScreen
    ? releaseMachines(sidebarMachines, updates)
    : machineStates(updates, nowMs);
  const candidates = releaseCandidates(page, nowMs);
  const releaseRead = releaseChatOf(
    candidates.flatMap((chat) => {
      const read = data.get(chat.threadId);
      return read?.loaded ? [{ chat, meta: read.meta }] : [];
    }),
  );
  const glances = views.flatMap((view) => (view.glance ? [view.glance] : []));
  // This repo's part of the one list, the only count of what needs Rigo.
  const list = repoPart(useOneList(), page.app);
  // Your turn's own number for this repo, and a press opens Your turn.
  const oneCount = useReleaseFlag(ONE_COUNT_FLAG);
  const turnHere = useTurnCount({ app: page.app });
  const stats = {
    needsYou: oneCount ? turnHere : list.total,
    helpers: glances.reduce((sum, g) => sum + g.helpers.length, 0),
    building: glances.reduce((sum, g) => sum + g.helpers.filter((h) => !h.waiting).length, 0),
    open: glances.reduce((sum, g) => sum + g.open, 0),
    toTest: glances.reduce((sum, g) => sum + g.counts.test, 0),
    now: page.backlog.now.length,
    backlog: page.backlog.now.length + page.backlog.next.length + page.backlog.later.length,
  };
  const summary = (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Summary">
      <h2 className="text-sm font-semibold">Summary</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {oneCount ? (
          <Tip tip="Opens Your turn">
            <button
              type="button"
              onClick={() => openYourTurn(null)}
              className="cursor-pointer rounded-xl text-left hover:ring-1 hover:ring-ring/50"
            >
              <Stat value={stats.needsYou} label="waiting on you" tone="you" />
            </button>
          </Tip>
        ) : (
          <Stat
            value={stats.needsYou}
            label="waiting on you"
            tone="you"
            chips={<WordChips words={list.words} total={list.total} noNumber />}
          />
        )}
        <Stat
          value={stats.helpers}
          label={`helper${stats.helpers === 1 ? "" : "s"} · ${stats.building} building`}
        />
        <Stat
          value={stats.open}
          label={`open item${stats.open === 1 ? "" : "s"} · ${stats.toTest} to test`}
        />
        <Stat value={stats.now} label={`backlog Now · ${stats.backlog} open`} />
      </div>
      <DeployBox
        deploys={deploys}
        machines={machines}
        now={now}
        toApprove={list ? batchesIn(list) : null}
        release={
          oneScreen
            ? {
                chat: releaseRead?.chat ?? candidates[0] ?? null,
                line: releaseRead ? releaseLine(releaseRead.meta, now) : null,
              }
            : null
        }
      />
    </section>
  );
  // Agents, then tickets, as one kind of card; the summary and deploys below them.
  return (
    <>
      <RepoCards page={page} data={data} nowMs={nowMs} list={list} />
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        {summary}
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Other chats</h2>
          <OtherChatsCard page={page} />
        </div>
      </div>
      {props.more}
    </>
  );
}

function Stat(props: {
  readonly value: number;
  readonly label: string;
  readonly tone?: "you";
  readonly chips?: ReactNode;
}) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2">
      <div
        className={cn(
          "text-2xl leading-tight font-bold",
          props.tone === "you" && props.value > 0 && "text-guest-foreground",
        )}
      >
        {props.value}
      </div>
      <div className="truncate text-xs text-muted-foreground">{props.label}</div>
      {props.chips ? <div className="mt-1">{props.chips}</div> : null}
    </div>
  );
}

function Avatar(props: { readonly text: string; readonly muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold",
        props.muted ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
      )}
    >
      {props.text}
    </span>
  );
}

function CountPill(props: {
  readonly count: number;
  readonly label: string;
  readonly tone: "you" | "alert" | "info" | "plain";
}) {
  return (
    <span
      className={cn(
        "rounded-full px-2 text-2xs leading-5 font-semibold whitespace-nowrap",
        props.tone === "you" && props.count > 0 && "bg-guest/15 text-guest-foreground",
        props.tone === "alert" && props.count > 0 && "bg-destructive/12 text-destructive",
        props.tone === "info" && props.count > 0 && "bg-info/12 text-info-foreground",
        (props.tone === "plain" || props.count === 0) && "bg-muted text-muted-foreground",
      )}
    >
      {props.count} {props.label}
    </span>
  );
}

/** Support and other chats as one card; the role lists open in a pop-up. */
function OtherChatsCard(props: { readonly page: RepoPage }) {
  const [open, setOpen] = useState(false);
  const other = props.page.otherChats ?? [];
  const support = props.page.support ?? [];
  const working = other.filter((chat) => chat.working).length;
  const named = useReleaseFlag(ONE_COUNT_FLAG);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex cursor-pointer flex-col gap-2 rounded-xl border bg-muted/40 p-3 text-left hover:border-ring/60"
      >
        <span className="flex items-center gap-2.5">
          <Avatar text={String(other.length + support.length)} muted />
          <span className="min-w-0">
            <span className="block font-semibold">Other chats</span>
            <span className="block text-xs text-muted-foreground">
              {named
                ? otherChatsLine(other.length, support.length)
                : `${other.length} other · ${support.length} support`}
            </span>
          </span>
        </span>
        <span className="flex flex-wrap gap-1">
          <CountPill count={working} label="working" tone="info" />
        </span>
        {other.length > 0 ? (
          <span className="line-clamp-3 text-xs text-muted-foreground">
            {other
              .slice(0, 5)
              .map((chat) => chat.title)
              .join(" · ")}
          </span>
        ) : null}
        <span className="mt-auto flex items-center justify-end text-2xs font-semibold text-primary">
          Open <ChevronRightIcon className="size-3.5" />
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup bottomStickOnMobile={false} className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Other chats · {props.page.app}</DialogTitle>
            <DialogDescription>Set a chat's role here.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <section>
                <h3 className="mb-1 text-sm font-semibold">Support · {support.length}</h3>
                <SupportChatsList page={props.page} />
              </section>
              <section>
                <h3 className="mb-1 text-sm font-semibold">Other chats · {other.length}</h3>
                <OtherChatsList page={props.page} />
              </section>
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

const MACHINE_DOT: Record<MachineState["tone"], string> = {
  ok: "bg-success",
  busy: "bg-info",
  behind: "bg-warning",
  off: "bg-border",
};

const BOX =
  "flex flex-col gap-1 rounded-xl border bg-card px-3 py-2 text-left hover:border-ring/60";

const deployTime = (deploy: Deploy) => deploy.finishedAt ?? deploy.startedAt ?? deploy.requestedAt;

/** The deploy box in row 1: the deploy going or the last one, approvals, and machines. */
function DeployBox(props: {
  readonly deploys: DeployGlance;
  readonly machines: ReadonlyArray<MachineState>;
  readonly now: Date;
  /** The batches waiting on Rigo by the one list; null with it off. */
  readonly toApprove: number | null;
  /** The box opens this chat's Deploys and says where releases stand; null with it off. */
  readonly release: { readonly chat: AgentChat | null; readonly line: string | null } | null;
}) {
  const { deploys, machines, release } = props;
  const toApprove = props.toApprove ?? deploys.toApprove.length;
  const [open, setOpen] = useState(false);
  const link = useDeploysLink();
  const target = release?.chat ?? null;
  const env = target?.environmentId ?? null;
  const head = deploys.open ?? deploys.recent[0] ?? null;
  const batch = head ? deploys.batchOf(head) : null;
  const current = machines.filter((m) => m.tone === "ok").length;
  const others = machines.filter((m) => m.tone !== "ok");
  const body = (
    <>
      <span className="flex items-center gap-2 text-sm">
        <RocketIcon
          className={cn(
            "size-4 text-primary",
            deploys.open?.status === "running" && "animate-pulse",
          )}
        />
        <span className="font-semibold">Deploys</span>
        {head && !release ? (
          <span
            className={cn(
              "rounded-full px-2 text-2xs leading-5 font-semibold",
              head.status === "failed"
                ? "bg-destructive/12 text-destructive"
                : head.status === "done"
                  ? "bg-success/12 text-success-foreground"
                  : "bg-info/12 text-info-foreground",
            )}
          >
            {deploys.nameOf(head)} {STATUS_WORD[head.status]} {timeAgo(deployTime(head), props.now)}
          </span>
        ) : null}
        <span className="ms-auto text-2xs text-muted-foreground">
          {release
            ? target
              ? "Open Deploys ›"
              : ""
            : `${toApprove > 0 ? `${toApprove} ready to deploy` : "nothing to deploy"} ›`}
        </span>
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {release?.line ??
          (head
            ? batch
              ? batch.summary
              : (head.summary ?? head.steps.at(-1)?.text ?? "")
            : "No deploys yet")}
      </span>
      {machines.length > 0 ? (
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
          <span className="flex items-center gap-1">
            <span aria-hidden className="size-2 rounded-full bg-success" /> {current}{" "}
            {current === 1 ? "machine" : "machines"} current
          </span>
          {others.map((m) => (
            <span key={m.machine} className="flex items-center gap-1">
              <span aria-hidden className={cn("size-2 rounded-full", MACHINE_DOT[m.tone])} />
              {m.machine}: {m.text.toLowerCase()}
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
  return (
    <>
      {release ? (
        target ? (
          <a
            href={link.hrefOf(target.threadId, env)}
            onClick={linkClick(() => link.open(target.threadId, env))}
            className={BOX}
          >
            {body}
          </a>
        ) : (
          <div className={BOX}>{body}</div>
        )
      ) : (
        <button type="button" onClick={() => setOpen(true)} className={cn(BOX, "cursor-pointer")}>
          {body}
        </button>
      )}
      <DeploysDialog
        open={open}
        onClose={() => setOpen(false)}
        deploys={deploys}
        machines={machines}
        now={props.now}
      />
    </>
  );
}

const STATUS_WORD: Record<Deploy["status"], string> = {
  requested: "asked for",
  queued: "goes next",
  running: "running",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
};

function DeploysDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly deploys: DeployGlance;
  readonly machines: ReadonlyArray<MachineState>;
  readonly now: Date;
}) {
  const { deploys } = props;
  const [picked, setPicked] = useState<string | null>(null);
  const shown =
    [deploys.open, ...deploys.recent].find((deploy) => deploy?.id === picked) ??
    deploys.open ??
    deploys.recent[0] ??
    null;
  const list = deploys.open ? [deploys.open, ...deploys.recent] : deploys.recent;
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup bottomStickOnMobile={false} className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Deploys</DialogTitle>
          <DialogDescription>
            Press Deploy on the next release in the dev thread's Work Items (Deploys).
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <section>
                <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                  Next release
                </h3>
                {deploys.next.map((next) => (
                  <p key={next.number} className="text-sm">
                    Release {next.number}: {next.items.map((n) => `#${n}`).join(", ")}
                  </p>
                ))}
                {deploys.toApprove.length === 0 ? (
                  deploys.next.length > 0 ? null : (
                    <p className="text-xs text-muted-foreground">Nothing has passed yet.</p>
                  )
                ) : (
                  <ul className="flex flex-col gap-1 text-sm">
                    {deploys.toApprove.map((batch) => (
                      <li
                        key={batch.id}
                        className="rounded-lg border border-s-3 border-s-guest px-2 py-1.5"
                      >
                        Release {batch.number}: {batch.summary}
                      </li>
                    ))}
                  </ul>
                )}
                {deploys.approved.length > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Approved, not yet deployed:{" "}
                    {deploys.approved.map((batch) => `#${batch.number}`).join(", ")}
                  </p>
                ) : null}
                {deploys.blockers.length > 0 ? (
                  <p className="mt-1 text-xs text-destructive">
                    Holding back every release (no release flag):{" "}
                    {deploys.blockers.map((n) => `#${n}`).join(", ")}
                  </p>
                ) : null}
              </section>
              <section>
                <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                  Recent
                </h3>
                {list.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No deploys yet.</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {list.map((deploy) => {
                      const batch = deploys.batchOf(deploy);
                      return (
                        <li key={deploy.id}>
                          <button
                            type="button"
                            onClick={() => setPicked(deploy.id)}
                            aria-current={shown?.id === deploy.id}
                            className={cn(
                              "flex w-full cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left text-sm hover:border-ring/60",
                              shown?.id === deploy.id && "border-primary ring-1 ring-primary",
                            )}
                          >
                            <span className="font-medium">
                              {deploys.nameOf(deploy)} ·{STATUS_WORD[deploy.status]}
                            </span>
                            <span className="truncate text-2xs text-muted-foreground">
                              {[
                                timeAgo(deployTime(deploy), props.now),
                                deploy.items.length > 0
                                  ? deploy.items.map((n) => `#${n}`).join(", ")
                                  : null,
                                batch?.summary ?? deploy.summary,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
            <div className="flex flex-col gap-4">
              {shown ? (
                <section>
                  <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                    {deploys.nameOf(shown)} steps
                  </h3>
                  <ol className="flex flex-col gap-1.5 border-s-2 ps-3">
                    {shown.steps.map((step) => (
                      <li key={`${step.at}:${step.text}`} className="text-xs">
                        <span className="text-muted-foreground">
                          {new Date(step.at).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}{" "}
                          ·{" "}
                        </span>
                        <Linked text={step.text} />
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}
              <section>
                <h3 className="mb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">
                  Machines
                </h3>
                {props.machines.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    The hub's updater hasn't answered.
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {props.machines.map((m) => (
                      <li
                        key={m.machine}
                        className="flex items-center gap-2 border-b py-1 text-xs last:border-b-0"
                      >
                        <span
                          aria-hidden
                          className={cn("size-2 rounded-full", MACHINE_DOT[m.tone])}
                        />
                        <span className="font-semibold">{m.machine}</span>
                        <span className="text-muted-foreground">{m.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
