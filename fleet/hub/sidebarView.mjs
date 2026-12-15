// What T3's fleet sidebar (apps/web/src/fleet/sidebar) needs from the hub: which repo and group
// each open chat belongs to, and what waits on Rigo that T3 can't see (tickets on him, agents
// that said they're waiting). T3 adds each chat's live state itself.
const ROLES = ["frontend", "developer", "maintenance"];
const TYPED_LABELS = { support: "Support", project: "Project", monitoring: "Monitoring" };
const TYPE_NAMES = {
  hotfix: "Hot fix",
  question: "Question",
  issue: "Issue",
  request: "Request",
  reconcile: "Reconcile",
};

/** `chats`: the hub status's open chats ({ environmentId, threadId, app }). */
export function sidebarView(doc, chats, { clean = false } = {}) {
  // With the flag: `work.waitingOnRigo` was retired by #95; what waits on him is on Needs you.
  const waitingOn = (work) => (clean ? null : (work?.waitingOnRigo ?? null));
  const tickets = Object.values(doc.tickets ?? {}).filter((t) => t.state !== "closed");
  const ticketByThread = new Map(tickets.filter((t) => t.agent).map((t) => [t.agent, t]));
  const threads = chats.map((chat) => {
    const ticket = ticketByThread.get(chat.threadId);
    const work = doc.work?.[chat.threadId];
    const base = { environmentId: chat.environmentId, threadId: chat.threadId };
    if (ticket)
      return {
        ...base,
        app: ticket.app,
        group: "tickets",
        label: `${TYPE_NAMES[ticket.type] ?? ticket.type}: ${ticket.title}`,
        waitingFor: ticket.state === "you" ? (ticket.waitingFor ?? "your move") : null,
      };
    if (ROLES.includes(work?.role))
      return {
        ...base,
        app: work.app ?? chat.app,
        group: work.role,
        label: null,
        waitingFor: waitingOn(work),
      };
    // #32: a Support chat without a ticket sits in Other, named so it reads as short-term work;
    // #71: so do Project and Monitoring threads, named by type (and feature, when it has one).
    const typed = TYPED_LABELS[work?.role];
    return {
      ...base,
      app: (typed ? work.app : null) ?? chat.app ?? null,
      group: "other",
      label: typed ? (work.feature ? `${typed}: ${work.feature}` : typed) : null,
      waitingFor: waitingOn(work),
    };
  });
  const waiting = tickets
    .filter((t) => t.state === "you" && !chats.some((c) => c.threadId === t.agent))
    .map((t) => ({
      id: t.id,
      app: t.app,
      title: `${TYPE_NAMES[t.type] ?? t.type}: ${t.title}`,
      waitingFor: t.waitingFor ?? "your move",
      at: t.updatedAt ?? null,
    }));
  // #62: every open ticket's chat, listed or not (settled, snoozed, its machine not heard from),
  // so that chat still shows its repo line and ticket.
  const ticketChats = tickets
    .filter((t) => t.agent)
    .map((t) => ({
      threadId: t.agent,
      app: t.app,
      label: `${TYPE_NAMES[t.type] ?? t.type}: ${t.title}`,
    }));
  // #99: the repo list itself is GET /fleet/home's.
  return { threads, waiting, ticketChats };
}
