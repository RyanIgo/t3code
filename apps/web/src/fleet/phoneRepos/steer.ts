/**
 * Fleet fork (#8 stage B): Steer reads what Rigo said into chips he checks before sending. Plain
 * rules on what the phone knows (item numbers, titles, agent names), no AI service; whatever it
 * can't place becomes a "Do it next" message to the chat's or repo's agent.
 */

import { bestChat, chatLife, type PresenceChat } from "./chatPresence";

export type SteerRole = "frontend" | "developer" | "maintenance";
export type SteerLane = "now" | "next" | "later" | "parked";
export type SteerDelivery = "next" | "now" | "backlog";

/** A chat Steer can name on a chip: whose it is, its title and machine. */
export interface SteerChat {
  readonly threadId: string;
  /** Its agent's name ("Developer agent"), or the steered chat's title. */
  readonly name: string;
  readonly title: string | null;
  readonly machine: string | null;
  readonly environmentId: string | null;
  /** Not archived, and its machine reported within a day: something can be sent to it. */
  readonly live: boolean;
}

export interface SteerAgent {
  readonly role: SteerRole;
  readonly name: string;
  /** The chat to message: its best live chat (chatPresence); null when none is live. */
  readonly threadId: string | null;
  /** Every chat of this agent type, to tell whose a question or item is. */
  readonly threadIds: ReadonlyArray<string>;
}

export interface SteerContext {
  readonly backlog: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly lane: SteerLane | "done";
    readonly agent: string | null;
  }>;
  /** Work Items Steer can name: the chat's, or what the repo's chats have open. */
  readonly items: ReadonlyArray<{
    readonly threadId: string;
    readonly itemId: string;
    readonly number: number;
    readonly title: string;
  }>;
  /** Open questions to Rigo, oldest first. `question` is the card's id; null for a raised one. */
  readonly asks: ReadonlyArray<{
    readonly threadId: string;
    readonly itemId: string;
    readonly question: string | null;
    readonly number: number;
    readonly text: string;
  }>;
  readonly agents: ReadonlyArray<SteerAgent>;
  /** Every chat a chip can name: the agents' (live or not) and the steered chat. */
  readonly chats: ReadonlyArray<SteerChat>;
  /** Who hears what can't be placed: the chat being steered, or the repo's main agent. */
  readonly fallback: { readonly threadId: string; readonly name: string } | null;
}

export type SteerChip =
  | {
      readonly kind: "lane";
      readonly backlogId: string;
      readonly title: string;
      readonly from: SteerLane | "done";
      readonly lane: SteerLane;
      /** Moving to Now queues it on this agent's chat (Realtime only); null for nobody (#15). */
      readonly tell: { readonly threadId: string; readonly name: string } | null;
    }
  | {
      readonly kind: "park";
      readonly threadId: string;
      readonly itemId: string;
      readonly number: number;
      readonly title: string;
      readonly reason: string;
    }
  | {
      readonly kind: "answer";
      readonly threadId: string;
      readonly itemId: string;
      readonly question: string | null;
      readonly number: number;
      readonly asked: string;
      readonly name: string;
      readonly text: string;
    }
  | {
      readonly kind: "message";
      /** null: the backlog, or (with `missing`) nobody yet. */
      readonly threadId: string | null;
      /** The agent it was for has no live chat: Rigo starts one or puts it on the backlog. */
      readonly missing?: { readonly role: SteerRole; readonly name: string };
      readonly name: string;
      readonly text: string;
      readonly delivery: SteerDelivery;
    };

const STOP = new Set(
  "the a an and or but to of on in for with from at by it its is are be this that these those do did does done next now first then just please can could would should let lets let's we you your my our me us them they put move make get go going want need park shelve hold off until till after before about some any all into onto tab page item one lane top asap later".split(
    " ",
  ),
);

const stem = (word: string) =>
  word.length > 4 ? word.replace(/(ies|es|s)$/, (end) => (end === "ies" ? "y" : "")) : word;
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((word) => word.length >= 3 && !STOP.has(word))
    .map(stem);

/** Splits what was said into sentences (and "; " clauses, and lines). */
export function sentences(text: string): ReadonlyArray<string> {
  return text
    .replace(/[ \t]+/g, " ")
    .split(/(?<=[.!?;])\s+|\s*[;\n]\s*/)
    .map((part) =>
      part
        .trim()
        .replace(/[.!?;]+$/, "")
        .trim(),
    )
    .filter(Boolean);
}

