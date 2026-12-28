import { textBlocks } from "../workItems/LinkedText";
import {
  AGENT_ASKS_ID,
  ITEM_TYPES,
  type ItemComment,
  nextFallback,
  openAgentAsks,
  openComments,
  timeAgo,
  type WorkItem,
} from "../workItems/workItems";
import type { Need } from "../needs/needsData";

/**
 * Fleet fork: what a chat is waiting on Rigo for, as one list both the ticket screen and a Work
 * Item can show with WaitingBlock: each ask in a sentence, why it's needed, what led to it, the
 * steps or choices, and what it links to. Only says what the cards, needs and ticket say.
 */
export interface WaitingChoice {
  readonly label: string;
  readonly does: string | null;
  readonly rec: boolean;
}
export interface WaitingLink {
  readonly label: string;
  readonly url: string;
}
export interface WaitingAsk {
  readonly key: string;
  readonly kind: "test" | "question" | "note";
  readonly where: "phone" | "computer" | null;
  readonly minutes: number | null;
  readonly ask: string;
  readonly detail: string | null;
  readonly steps: ReadonlyArray<string>;
  readonly why: string | null;
  readonly background: ReadonlyArray<string>;
  readonly pass: string | null;
  readonly choices: ReadonlyArray<WaitingChoice>;
  readonly links: ReadonlyArray<WaitingLink>;
  readonly skipped: boolean;
  /** The test or question card behind it, and the item (or Agent asks entry) the card is on. */
  readonly card: ItemComment | null;
  readonly item: WorkItem | null;
  /** The Needs you entry behind it, when it isn't a card. */
  readonly need: Need | null;
}

/** "Fix #1", or "General question" for the questions not about one item. */
export const itemName = (item: Pick<WorkItem, "general" | "number" | "type">): string =>
  item.general
    ? "General question"
    : `${ITEM_TYPES.find((type) => type.id === item.type)?.label ?? "Item"} #${item.number}`;

/** "7 h ago" within a day, else "Dec 15". */
export function dayLabel(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  if (now.getTime() - at.getTime() < 24 * 60 * 60_000) return timeAgo(iso, now);
  return at.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** `text` cut at a word to about `max` characters. */
export function clipWords(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), Math.floor(max / 2))).trimEnd()}…`;
}

const LONG_ASK = 180;

/** A card's text as the one-sentence ask, its numbered steps, and whatever else it says. */
export function splitAsk(text: string): {
  readonly ask: string;
  readonly steps: ReadonlyArray<string>;
  readonly detail: string | null;
} {
  const blocks = textBlocks(text);
  const first = blocks.findIndex((block) => block.kind === "p");
  const lead = blocks[first];
  let ask = lead?.kind === "p" ? lead.text : "";
  const rest: string[] = [];
  if (ask.length > LONG_ASK) {
    const sentence = /^(.{20,}?[.?!])\s+(?=[A-Z“"])(.+)$/.exec(ask);
    if (sentence) {
      ask = sentence[1]!;
      rest.push(sentence[2]!);
    }
  }
  let steps: ReadonlyArray<string> = [];
  blocks.forEach((block, index) => {
    if (index === first) return;
    if (block.kind === "ol" && steps.length === 0) {
      steps = block.items;
      // A "STEPS:" heading over the list is the block's own heading already.
      if (/^[A-Z ]+:$/.test(rest.at(-1) ?? "")) rest.pop();
    } else if (block.kind === "ol" || block.kind === "ul")
      rest.push(
        ...block.items.map((item, at) =>
          block.kind === "ol" ? `${block.start + at}. ${item}` : `- ${item}`,
        ),
      );
    else rest.push(block.kind === "h" ? `${block.text}:` : block.text);
  });
  return {
    ask: ask || (steps.length > 0 ? "Follow these steps." : "Read what the agent raised."),
    steps,
    detail: rest.length > 0 ? rest.join("\n") : null,
  };
}

const URLS = /https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g;

/** A pull request or issue by its number, else the host and path. */
export function webLinkLabel(url: string): string {
  const github = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/.exec(url);
  if (github) return `${github[1] === "pull" ? "PR" : "Issue"} #${github[2]}`;
  try {
    const { host, pathname } = new URL(url);
    return clipWords(`${host}${pathname === "/" ? "" : pathname}`, 48);
  } catch {
    return url;
  }
}

