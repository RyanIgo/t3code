import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { findPromptLinkProjects } from "@t3tools/client-runtime/prompt-links";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useNavigate, useParams } from "@tanstack/react-router";
import { TicketPlusIcon } from "lucide-react";
import { useState } from "react";

import { sortScopedProjectsForSidebar } from "~/components/Sidebar.logic";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { newMessageId, newThreadId } from "~/lib/utils";
import { useProjects, useThreadShell, useVisibleThreadShells } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams, resolveThreadRouteRef } from "~/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { postHub } from "../hubPost";
import { hubRepos } from "./hubRepos";
import {
  type Channel,
  type HubRepo,
  repoParts,
  type TicketType,
  ticketStartLine,
} from "./quickTicket";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { useReleaseFlag } from "../releaseFlags";
import { appForName } from "../repoAddress";
import { ONE_COUNT_FLAG } from "../yourTurn/oneCountFlag";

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
    const body = await postHub<{ ticket?: { id: string } }>(
      `/fleet/projects/${encodeURIComponent(app)}/tickets`,
      {
        type: input.type,
        title: input.title,
        who: input.who,
        channel: input.channel,
        said: input.said,
        images: input.images,
      },
    );
    if (!body.ticket) throw new Error("The hub didn't open the ticket.");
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

/** Fleet fork: "+ Ticket" in the sidebar's top bar opens the new-ticket panel (#99). */
export function QuickTicketButton() {
  const repos = hubRepos.useValue();
  const [open, setOpen] = useState(false);
  const here = useHereApp(repos);
  // The one New ticket says which repo it files on.
  const label = useReleaseFlag(ONE_COUNT_FLAG) && here ? `New ticket for ${here}` : "New ticket";
  if (repos.length === 0) return null;
  return (
    <>
      <SharedTooltipTrigger
        side="bottom"
        label={label}
        render={
          <button
            type="button"
            aria-label={label}
            onClick={() => setOpen(true)}
            className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
          />
        }
      >
        <TicketPlusIcon />
      </SharedTooltipTrigger>
      {open ? <NewTicketPanel onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The new-ticket panel on a computer, starting with the repo of the chat you're in. */
export function NewTicketPanel({ onClose }: { readonly onClose: () => void }) {
  const here = useHereApp(hubRepos.useValue());
  return <PhoneNewTicket panel {...(here ? { app: here } : {})} onClose={onClose} />;
}

/** The repo you're on, when it has a page: the chat's, or the repo page's. */
function useHereApp(repos: ReadonlyArray<HubRepo>): string | undefined {
  const params = useParams({ strict: false });
  const repoPages = useReleaseFlag(ONE_COUNT_FLAG);
  const onPage = repoPages && params.repo ? appForName(repos, params.repo) : null;
  const current = useThreadShell(resolveThreadRouteRef(params));
  const projects = useProjects();
  const here = current
    ? projects.find(
        (project) =>
          project.id === current.projectId && project.environmentId === current.environmentId,
      )
    : undefined;
  if (onPage) return onPage;
  return here ? repos.find((repo) => projectFor(repo, [here]) !== null)?.app : undefined;
}
