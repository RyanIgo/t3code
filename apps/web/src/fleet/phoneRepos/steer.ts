/**
 * Fleet fork (#8): Steer, one box for a repo or a chat. Reads what Rigo said or typed into a few
 * actions he can check before anything is sent. Plain rules on the repo's own items and agents,
 * no AI service: an item is found by its number or the words of its title, an agent by its name
 * at the start ("Front-end, …"), and whatever can't be placed becomes a note to the agent.
 */

export type SteerRole = "frontend" | "developer" | "maintenance";

export interface SteerContext {
  readonly backlog: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly lane: string;
    readonly agent: string | null;
  }>;
  /** A chat's Work Items, when steering from the chat (or the agents' items). */
  readonly items: ReadonlyArray<{
    readonly threadId: string;
    readonly id: string;
    readonly number: number;
    readonly title: string;
  }>;
  readonly agents: ReadonlyArray<{
    readonly role: SteerRole;
    readonly name: string;
    readonly threadId: string | null;
  }>;
  /** Who gets what can't be placed: the chat being steered, or the repo's main agent. */
  readonly fallback: { readonly threadId: string; readonly name: string } | null;
}

export type SteerAction =
  | {
      readonly kind: "now";
      readonly backlogId: string;
      readonly title: string;
      readonly tell: { readonly threadId: string; readonly name: string } | null;
    }
  | {
      readonly kind: "park";
      readonly target: { readonly backlogId: string } | {
        readonly threadId: string;
        readonly itemId: string;
        readonly number: number;
      };
      readonly title: string;
      readonly reason: string;
    }
  | {
      readonly kind: "assign";
      readonly backlogId: string;
      readonly title: string;
      readonly role: SteerRole;
      readonly name: string;
    }
  | {
      readonly kind: "message";
      readonly threadId: string | null;
      readonly name: string;
      readonly text: string;
    }
  | { readonly kind: "backlog"; readonly text: string };

const STOP = new Set(
  "the a an and or but to of on in for with from at by it its is are be this that these those do did does done next now first then just please can could would should let lets let's we you your my our me us them they put move make get go going want need park shelve hold off until till after before for about some any all into onto tab page item one".split(
    " ",
  ),
);

const ROLE_WORDS: ReadonlyArray<readonly [RegExp, SteerRole]> = [
  [/^front[\s-]?end(?:\s+(?:developer|dev|agent))?$/i, "frontend"],
  [/^(?:developer|dev)(?:\s+agent)?$/i, "developer"],
  [/^maintenance(?:\s+agent)?$/i, "maintenance"],
];

const roleOf = (words: string): SteerRole | null =>
  ROLE_WORDS.find(([pattern]) => pattern.test(words.trim()))?.[1] ?? null;

const stem = (word: string) => word.replace(/(ies|es|s)$/, (end) => (end === "ies" ? "y" : ""));
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((word) => word.length >= 3 && !STOP.has(word))
    .map(stem);

/** Splits what was said into sentences (and "; " clauses). */
export function sentences(text: string): ReadonlyArray<string> {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?;])\s+|\s*;\s*/)
    .map((part) => part.trim().replace(/[.!?;]+$/, "").trim())
    .filter(Boolean);
}

interface Match<T> {
  readonly entry: T;
  readonly score: number;
}

/** The title that shares the most words with the sentence, if it shares enough to be sure. */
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
    const score = shared.length / Math.max(title.length, 1) + shared.length;
    if (!best || score > best.score) best = { entry, score };
  }
  return best;
}

type Found =
  | { readonly kind: "backlog"; readonly entry: SteerContext["backlog"][number] }
  | { readonly kind: "item"; readonly entry: SteerContext["items"][number] };

/** The item a sentence is about: "#41" first, then the best title among items and backlog. */
function findItem(said: string, context: SteerContext): Found | null {
  const number = /#(\d+)\b/.exec(said)?.[1];
  if (number) {
    const item = context.items.find((entry) => entry.number === Number(number));
    if (item) return { kind: "item", entry: item };
  }
  const open = context.backlog.filter((entry) => entry.lane !== "done");
  const backlog = bestTitle(said, open);
  const item = bestTitle(said, context.items);
  if (item && (!backlog || item.score > backlog.score)) return { kind: "item", entry: item.entry };
  if (backlog) return { kind: "backlog", entry: backlog.entry };
  return null;
}

const agentFor = (context: SteerContext, role: SteerRole) =>
  context.agents.find((agent) => agent.role === role) ?? null;

/** Who hears that a backlog item is next: its own agent, else the developer, else the fallback. */
function tellFor(
  context: SteerContext,
  agent: string | null,
): { readonly threadId: string; readonly name: string } | null {
  for (const role of [agent, "developer"] as const) {
    const found = context.agents.find((entry) => entry.role === role && entry.threadId);
    if (found?.threadId) return { threadId: found.threadId, name: found.name };
  }
  return context.fallback;
}