/** The links an ask names: its preview first, then each address in its words, once each. */
function linksIn(
  preview: string | null,
  texts: ReadonlyArray<string | null | undefined>,
): ReadonlyArray<WaitingLink> {
  const links: WaitingLink[] = [];
  const add = (url: string, label: string) => {
    if (!links.some((link) => link.url === url)) links.push({ url, label });
  };
  if (preview) {
    const host = webLinkLabel(preview).split("/")[0];
    add(preview, `Preview (${host})`);
  }
  for (const text of texts) for (const url of text?.match(URLS) ?? []) add(url, webLinkLabel(url));
  return links;
}

const runsHere = (url: string | null): boolean =>
  url !== null && /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url);

export interface TicketFacts {
  readonly state: string;
  readonly waitingFor: string | null;
  readonly steps?: ReadonlyArray<{ readonly text: string; readonly at: string }> | undefined;
  readonly updatedAt?: string;
}

export interface LastAnswer {
  readonly question: string | null;
  readonly answer: string;
  readonly at: string;
}

/** Rigo's latest decision on a chat's items, as its question and what he answered. */
export function lastAnswer(items: ReadonlyArray<WorkItem>): LastAnswer | null {
  const decided = items
    .flatMap((item) => item.comments)
    .filter((comment) => comment.kind === "decided")
    .toSorted((a, b) => a.at.localeCompare(b.at))
    .at(-1);
  if (!decided) return null;
  // The hub writes an answer down as "<question> → <answer>".
  const split = decided.text.indexOf(" → ");
  return split < 0
    ? { question: null, answer: decided.text, at: decided.at }
    : {
        question: decided.text.slice(0, split),
        answer: decided.text.slice(split + 3),
        at: decided.at,
      };
}

/**
 * Whether what a ticket says it waits for was answered already, so it isn't his move any more: the
 * question it names, or one that was open when the ticket last moved (the hub's own rule).
 */
function alreadyAnswered(ticket: TicketFacts, items: ReadonlyArray<WorkItem>): boolean {
  const waited = ticket.waitingFor?.trim();
  const moved = ticket.updatedAt;
  return items
    .flatMap((item) => item.comments)
    .some((comment) => {
      if (waited && comment.kind === "decided" && comment.text.startsWith(`${waited} → `))
        return true;
      const at = comment.kind === "question" ? comment.answer?.at : undefined;
      return Boolean(at && moved && comment.at <= moved && at >= moved);
    });
}

/**
 * What led to an ask when its card doesn't say: the item's last decision, where the agent is with
 * it, and the ticket's last step, oldest first and dated.
 */
function recordedBackground(
  item: WorkItem | null,
  ticket: TicketFacts | null,
  now: Date,
): ReadonlyArray<string> {
  const decided = item?.comments.findLast((comment) => comment.kind === "decided");
  const step = ticket?.steps?.at(-1);
  const lines = [
    decided ? { at: decided.at, text: `decided: ${clipWords(decided.text, 200)}` } : null,
    item?.progress?.text
      ? { at: item.progress.at, text: clipWords(item.progress.text, 200) }
      : null,
    step ? { at: step.at, text: clipWords(step.text, 200) } : null,
  ].filter((line) => line !== null);
  return lines
    .filter((line, index) => lines.findIndex((other) => other.text === line.text) === index)
    .toSorted((a, b) => a.at.localeCompare(b.at))
    .map((line) => [dayLabel(line.at, now), line.text].filter(Boolean).join(": "));
}

function cardAsk(
  card: ItemComment,
  item: WorkItem,
  ticket: TicketFacts | null,
  now: Date,
): WaitingAsk {
  const test = card.kind === "test";
  const { ask, steps, detail } = splitAsk(card.text);
  const name = itemName(item);
  const about = item.general ? name : `${name}, “${item.title}”`;
  const background =
    (card.background ?? []).length > 0
      ? card.background!
      : recordedBackground(item.general ? null : item, ticket, now);
  const why =
    card.why ??
    (test
      ? `It's the check for ${about}. A Pass clears it; a Fail sends it back to the agent with your note.`
      : card.changes
        ? `Your answer changes: ${card.changes}`
        : item.general
          ? null
          : `The agent needs your answer to go on with ${about}.`);
  const said = card.choices ?? [];
  const choices = (
    said.length > 0 ? said : card.options.map((label) => ({ label, does: null }))
  ).map((choice) => ({ ...choice, rec: choice.label === card.rec }));
  return {
    key: card.id,
    kind: test ? "test" : "question",
    where: card.where ?? (runsHere(card.preview) ? "computer" : null),
    minutes: card.minutes ?? null,
    ask,
    detail,
    steps,
    why,
    background,
    pass: card.pass,
    choices,
    links: linksIn(card.preview, [card.text, why, ...background]),
    skipped: card.skipped === true,
    card,
    item,
    need: null,
  };
}

