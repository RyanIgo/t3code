import { useState } from "react";

import { cn } from "~/lib/utils";

import { failToast, useOpenChat } from "../phoneNow/phoneParts";
import {
  type AgentRole,
  type RepoPage,
  setChatRole,
  useRepoPage,
} from "../phoneRepos/phoneReposData";
import { type ChatRole, ROLE_CHOICES, chatRoleOf, plainLabel, roleHint } from "./chatRole";

const PLAIN = "plain";

/**
 * Fleet fork (#16): a chat's role on its repo as a dropdown — Front-end, Developer, Maintenance
 * or a plain (or ticket) chat. Changing it tells the hub; every view follows its live events.
 */
function ChatRoleSelect(props: {
  readonly app: string;
  readonly threadId: string;
  readonly role: ChatRole;
  readonly className?: string;
}) {
  const [pending, setPending] = useState<AgentRole | null | undefined>(undefined);
  const current = pending === undefined ? props.role.role : pending;
  const change = (value: string) => {
    const role = value === PLAIN ? null : (value as AgentRole);
    if (role === props.role.role) return;
    setPending(role);
    void setChatRole(props.app, props.threadId, role)
      .catch(failToast)
      .finally(() => setPending(undefined));
  };
  return (
    <select
      aria-label="This chat's role on the repo"
      value={current ?? PLAIN}
      disabled={pending !== undefined}
      onChange={(event) => change(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "h-6 max-w-36 shrink-0 cursor-pointer rounded border bg-background px-1 text-2xs text-foreground disabled:opacity-60",
        props.className,
      )}
    >
      {ROLE_CHOICES.map((choice) => (
        <option key={choice.role} value={choice.role}>
          {choice.label}
        </option>
      ))}
      <option value={PLAIN}>{plainLabel(props.role)}</option>
    </select>
  );
}

/**
 * The Items header's role line: the repo, then this chat's role with its dropdown, and why it
 * isn't one of the agents when it isn't. Nothing until the repo page loads.
 */
export function ChatRoleLine(props: {
  readonly app: string;
  readonly threadId: string;
  readonly className?: string;
  readonly selectClassName?: string;
}) {
  const page = useRepoPage(props.app);
  if (!page) return null;
  const role = chatRoleOf(page, props.threadId);
  const hint = roleHint(role);
  return (
    <span
      data-chat-role={role.role ?? (role.ticket ? "ticket" : "plain")}
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground",
        props.className,
      )}
    >
      <ChatRoleSelect
        app={props.app}
        threadId={props.threadId}
        role={role}
        {...(props.selectClassName ? { className: props.selectClassName } : {})}
      />
      {hint ? <span className="truncate">{hint}</span> : null}
    </span>
  );
}

/**
 * "Other chats on this repo" (#16): the repo's open chats that aren't one of its agents — plain
 * chats and ticket chats — each with its machine and the role dropdown to make it an agent.
 */
export function OtherChatsList(props: {
  readonly page: RepoPage;
  /** The phone's bigger rows and dropdown. */
  readonly phone?: boolean;
}) {
  const openChat = useOpenChat();
  const chats = props.page.otherChats ?? [];
  if (chats.length === 0)
    return <p className="text-sm text-muted-foreground">No other chats open on this repo.</p>;
  return (
    <ul data-other-chats="" className="flex flex-col rounded-xl border bg-card text-sm">
      {chats.map((chat) => {
        const role: ChatRole = {
          role: null,
          ticket: chat.ticket ? { id: chat.ticket.id, title: chat.ticket.title } : null,
        };
        return (
          <li
            key={chat.threadId}
            className={cn(
              "flex min-w-0 items-center gap-2 border-t px-3 first:border-t-0",
              props.phone ? "min-h-14 py-2" : "min-h-10 py-1.5",
            )}
          >
            <button
              type="button"
              onClick={() => openChat(chat.threadId, chat.environmentId)}
              className="flex min-w-0 flex-1 cursor-pointer flex-col text-left"
            >
              <span className="truncate font-medium hover:underline">
                {chat.title || chat.threadId.slice(0, 8)}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {[
                  chat.machine ?? "machine unknown",
                  chat.ticket ? `ticket chat · ${chat.ticket.title}` : "plain chat",
                  chat.working ? "working" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
            <ChatRoleSelect
              app={props.page.app}
              threadId={chat.threadId}
              role={role}
              {...(props.phone ? { className: "h-9 max-w-36 rounded-lg px-2 text-sm" } : {})}
            />
          </li>
        );
      })}
    </ul>
  );
}
