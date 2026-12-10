import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { findPromptLinkProjects } from "@t3tools/client-runtime/prompt-links";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useNavigate, useParams } from "@tanstack/react-router";
import { TicketPlusIcon } from "lucide-react";
import { useId, useState } from "react";

import { sortScopedProjectsForSidebar } from "~/components/Sidebar.logic";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { newMessageId, newThreadId } from "~/lib/utils";
import { useProjects, useThreadShell, useVisibleThreadShells } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams, resolveThreadRouteRef } from "~/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { createHubResource } from "../hubResource";
import {
  CHANNELS,
  type Channel,
  type HubRepo,
  parseHubRepos,
  repoParts,
  TICKET_TYPES,
  type TicketType,
  ticketStartLine,
} from "./quickTicket";
import { settle } from "../settle";

export const hubRepos = createHubResource("/fleet/projects", parseHubRepos, [], 5 * 60_000);

/** The T3 project for a hub repo: the most recently used clone of its GitHub repo. */
function projectFor(repo: HubRepo, projects: ReadonlyArray<EnvironmentProject>) {
  const parts = repo.repo ? repoParts(repo.repo) : null;
  return parts ? (findPromptLinkProjects(projects, parts)[0] ?? null) : null;
}

/** A chat to copy the model and access mode from: the project's newest, else its machine's. */
function templateChat(
  project: EnvironmentProject,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): EnvironmentThreadShell | null {
  const newest = (list: ReadonlyArray<EnvironmentThreadShell>) =>
    list.reduce<EnvironmentThreadShell | null>(
      (best, thread) => (best === null || thread.updatedAt > best.updatedAt ? thread : best),
      null,
    );
  const onMachine = threads.filter((thread) => thread.environmentId === project.environmentId);
  return newest(onMachine.filter((thread) => thread.projectId === project.id)) ?? newest(onMachine);
}

/** The T3 project and template chat a hub repo's ticket agent would start in, or why it can't. */
export function useTicketTarget(repo: HubRepo | null) {
  const threads = useVisibleThreadShells();
  const projects = sortScopedProjectsForSidebar(
    useProjects().filter((project) => project.isScratch !== true),
    threads,
    "updated_at",
  );
  const project = repo ? projectFor(repo, projects) : null;
  const template = project ? templateChat(project, threads) : null;
  const cantStart = !repo
    ? "Choose a repo first."
    : !repo.repo
      ? "Its repo page has no GitHub repo yet, so there's no project to start an agent in."
      : !project
        ? `${repo.repo} isn't added to T3 on any linked machine.`
        : !template
          ? "Open one chat in that project first, so the agent knows which model to use."
          : null;
  return { project, template, cantStart };
}

/**
 * Files a ticket on its repo page and, given a project and template chat, starts its agent with
 * the start line already sent. Toasts what happened; throws when the hub refuses it.
 */