function needAsk(need: Need, item: WorkItem | null, now: Date, ticket: TicketFacts | null) {
  const { ask, steps, detail } = splitAsk(need.text);
  const does = new Map((need.choices ?? []).map((choice) => [choice.label, choice.does ?? null]));
  const labels = need.options.length > 0 ? need.options : [...does.keys()];
  const background = need.background ?? recordedBackground(item, ticket, now);
  return {
    key: need.id,
    kind: need.kind === "question" || labels.length > 0 ? "question" : "note",
    where: need.where ?? null,
    minutes: null,
    ask,
    detail,
    steps,
    why: need.why ?? (need.changes ? `Your answer changes: ${need.changes}` : null),
    background,
    pass: null,
    choices: labels.map((label) => ({
      label,
      does: does.get(label) ?? null,
      rec: label === need.rec,
    })),
    links: [
      ...(need.links ?? []),
      ...linksIn(null, [need.text, need.why, ...background]).filter(
        (link) => !(need.links ?? []).some((known) => known.url === link.url),
      ),
    ],
    skipped: false,
    card: null,
    item,
    need,
  } satisfies WaitingAsk;
}

const noteAsk = (key: string, ask: string, item: WorkItem | null, background: string[] = []) =>
  ({
    key,
    kind: "note",
    where: null,
    minutes: null,
    ask,
    detail: null,
    steps: [],
    why: null,
    background,
    pass: null,
    choices: [],
    links: linksIn(null, [ask, ...background]),
    skipped: false,
    card: null,
    item,
    need: null,
  }) satisfies WaitingAsk;

/**
 * Everything a chat waits on Rigo for, in the order to take it: what agents raised, questions,
 * tests, items that need him without a card, and last what he skipped. A ticket that says it waits
 * on him with nothing else open gives its own line.
 */
export function waitingAsks(input: {
  readonly items: ReadonlyArray<WorkItem>;
  readonly asks: WorkItem | null;
  /** This chat's Needs you entries. */
  readonly needs: ReadonlyArray<Need>;
  readonly ticket: TicketFacts | null;
  readonly now: Date;
}): ReadonlyArray<WaitingAsk> {
  const { ticket, now } = input;
  const items = input.items.filter((item) => !item.stashed && item.status !== "done");
  const general = input.asks;
  const cards = [
    ...(general ? openAgentAsks(general).map((card) => cardAsk(card, general, ticket, now)) : []),
    ...items.flatMap((item) => openComments(item).map((card) => cardAsk(card, item, ticket, now))),
  ];
  const shown = new Set(cards.map((ask) => ask.key));
  const raised = input.needs
    .filter((need) => need.question === undefined || !shown.has(need.question))
    .map((need) =>
      needAsk(need, items.find((item) => item.id === need.item?.id) ?? null, now, ticket),
    );
  const covered = new Set([...cards, ...raised].map((ask) => ask.item?.id));
  const rest = items
    .filter((item) => item.summary.needsYou && !covered.has(item.id))
    .flatMap((item) => {
      const next = item.forYou.next ?? nextFallback(item);
      return next ? [noteAsk(item.id, `${itemName(item)}: ${next}`, item)] : [];
    });
  const open = [
    ...raised,
    ...cards.filter((ask) => ask.kind === "question" && !ask.skipped),
    ...cards.filter((ask) => ask.kind === "test"),
    ...rest,
    ...cards.filter((ask) => ask.kind === "question" && ask.skipped),
  ];
  if (open.length > 0 || ticket?.state !== "you") return open;
  if (alreadyAnswered(ticket, general ? [...input.items, general] : input.items)) return open;
  return [
    noteAsk("ticket", ticket.waitingFor ?? "Read where the ticket stands and close it.", null, [
      ...recordedBackground(null, ticket, now),
    ]),
  ];
}

/**
 * "Waiting on you · your review · on your computer · about 3 min". `inSlot`: under a heading
 * that already says Waiting on you, so it leads with what it is ("A review · …").
 */
