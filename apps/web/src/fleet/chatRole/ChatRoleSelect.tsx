import { useState } from "react";

import { cn } from "~/lib/utils";

import { failToast, useOpenChat } from "../phoneNow/phoneParts";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import {
  type ChatRoleType,
  type RepoPage,
  setChatRole,
  useRepoPage,
} from "../phoneRepos/phoneReposData";
import { type ChatRole, ROLE_CHOICES, chatRoleOf, plainLabel, roleHint } from "./chatRole";
import { chatHref, linkClick } from "../fleetLinks";
import { Tip } from "../TipButton";
import { useReleaseFlag } from "../releaseFlags";
import { modeForRole, WORK_LINE_FLAG } from "../workItems/workLine";
import { changeWorkItems, freshWorkItems } from "../workItems/workItemsStore";
import { useScreenNow } from "../useScreenNow";

const PLAIN = "plain";

/** A new type changes how the chat works, so the agent hears the matching mode word. */
async function followRole(threadId: string, role: ChatRoleType | null) {
  const { meta } = await freshWorkItems(threadId);
  const mode = modeForRole(role, meta.mode);
  if (mode !== null) await changeWorkItems(threadId, { op: "mode", mode });
}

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
  const [pending, setPending] = useState<ChatRoleType | null | undefined>(undefined);
  const workLineOn = useReleaseFlag(WORK_LINE_FLAG);
  const current = pending === undefined ? props.role.role : pending;
  const change = (value: string) => {
    const role = value === PLAIN ? null : (value as ChatRoleType);
    if (role === props.role.role) return;
    setPending(role);
    void setChatRole(props.app, props.threadId, role)
      .then(() => (workLineOn ? followRole(props.threadId, role) : undefined))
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
  /** The calm chat bar: the hint goes in the dropdown's hover text instead of beside it. */
  readonly hintAsTip?: boolean;
}) {
  const page = useRepoPage(props.app);
  if (!page) return null;
  const role = chatRoleOf(page, props.threadId);
  const hint = roleHint(role);
  const select = (
    <ChatRoleSelect
      app={props.app}
      threadId={props.threadId}
      role={role}
      {...(props.selectClassName ? { className: props.selectClassName } : {})}
    />
  );
  return (
    <span
      data-chat-role={role.role ?? (role.ticket ? "ticket" : "plain")}
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground",
        props.className,
      )}
    >
      {props.hintAsTip && hint ? <Tip tip={hint}>{select}</Tip> : select}
      {hint && !props.hintAsTip ? <span className="truncate">{hint}</span> : null}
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
  const touch = usePhoneFixes();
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
            <a
              href={chatHref(chat.threadId, chat.environmentId)}
              onClick={linkClick(() => openChat(chat.threadId, chat.environmentId))}
              className={cn(
                "flex min-w-0 flex-1 cursor-pointer flex-col text-left",
                touch && props.phone && "min-h-11 justify-center",
              )}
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
            </a>
            <ChatRoleSelect
              app={props.page.app}
              threadId={chat.threadId}
              role={role}
              {...(props.phone
                ? { className: cn(touch ? "h-11" : "h-9", "max-w-36 rounded-lg px-2 text-sm") }
                : {})}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** #32: days a Support chat has been open, in words. */
const openFor = (since: string | null | undefined, nowMs: number) => {
  if (!since) return null;
  const days = Math.floor((nowMs - Date.parse(since)) / 86_400_000);
  if (Number.isNaN(days)) return null;
  return days < 1 ? "open today" : `open ${days} day${days === 1 ? "" : "s"}`;
};

/**
 * #32: the repo's Support chats — short-term fixers for a ticket or a one-off job — each with its
 * machine, how long it has been open (over a week shows in amber) and the type dropdown.
 */
export function SupportChatsList(props: { readonly page: RepoPage; readonly phone?: boolean }) {
  const touch = usePhoneFixes();
  const openChat = useOpenChat();
  const chats = props.page.support ?? [];
  const nowMs = useScreenNow().getTime();
  if (chats.length === 0)
    return <p className="text-sm text-muted-foreground">No Support chats open.</p>;
  return (
    <ul data-support-chats="" className="flex flex-col rounded-xl border bg-card text-sm">
      {chats.map((chat) => {
        const days = chat.since ? (nowMs - Date.parse(chat.since)) / 86_400_000 : 0;
        const ticket = chat.ticket
          ? props.page.tickets.find((entry) => entry.id === chat.ticket)
          : undefined;
        return (
          <li
            key={chat.threadId}
            className={cn(
              "flex min-w-0 items-center gap-2 border-t px-3 first:border-t-0",
              props.phone ? "min-h-14 py-2" : "min-h-10 py-1.5",
            )}
          >
            <a
              href={chatHref(chat.threadId, chat.environmentId ?? null)}
              onClick={linkClick(() => openChat(chat.threadId, chat.environmentId ?? null))}
              className={cn(
                "flex min-w-0 flex-1 cursor-pointer flex-col text-left",
                touch && props.phone && "min-h-11 justify-center",
              )}
            >
              <span className="truncate font-medium hover:underline">
                {chat.title || chat.threadId.slice(0, 8)}
              </span>
              <span
                className={cn(
                  "truncate text-xs",
                  days > 7 ? "text-warning-foreground" : "text-muted-foreground",
                )}
              >
                {[
                  chat.machine ?? "not open on any machine",
                  ticket ? `ticket · ${ticket.title}` : null,
                  openFor(chat.since, nowMs),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </a>
            <ChatRoleSelect
              app={props.page.app}
              threadId={chat.threadId}
              role={{ role: "support", ticket: null }}
              {...(props.phone
                ? { className: cn(touch ? "h-11" : "h-9", "max-w-36 rounded-lg px-2 text-sm") }
                : {})}
            />
          </li>
        );
      })}
    </ul>
  );
}