interface Match<T> {
  readonly entry: T;
  readonly score: number;
}

/** The title that shares the most words with what was said, when it shares enough to be sure. */
function bestTitle<T extends { readonly title: string }>(
  said: string,
  list: ReadonlyArray<T>,
): Match<T> | null {
  const spoken = new Set(words(said));
  let best: Match<T> | null = null;
  for (const entry of list) {
    const title = [...new Set(words(entry.title))];
    const shared = title.filter((word) => spoken.has(word));
    const sure =
      shared.length >= 2 ||
      (shared.length === 1 && (title.length <= 2 || (shared[0]?.length ?? 0) >= 7));
    if (!sure) continue;
    const score = shared.length + shared.length / Math.max(title.length, 1);
    if (!best || score > best.score) best = { entry, score };
  }
  return best;
}

type Found =
  | { readonly kind: "backlog"; readonly entry: SteerContext["backlog"][number] }
  | { readonly kind: "item"; readonly entry: SteerContext["items"][number] };

const numberIn = (said: string) => {
  const found = /#\s?(\d+)\b|\b(?:item|number)\s+(\d+)\b/i.exec(said);
  return found ? Number(found[1] ?? found[2]) : null;
};

/**
 * What a sentence is about: "#41" first, then the best title among items and the backlog. Lane
 * words ("move … to Next") lean to the backlog, which is what has lanes.
 */
function findTarget(said: string, context: SteerContext, preferBacklog = false): Found | null {
  const number = numberIn(said);
  if (number !== null) {
    const item = context.items.find((entry) => entry.number === number);
    if (item) return { kind: "item", entry: item };
  }
  const open = context.backlog.filter((entry) => entry.lane !== "done");
  const backlog = bestTitle(said, open);
  const item = bestTitle(said, context.items);
  if (item && (!backlog || (!preferBacklog && item.score > backlog.score)))
    return { kind: "item", entry: item.entry };
  if (backlog) return { kind: "backlog", entry: backlog.entry };
  return null;
}

const ROLE = String.raw`(front[\s-]?end(?:\s+(?:developer|dev))?|developer|dev|maintenance)(?:\s+agent)?`;
const roleOf = (said: string): SteerRole | null => {
  const word = said.toLowerCase();
  if (/^front/.test(word)) return "frontend";
  if (/^dev/.test(word)) return "developer";
  if (/^maint/.test(word)) return "maintenance";
  return null;
};

const agentOf = (context: SteerContext, role: SteerRole) =>
  context.agents.find((agent) => agent.role === role) ?? null;
const agentOfThread = (context: SteerContext, threadId: string) =>
  context.agents.find((agent) => agent.threadIds.includes(threadId)) ?? null;

/** The name a chat goes by on a chip: its agent's, the steered chat's, else "its chat". */
function nameOfThread(context: SteerContext, threadId: string): string {
  return (
    agentOfThread(context, threadId)?.name ??
    (context.fallback?.threadId === threadId ? context.fallback.name : "its chat")
  );
}