const PARK = /\b(park|shelve|pause|hold off on|put\b.*\bon hold|skip|drop)\b/i;
const REASON = /\b(until|till|after|for now|for later|once)\b(.*)$/i;
const NOW = /\b(next|now|first|top|asap|right away|prioriti[sz]e|start on|do\b|move\b.*\bto now)\b/i;
const ASSIGN = /\b(?:give|hand|assign|pass)\b(.+?)\bto\s+(?:the\s+)?(front[\s-]?end|developer|dev|maintenance)\b/i;
const BACKLOG = /\b(?:add|put|note)\b.*\b(?:backlog|idea|later)\b|^(?:idea|bug|backlog)\s*[:,-]/i;

/** One sentence as an action. */
function readSentence(said: string, context: SteerContext): SteerAction {
  // "Front-end, the colour key is fine": a word to that agent.
  const address = /^(?:hey\s+|ok\s+)?([a-z][a-z\s-]{1,30}?)\s*[,:]\s*(.+)$/i.exec(said);
  const addressed = address ? roleOf(address[1] ?? "") : null;
  if (address && addressed) {
    const agent = agentFor(context, addressed);
    return {
      kind: "message",
      threadId: agent?.threadId ?? null,
      name: agent?.name ?? addressed,
      text: address[2] ?? said,
    };
  }
  const assign = ASSIGN.exec(said);
  if (assign) {
    const role = roleOf(assign[2] ?? "");
    const found = findItem(assign[1] ?? "", { ...context, items: [] });
    if (role && found?.kind === "backlog") {
      const agent = agentFor(context, role);
      return {
        kind: "assign",
        backlogId: found.entry.id,
        title: found.entry.title,
        role,
        name: agent?.name ?? role,
      };
    }
  }
  if (PARK.test(said)) {
    const reasonMatch = REASON.exec(said);
    const subject = reasonMatch ? said.slice(0, reasonMatch.index) : said;
    const found = findItem(subject, context);
    if (found) {
      const reason = reasonMatch ? reasonMatch[0].trim() : "Parked from Steer";
      return found.kind === "backlog"
        ? { kind: "park", target: { backlogId: found.entry.id }, title: found.entry.title, reason }
        : {
            kind: "park",
            target: {
              threadId: found.entry.threadId,
              itemId: found.entry.id,
              number: found.entry.number,
            },
            title: found.entry.title,
            reason,
          };
    }
  }
  if (NOW.test(said)) {
    const found = findItem(said, context);
    if (found?.kind === "backlog")
      return {
        kind: "now",
        backlogId: found.entry.id,
        title: found.entry.title,
        tell: tellFor(context, found.entry.agent),
      };
    if (found?.kind === "item")
      return {
        kind: "message",
        threadId: found.entry.threadId,
        name: context.fallback?.threadId === found.entry.threadId ? context.fallback.name : "agent",
        text: `Do #${found.entry.number} ${found.entry.title} next. (${said})`,
      };
  }
  if (BACKLOG.test(said))
    return {
      kind: "backlog",
      text: said.replace(/^(?:idea|bug|backlog)\s*[:,-]\s*/i, "").trim() || said,
    };
  return {
    kind: "message",
    threadId: context.fallback?.threadId ?? null,
    name: context.fallback?.name ?? "the backlog",
    text: said,
  };
}

/**
 * What Steer will do with what was said, in order. Notes for the same agent in a row are one
 * message; a note with no agent to hear it goes on the backlog.
 */
export function readSteer(text: string, context: SteerContext): ReadonlyArray<SteerAction> {
  const actions: SteerAction[] = [];
  for (const said of sentences(text)) {
    const action = readSentence(said, context);
    const last = actions.at(-1);
    if (action.kind === "message" && action.threadId === null) {
      actions.push({ kind: "backlog", text: action.text });
      continue;
    }
    if (action.kind === "message" && last?.kind === "message" && last.threadId === action.threadId) {
      actions[actions.length - 1] = { ...last, text: `${last.text}. ${action.text}` };
      continue;
    }
    actions.push(action);
  }
  return actions;
}

/** One line for an action's chip. */
export function actionLabel(action: SteerAction): { readonly verb: string; readonly what: string } {
  switch (action.kind) {
    case "now":
      return {
        verb: "Move to Now",
        what: `${action.title}${action.tell ? ` · tell the ${action.tell.name} it's next` : ""}`,
      };
    case "park":
      return { verb: "Park", what: `${action.title} · "${action.reason}"` };
    case "assign":
      return { verb: `Give to ${action.name}`, what: action.title };
    case "message":
      return { verb: `Tell the ${action.name}`, what: `"${action.text}"` };
    case "backlog":
      return { verb: "Add to the backlog", what: action.text };
  }
}