export function waitingKicker(ask: WaitingAsk, inSlot = false): string {
  const what = ask.kind === "test" ? "review" : ask.kind === "question" ? "question" : null;
  const lead = inSlot
    ? [ask.skipped ? "You put this off" : null, what ? `A ${what}` : ask.skipped ? null : "For you"]
    : [
        ask.skipped ? "You put this off" : "Waiting on you",
        what ? `${what === "review" ? "your" : "a"} ${what}` : null,
      ];
  return [
    ...lead,
    ask.where === "computer" ? "on your computer" : ask.where === "phone" ? "on your phone" : null,
    ask.minutes ? `about ${ask.minutes} min` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export interface FeedbackShort {
  readonly label: string;
  /** What it asks of the agent, so the label alone is a clear message. */
  readonly means: string;
}
export const FEEDBACK_SHORTS: ReadonlyArray<FeedbackShort> = [
  {
    label: "Not enough context",
    means: "Say what this is, why it's needed and what each choice does, then ask again.",
  },
  { label: "Wrong direction", means: "Stop and rethink this before going on." },
  { label: "Too long", means: "Say it again in a few short bullets." },
];

/**
 * Rigo's feedback on an ask as the change that records it: on a question or something raised, its
 * own feedback (it stays open); on a test or a plain line, a feedback reply on the item. Null when
 * this ask can't take any.
 */
export function feedbackChange(
  ask: WaitingAsk,
  short: FeedbackShort | null,
  note: string,
): Record<string, unknown> | null {
  const text = feedbackText(short, note);
  const entry =
    ask.need?.entryId ?? (ask.card?.kind === "question" ? `q-${ask.card.id}` : undefined);
  if (entry) return { op: "entry-feedback", entry, kind: "respond", text };
  // Something raised has no card of its own to name, and only its own history keeps it open.
  if (ask.need || !ask.item || ask.item.general) return null;
  return feedbackOn(ask.item, ask.card ? ask.ask : null, text);
}

export const feedbackText = (short: FeedbackShort | null, note: string): string =>
  [short ? `${short.label}. ${short.means}` : "", note.trim()].filter(Boolean).join(" ");

/** Feedback on something the agent wrote on an item, as a reply that answers nothing. */
export const feedbackOn = (
  item: WorkItem,
  about: string | null,
  text: string,
): Record<string, unknown> => ({
  op: "comment",
  item: item.id,
  kind: "note",
  text: `${about ? `About "${clipWords(about, 100)}": ` : ""}${text}`,
  images: [],
  reply: "feedback",
  keepRaised: true,
});

/** What he picked or wrote for one ask, kept until he presses Send. */
export interface Draft {
  readonly choice: string | null;
  readonly text: string;
  readonly images: ReadonlyArray<string>;
}
export const NO_DRAFT: Draft = { choice: null, text: "", images: [] };
export const SKIP = "Skip / decide later";
export const PASS = "Pass";
export const FAIL = "Fail";
/** how Fail reads on a review (the choice itself stays Fail). */
export const NEEDS_CHANGES = "Needs changes";

/** What he can pick for an ask, as the form lists it. */
export function draftChoices(ask: WaitingAsk): ReadonlyArray<WaitingChoice> {
  const plain = (label: string) => ({ label, does: null, rec: false });
  if (ask.kind === "test") return [plain(PASS), plain(FAIL)];
  if (ask.choices.length > 0) return ask.choices;
  return ask.kind === "note" && ask.need ? [plain("Got it")] : [];
}

/**
 * Whether an answer can carry his own words: not where the hub acts on the exact choice (a release
 * batch, a machine's key, an auditor's finding) or only notes that he saw it.
 */
export const takesWords = ({ need }: WaitingAsk): boolean =>
  !need ||
  [
    need.machineKey,
    need.finding,
    need.batch,
    need.deploy,
    need.deployed,
    need.stalled || undefined,
  ].every((only) => only === undefined);

/** Whether a draft is ready to send, or what is still missing from it. */
export function draftState(ask: WaitingAsk, draft: Draft | undefined): "empty" | "ready" | string {
  if (!draft) return "empty";
  const said = draft.text.trim() !== "" || draft.images.length > 0;
  if (ask.kind !== "test") return draft.choice || said ? "ready" : "empty";
  if (draft.choice === FAIL && !said) return "Say what you saw, so the agent can fix it.";
  if (draft.choice) return "ready";
  return said ? "Pick Pass or Fail." : "empty";
}

/** His pick and his words as one answer: the pick stays first and whole. */
export const answerText = ({ choice, text }: Draft): string => {
  const said = text.trim();
  if (!choice || choice === SKIP || !said) return choice ?? said;
  return `${choice}${/[.?!]$/.test(choice) ? "" : "."} ${said}`;
};

/** Where Rigo's answer to an ask goes, as the Work Items change that records it. */
export function answerBody(ask: WaitingAsk, answer: string): Record<string, unknown> {
  return {
    op: "answer",
    item: ask.item?.general ? AGENT_ASKS_ID : ask.item?.id,
    question: ask.card?.id,
    answer,
  };
}