/** #15: the live chat of the item's agent, else the Developer's; null when neither is live. */
function agentFor(
  context: SteerContext,
  role: string | null,
): { readonly threadId: string; readonly name: string } | null {
  for (const want of [role, "developer"]) {
    const found = context.agents.find((agent) => agent.role === want && agent.threadId);
    if (found?.threadId) return { threadId: found.threadId, name: found.name };
  }
  return null;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How a note to an agent lands, from its words: "stop / right now" interrupts. */
const deliveryOf = (said: string): SteerDelivery =>
  /\b(stop|right now|right away|immediately|urgent(?:ly)?|asap|drop everything)\b/i.test(said)
    ? "now"
    : "next";

const PARK = /\b(park|shelve|pause|hold off on|put\b.+\bon hold|on ice)\b/i;
const REASON = /\b(until|till|after|for now|for later|once|because)\b.*$/i;
const TO_NEXT = /\b(?:to|into|in)\s+(?:the\s+)?next(?:\s+lane)?\b|\bnext lane\b/i;
const TO_NOW =
  /\b(now|first|top|asap|right away|immediately|prioriti[sz]e|start on|next)\b|\bdo\b.+\bnext\b/i;
const TO_LATER = /\b(later|someday|eventually|backburner|back burner)\b/i;
const BACKLOG =
  /^(?:idea|bug|backlog|note)\s*[:,-]\s*|\b(?:add|put|note)\b(.+?)\b(?:to|on|in)\s+(?:the\s+)?backlog\b/i;
const ANSWER = /^(?:answer|reply)(?:\s+(?:to\s+)?#\s?(\d+))?\s*(?:with\s+)?[:,-]?\s*(.+)$/i;
const SHORT_ANSWER =
  /^(yes|yeah|yep|no|nope|ok|okay|go ahead|approved?|ship it|do it|sounds good|looks good|lgtm)\b/i;

function message(
  context: SteerContext,
  text: string,
  delivery: SteerDelivery,
  to: { readonly threadId: string; readonly name: string } | null = context.fallback,
): SteerChip {
  if (delivery === "backlog")
    return { kind: "message", threadId: null, name: "the backlog", text, delivery: "backlog" };
  if (!to) return missingChip(context, "developer", text, delivery);
  return { kind: "message", threadId: to.threadId, name: to.name, text, delivery };
}

/** A note for an agent type with no live chat: never sent until Rigo picks where it goes. */
function missingChip(
  context: SteerContext,
  role: SteerRole,
  text: string,
  delivery: SteerDelivery,
): SteerChip {
  const name = agentOf(context, role)?.name ?? DEFAULT_NAMES[role];
  return { kind: "message", threadId: null, name, text, delivery, missing: { role, name } };
}

const DEFAULT_NAMES: Record<SteerRole, string> = {
  frontend: "Front-end developer",
  developer: "Developer agent",
  maintenance: "Maintenance agent",
};

function answerChip(
  context: SteerContext,
  ask: SteerContext["asks"][number],
  text: string,
): SteerChip {
  return {
    kind: "answer",
    threadId: ask.threadId,
    itemId: ask.itemId,
    question: ask.question,
    number: ask.number,
    asked: ask.text,
    name: nameOfThread(context, ask.threadId),
    text: capital(text),
  };
}

/** One sentence as one chip. */
function readSentence(said: string, context: SteerContext): SteerChip {
  // "Front-end, the colour key is fine" / "tell the developer to …" / "answer the front-end: …".
  const address = new RegExp(
    String.raw`^(?:hey\s+|ok(?:ay)?\s+)?(tell|ask|answer|message)?\s*(?:the\s+)?${ROLE}\s*(?:[,:-]\s*|\s+(?:to|that)\s+)(.+)$`,
    "i",
  ).exec(said);
  if (address) {
    const role = roleOf(address[2] ?? "");
    const rest = (address[3] ?? "").trim();
    const agent = role ? agentOf(context, role) : null;
    if (role && !agent && rest) return missingChip(context, role, capital(rest), deliveryOf(rest));
    if (agent && rest) {
      const ask = context.asks.find((entry) => agent.threadIds.includes(entry.threadId));
      if (ask && address[1]?.toLowerCase() !== "tell") return answerChip(context, ask, rest);
      if (!agent.threadId) return missingChip(context, agent.role, capital(rest), deliveryOf(rest));
      return message(context, capital(rest), deliveryOf(rest), {
        threadId: agent.threadId,
        name: agent.name,
      });
    }
  }

  const answer = ANSWER.exec(said);
  if (answer) {
    const number = answer[1] ? Number(answer[1]) : null;
    const ask =
      number !== null
        ? context.asks.find((entry) => entry.number === number)
        : context.asks.length === 1
          ? context.asks[0]
          : undefined;
    if (ask) return answerChip(context, ask, (answer[2] ?? "").trim());
  }
  if (context.asks.length === 1 && SHORT_ANSWER.test(said) && !findTarget(said, context))
    return answerChip(context, context.asks[0]!, said);

  const backlog = BACKLOG.exec(said);
  if (backlog) {
    const text = (backlog[1] ?? said.slice(backlog[0].length)).trim() || said;
    return message(context, capital(text), "backlog");
  }

  if (PARK.test(said)) {
    const reasonMatch = REASON.exec(said);
    const subject = reasonMatch ? said.slice(0, reasonMatch.index) : said;
    const found = findTarget(subject, context);
    const reason = reasonMatch ? reasonMatch[0].trim() : "Parked from Steer";
    if (found?.kind === "item")
      return {
        kind: "park",
        threadId: found.entry.threadId,
        itemId: found.entry.itemId,
        number: found.entry.number,
        title: found.entry.title,
        reason,
      };
    if (found?.kind === "backlog")
      return {
        kind: "lane",
        backlogId: found.entry.id,
        title: found.entry.title,
        from: found.entry.lane,
        lane: "parked",
        tell: null,
      };
  }

  const lane: SteerLane | null = TO_NEXT.test(said)
    ? "next"
    : TO_NOW.test(said)
      ? "now"
      : TO_LATER.test(said)
        ? "later"
        : null;
  if (lane) {
    const found = findTarget(said, context, TO_NEXT.test(said) || /^move\b/i.test(said));
    if (found?.kind === "backlog")
      return {
        kind: "lane",
        backlogId: found.entry.id,
        title: found.entry.title,
        from: found.entry.lane,
        lane,
        // #15: only an agent's chat can hold a queued item, so no fallback chat here.
        tell: lane === "now" ? agentFor(context, found.entry.agent) : null,
      };
    if (found?.kind === "item") {
      const { entry } = found;
      const when = lane === "now" && deliveryOf(said) === "now" ? "now" : "next";
      const ask =
        lane === "later"
          ? `Leave #${entry.number} ${entry.title} for later`
          : `Do #${entry.number} ${entry.title} ${when === "now" ? "now" : "next"}`;
      return message(context, ask, when, {
        threadId: entry.threadId,
        name: nameOfThread(context, entry.threadId),
      });
    }
  }

  return message(context, capital(said), deliveryOf(said));
}

/**
 * What Steer will do with what was said, in order. Notes for the same agent and delivery in a
 * row are one message, so a few sentences of direction arrive together.
 */
export function readSteer(text: string, context: SteerContext): ReadonlyArray<SteerChip> {
  const chips: SteerChip[] = [];
  for (const said of sentences(text)) {
    const chip = readSentence(said, context);
    const last = chips.at(-1);
    if (
      chip.kind === "message" &&
      last?.kind === "message" &&
      last.threadId === chip.threadId &&
      last.delivery === chip.delivery &&
      last.missing?.role === chip.missing?.role
    ) {
      chips[chips.length - 1] = { ...last, text: `${last.text}. ${chip.text}` };
      continue;
    }
    chips.push(chip);
  }
  return chips;
}

const LANE_LABEL: Record<SteerLane, string> = {
  now: "Now",
  next: "Next",
  later: "Later",
  parked: "Parked",
};
const DELIVERY_LABEL: Record<SteerDelivery, string> = {
  next: "Do it next",
  now: "Stop and do this now",
  backlog: "Backlog",
};

/** One line for a chip: its verb and what it acts on. */
export function chipLabel(
  chip: SteerChip,
  realtime = true,
): { readonly verb: string; readonly what: string } {
  switch (chip.kind) {
    case "lane":
      return {
        verb: `Move to ${LANE_LABEL[chip.lane]}`,
        what: `${chip.title}${chip.lane === "now" && chip.tell && realtime ? ` · queued for the ${chip.tell.name}` : ""}`,
      };
    case "park":
      return { verb: "Park", what: `#${chip.number} ${chip.title} · "${chip.reason}"` };
    case "answer":
      return { verb: `Answer the ${chip.name}`, what: `"${chip.text}"` };
    case "message":
      if (chip.missing)
        return { verb: `No live ${shortName(chip.missing.name)} chat`, what: `"${chip.text}"` };
      return chip.threadId === null
        ? { verb: "Add to the backlog", what: chip.text }
        : {
            verb: `Tell the ${chip.name} · ${DELIVERY_LABEL[chip.delivery]}`,
            what: `"${chip.text}"`,
          };
  }
}

export { DELIVERY_LABEL, LANE_LABEL };

/** "Developer agent" → "Developer", "Front-end developer" → "Front-end". */
export const shortName = (name: string) => name.replace(/ (agent|developer)$/i, "");

/** The chat a chip sends to, or null (the backlog, nobody told, or no live chat). */
export function chipThread(chip: SteerChip): string | null {
  if (chip.kind === "lane") return chip.tell?.threadId ?? null;
  return chip.threadId;
}

/** A chip can be sent: it doesn't wait on Rigo to pick a chat. */
export const sendable = (chip: SteerChip) => !(chip.kind === "message" && chip.missing);

/** What the phone knows, as Steer's context (pure, so the rules can be tested on real shapes). */
export interface SteerSources {
  /** The repo's agents with their chats (the repo page's or the home card's roster). */
  readonly roster: ReadonlyArray<{
    readonly role: SteerRole;
    readonly name: string;
    readonly chats: ReadonlyArray<PresenceChat>;
  }>;
  readonly backlog: ReadonlyArray<SteerContext["backlog"][number]>;
  /** The phone's open questions, hub order (oldest first within a chat). */
  readonly asks: ReadonlyArray<{
    readonly threadId: string;
    readonly app: string | null;
    readonly question: string | null;
    readonly text: string;
    readonly item: { readonly id: string; readonly number: number; readonly title: string };
  }>;
  /** Work Items the phone has rows for (to test, held, raised), any chat. */
  readonly rows: ReadonlyArray<{
    readonly threadId: string;
    readonly app: string | null;
    readonly item: { readonly id: string; readonly number: number; readonly title: string };
  }>;
  /** Steering one chat: its id, title and every open item; null for the whole repo. */
  readonly chat: {
    readonly threadId: string;
    readonly name: string;
    readonly items: ReadonlyArray<{
      readonly id: string;
      readonly number: number;
      readonly title: string;
    }>;
  } | null;
  /** Now, for which chats are live (chatPresence). */
  readonly nowMs?: number;
}

/**
 * Steer's context for a repo (`chat` null) or one chat. A chat's own items and questions only, so
 * "#41" and a bare "yes" mean that chat's; a repo's take every chat of its agents, and what can't
 * be placed goes to the developer (else the front-end, else maintenance).
 */
export function steerContext(app: string, sources: SteerSources): SteerContext {
  const nowMs = sources.nowMs ?? Date.now();
  const agents: SteerAgent[] = sources.roster.map((agent) => ({
    role: agent.role,
    name: agent.name,
    threadId: bestChat(agent.chats, nowMs)?.threadId ?? null,
    threadIds: agent.chats.map((chat) => chat.threadId),
  }));
  const { chat } = sources;
  const chats: SteerChat[] = sources.roster.flatMap((agent) =>
    agent.chats.map((entry) => ({
      threadId: entry.threadId,
      name: agent.name,
      title: entry.title ?? null,
      machine: entry.machine ?? null,
      environmentId: entry.environmentId ?? null,
      live: chatLife(entry, nowMs) === "live",
    })),
  );
  if (chat && !chats.some((entry) => entry.threadId === chat.threadId))
    chats.push({
      threadId: chat.threadId,
      name: chat.name,
      title: chat.name,
      machine: null,
      environmentId: null,
      live: true,
    });
  const inScope = (entry: { readonly threadId: string; readonly app: string | null }) =>
    chat ? entry.threadId === chat.threadId : entry.app === app;
  const items: Array<SteerContext["items"][number]> = chat
    ? chat.items.map((item) => ({
        threadId: chat.threadId,
        itemId: item.id,
        number: item.number,
        title: item.title,
      }))
    : [];
  const seen = new Set(items.map((item) => `${item.threadId}:${item.itemId}`));
  for (const row of [...sources.rows, ...sources.asks]) {
    const key = `${row.threadId}:${row.item.id}`;
    if (!inScope(row) || seen.has(key)) continue;
    seen.add(key);
    items.push({
      threadId: row.threadId,
      itemId: row.item.id,
      number: row.item.number,
      title: row.item.title,
    });
  }
  const asks = sources.asks.filter(inScope).map((ask) => ({
    threadId: ask.threadId,
    itemId: ask.item.id,
    question: ask.question,
    number: ask.item.number,
    text: ask.text,
  }));
  const main = (["developer", "frontend", "maintenance"] as const)
    .map((role) => agents.find((agent) => agent.role === role && agent.threadId))
    .find(Boolean);
  const fallback = chat
    ? { threadId: chat.threadId, name: chat.name }
    : main?.threadId
      ? { threadId: main.threadId, name: main.name }
      : null;
  return { backlog: sources.backlog, items, asks, agents, chats, fallback };
}