export function useFileTicket() {
  const navigate = useNavigate();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (input: {
    readonly repo: HubRepo;
    readonly project: EnvironmentProject | null;
    readonly template: EnvironmentThreadShell | null;
    readonly type: TicketType;
    readonly title: string;
    readonly who: string;
    readonly channel: Channel | null;
    readonly said: string;
    readonly images: ReadonlyArray<string>;
  }): Promise<void> => {
    const { app } = input.repo;
    const response = await fetch(`/fleet/projects/${encodeURIComponent(app)}/tickets`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: input.type,
        title: input.title,
        who: input.who,
        channel: input.channel,
        said: input.said,
        images: input.images,
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      ticket?: { id: string };
      error?: string;
    };
    if (!response.ok || !body.ticket)
      throw new Error(body.error ?? `hub answered ${response.status}`);
    const ticket = {
      id: body.ticket.id,
      app,
      type: input.type,
      title: input.title,
      images: input.images,
      origin: window.location.origin,
    };
    const { project, template } = input;
    if (!project || !template) {
      toastManager.add({ type: "success", title: `Ticket ${ticket.id} opened on ${app}` });
      return;
    }
    const threadId = newThreadId();
    const chatTitle = `Ticket: ${ticket.title}`.slice(0, 80);
    const result = await startTurn({
      environmentId: project.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: ticketStartLine(ticket),
          attachments: [],
        },
        modelSelection: template.modelSelection,
        runtimeMode: template.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId: project.id,
            title: chatTitle,
            modelSelection: template.modelSelection,
            runtimeMode: template.runtimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdAt: new Date().toISOString(),
          },
        },
      },
    });
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      throw new Error(
        `Ticket ${ticket.id} is open, but its agent didn't start: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    }
    const ref = scopeThreadRef(project.environmentId, threadId);
    toastManager.add({
      type: "success",
      title: `Ticket ${ticket.id} opened; its agent is on it`,
      actionProps: {
        children: "Open chat",
        onClick: () =>
          void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
      },
    });
  };
}

/** Fleet fork: "+ Ticket" in the sidebar's top bar. Files a ticket, and can start its agent. */
export function QuickTicketButton() {
  const repos = hubRepos.useValue();
  const [open, setOpen] = useState(false);
  if (repos.length === 0) return null;
  return (
    <>
      <SharedTooltipTrigger
        side="bottom"
        label="New ticket"
        render={
          <button
            type="button"
            aria-label="New ticket"
            onClick={() => setOpen(true)}
            className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
          />
        }
      >
        <TicketPlusIcon />
      </SharedTooltipTrigger>
      {open ? <QuickTicketDialog repos={repos} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function QuickTicketDialog(props: {
  readonly repos: ReadonlyArray<HubRepo>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const params = useParams({ strict: false });
  const current = useThreadShell(resolveThreadRouteRef(params));
  const threads = useVisibleThreadShells();
  const projects = sortScopedProjectsForSidebar(
    useProjects().filter((project) => project.isScratch !== true),
    threads,
    "updated_at",
  );

  // Default to the repo of the chat you're in, when it has a page.
  const [app, setApp] = useState(() => {
    const here = current
      ? projects.find(
          (project) =>
            project.id === current.projectId && project.environmentId === current.environmentId,
        )
      : undefined;
    const match = here ? props.repos.find((repo) => projectFor(repo, [here]) !== null) : undefined;
    return (match ?? props.repos[0]!).app;
  });
  const [type, setType] = useState<TicketType>("issue");
  const [title, setTitle] = useState("");
  const [who, setWho] = useState("");
  const [channel, setChannel] = useState<Channel>("teams");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const repo = props.repos.find((entry) => entry.app === app) ?? null;
  const { project, template, cantStart } = useTicketTarget(repo);

  const fileTicket = useFileTicket();
  const submit = async (start: boolean) => {
    if (!title.trim()) {
      setError("Give it a short title.");
      return;
    }
    setBusy(true);
    setError(null);
    await settle(
      async () => {
        try {
          await fileTicket({
            repo: repo!,
            project: start ? project : null,
            template: start ? template : null,
            type,
            title: title.trim(),
            who,
            channel,
            said,
            images: [],
          });
          props.onClose();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      },
      () => {
        setBusy(false);
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(cantStart === null);
          }}
        >
          <DialogHeader>
            <DialogTitle>New ticket</DialogTitle>
            <DialogDescription>
              Someone is waiting on this. It goes on the repo's page; Open and start also starts its
              agent in the background.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${id}-repo`}>Repo</Label>
                  <Select
                    value={app}
                    items={Object.fromEntries(props.repos.map((entry) => [entry.app, entry.app]))}
                    onValueChange={(value) => typeof value === "string" && setApp(value)}
                  >
                    <SelectTrigger id={`${id}-repo`} className="min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {props.repos.map((entry) => (
                        <SelectItem key={entry.app} value={entry.app}>
                          {entry.app}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${id}-type`}>Type</Label>
                  <Select
                    value={type}
                    items={Object.fromEntries(TICKET_TYPES.map((entry) => [entry.id, entry.label]))}
                    onValueChange={(value) => {
                      const next = TICKET_TYPES.find((entry) => entry.id === value);
                      if (next) setType(next.id);
                    }}
                  >
                    <SelectTrigger id={`${id}-type`} className="min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {TICKET_TYPES.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.label}: {entry.hint}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-title`}>Short title</Label>
                <Input
                  id={`${id}-title`}
                  autoFocus
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="What's wrong or wanted, in a few words"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${id}-who`}>Who asked</Label>
                  <Input
                    id={`${id}-who`}
                    value={who}
                    onChange={(event) => setWho(event.target.value)}
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${id}-channel`}>Where</Label>
                  <Select
                    value={channel}
                    items={Object.fromEntries(CHANNELS.map((entry) => [entry.id, entry.label]))}
                    onValueChange={(value) => {
                      const next = CHANNELS.find((entry) => entry.id === value);
                      if (next) setChannel(next.id);
                    }}
                  >
                    <SelectTrigger id={`${id}-channel`} className="min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {CHANNELS.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-said`}>What they said</Label>
                <Textarea
                  id={`${id}-said`}
                  value={said}
                  onChange={(event) => setSaid(event.target.value)}
                  placeholder="Paste their message"
                  className="min-h-24"
                />
              </div>
              {cantStart ? (
                <p className="text-muted-foreground text-xs">Can't start its agent: {cantStart}</p>
              ) : null}
              {error ? <p className="text-destructive text-sm">{error}</p> : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void submit(false)}
            >
              Open
            </Button>
            <Button type="submit" disabled={busy || cantStart !== null}>
              Open and start
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
