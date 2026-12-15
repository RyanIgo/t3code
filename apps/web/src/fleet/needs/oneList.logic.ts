import type { HomeChat } from "../home/itemsHomeData";
import type { HomeRepo } from "../phoneRepos/phoneReposData";
import type { Need, ToTestRow } from "./needsData";

/**
 * Fleet fork: the one "waiting on you" list. Every screen (Me, the side panel's repo rows and
 * agent cards, the repo page) reads the hub's Needs you list and its test cards, filtered, and
 * nothing else counts. Grouped by repo, then by agent: a ticket's chat under the ticket, a helper
 * under the dev thread it works for. Pure, so the rules are tested.
 */

/** The four words, the same everywhere. */
export type NeedWord = "fix" | "approve" | "answer" | "test";

const WORD_ORDER: ReadonlyArray<NeedWord> = ["fix", "approve", "answer", "test"];

export const NEED_WORD: Record<NeedWord, string> = {
  fix: "Fix",
  approve: "Approve",
  answer: "Answer",
  test: "Test",
};

export type WordCounts = Readonly<Record<NeedWord, number>>;

const NO_WORDS: WordCounts = { fix: 0, approve: 0, answer: 0, test: 0 };

/**
 * An entry's word, as the hub counts it: questions Answer, approvals (release batches too)
 * Approve, anything stuck, failed or flagged Fix. A "deployed" notice is an FYI: not on the list.
 */
export function needWord(need: Pick<Need, "kind" | "deployed">): NeedWord | null {
  if (need.deployed !== undefined) return null;
  if (need.kind === "question") return "answer";
  if (need.kind === "approval") return "approve";
  return "fix";
}

export interface ListGroupRef {
  /** Matches the agent cards' keys: "agent:developer", "ticket:<id>", "chat:<thread>". */
  readonly key: string;
  readonly kind: "agent" | "ticket" | "chat";
  readonly label: string;
  /** The chat the group opens (the agent's chat, the ticket's, the dev thread). */
  readonly threadId: string;
}

export interface ListEntry {
  readonly key: string;
  readonly word: NeedWord;
  /** How many it counts for: one, or a chat's test cards on one item. */
  readonly count: number;
  readonly app: string | null;
  readonly group: ListGroupRef;
  readonly threadId: string;
  readonly text: string;
  readonly at: string;
  readonly need: Need | null;
  readonly test: ToTestRow | null;
}

export interface ListGroup extends ListGroupRef {
  readonly entries: ReadonlyArray<ListEntry>;
  readonly words: WordCounts;
  readonly total: number;
}

export interface ListRepo {
  /** null: entries no repo claims yet. */
  readonly app: string | null;
  readonly groups: ReadonlyArray<ListGroup>;
  readonly words: WordCounts;
  readonly total: number;
}

export interface OneList {
  readonly repos: ReadonlyArray<ListRepo>;
  readonly words: WordCounts;
  readonly total: number;
}

export interface ListContext {
  readonly repos: ReadonlyArray<Pick<HomeRepo, "app" | "roster" | "tickets" | "otherChats">>;
  /** The Work Items summary's chats: titles, repos, parents and crews (who works for whom). */
  readonly chats: ReadonlyArray<Pick<HomeChat, "threadId" | "app" | "chat" | "parent" | "crew">>;
}

interface Resolved extends ListGroupRef {
  readonly app: string | null;
}

/** Who each chat is: a repo's agent, a ticket's chat, a helper of another chat, or itself. */
function resolver(context: ListContext) {
  const agents = new Map<string, Resolved>();
  const tickets = new Map<string, Resolved>();
  for (const repo of context.repos) {
    for (const agent of repo.roster) {
      const threads = [agent.threadId, ...agent.chats.map((chat) => chat.threadId)];
      for (const threadId of threads)
        if (threadId)
          agents.set(threadId, {
            key: `agent:${agent.role}`,
            kind: "agent",
            label: agent.name,
            threadId,
            app: repo.app,
          });
    }
    const ticketOf = (threadId: string, ticket: { id: string; title: string }) =>
      tickets.set(threadId, {
        key: `ticket:${ticket.id}`,
        kind: "ticket",
        label: ticket.title,
        threadId,
        app: repo.app,
      });
    for (const other of repo.otherChats ?? [])
      if (other.ticket) ticketOf(other.threadId, other.ticket);
    for (const ticket of repo.tickets) if (ticket.agent) ticketOf(ticket.agent, ticket);
  }
  const chats = new Map(context.chats.map((chat) => [chat.threadId, chat]));
  const parents = new Map<string, string>();
  for (const chat of context.chats) {
    for (const member of chat.crew ?? [])
      if (member.thread !== chat.threadId) parents.set(member.thread, chat.threadId);
  }
  for (const chat of context.chats) if (chat.parent) parents.set(chat.threadId, chat.parent);

  const resolve = (threadId: string, title: string | null, depth = 0): Resolved => {
    const known = tickets.get(threadId) ?? agents.get(threadId);
    if (known) return known;
    const parent = parents.get(threadId);
    if (parent && parent !== threadId && depth < 3) return resolve(parent, null, depth + 1);
    const chat = chats.get(threadId);
    return {
      key: `chat:${threadId}`,
      kind: "chat",
      label: chat?.chat ?? title ?? "A chat",
      threadId,
      app: chat?.app ?? null,
    };
  };
  return resolve;
}

/**
 * The hub's group for an entry, when it sends one: a ticket, a repo agent, the chat, or a helper
 * (placed with the dev thread it works for, as that chat's own entries are).
 */
function hubGroup(need: Need, resolve: ReturnType<typeof resolver>): Resolved | null {
  const group = need.group;
  if (!group) return null;
  if (group.kind === "helper")
    return group.threadId ? resolve(group.threadId, group.name ?? null) : null;
  const known = resolve(need.threadId, need.agent ?? need.chat);
  return {
    key: group.key,
    kind: group.kind,
    label: group.name ?? known.label,
    threadId: group.threadId ?? need.threadId,
    app: known.app,
  };
}

const add = (words: WordCounts, word: NeedWord, count: number): WordCounts => ({
  ...words,
  [word]: words[word] + count,
});

const sumWords = (entries: ReadonlyArray<ListEntry>): WordCounts =>
  entries.reduce((words, entry) => add(words, entry.word, entry.count), NO_WORDS);

const totalOf = (words: WordCounts) => WORD_ORDER.reduce((sum, word) => sum + words[word], 0);

const KIND_ORDER: Record<ListGroupRef["kind"], number> = { agent: 0, ticket: 1, chat: 2 };

/** The list's entries: every Needs you entry and every chat's test cards, each in its group. */
function listEntries(
  needs: ReadonlyArray<Need>,
  toTest: ReadonlyArray<ToTestRow>,
  context: ListContext,
): ReadonlyArray<ListEntry> {
  const resolve = resolver(context);
  const entries: ListEntry[] = [];
  for (const need of needs) {
    const word = needWord(need);
    if (!word) continue;
    const group = hubGroup(need, resolve) ?? resolve(need.threadId, need.agent ?? need.chat);
    entries.push({
      key: `need:${need.id}`,
      word,
      count: 1,
      // The hub's repo when it says; else a repo's agent or ticket belongs to that repo, and
      // anything else is where the hub files it.
      app:
        need.repo !== undefined
          ? need.repo
          : group.kind === "chat"
            ? (need.app ?? group.app)
            : group.app,
      group,
      threadId: need.threadId,
      text: need.text,
      at: need.at,
      need,
      test: null,
    });
  }
  for (const row of toTest) {
    if (row.toTest <= 0) continue;
    const group = resolve(row.threadId, row.agent ?? row.chat);
    entries.push({
      key: `test:${row.threadId}:${row.item.number}`,
      word: "test",
      count: row.toTest,
      app: group.kind === "chat" ? (row.app ?? group.app) : group.app,
      group,
      threadId: row.threadId,
      text: `#${row.item.number} ${row.item.title}`,
      at: "",
      need: null,
      test: row,
    });
  }
  return entries;
}

/** The list grouped: repos A to Z (no repo last), then agents, tickets, other chats. */
function groupList(entries: ReadonlyArray<ListEntry>): OneList {
  const byRepo = new Map<string | null, Map<string, ListEntry[]>>();
  const refs = new Map<string, ListGroupRef>();
  for (const entry of entries) {
    const groups = byRepo.get(entry.app) ?? new Map<string, ListEntry[]>();
    byRepo.set(entry.app, groups);
    const list = groups.get(entry.group.key) ?? [];
    list.push(entry);
    groups.set(entry.group.key, list);
    refs.set(`${entry.app}\u0000${entry.group.key}`, entry.group);
  }
  const rank = (entry: ListEntry) => WORD_ORDER.indexOf(entry.word);
  const repos = [...byRepo].map(([app, groups]): ListRepo => {
    const built = [...groups].map(([key, list]): ListGroup => {
      const ref = refs.get(`${app}\u0000${key}`)!;
      const sorted = list.toSorted((a, b) => rank(a) - rank(b) || a.at.localeCompare(b.at));
      const words = sumWords(sorted);
      return { ...ref, entries: sorted, words, total: totalOf(words) };
    });
    const ordered = built.toSorted(
      (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label),
    );
    const words = sumWords(ordered.flatMap((group) => group.entries));
    return { app, groups: ordered, words, total: totalOf(words) };
  });
  const sortedRepos = repos.toSorted((a, b) =>
    a.app === null ? 1 : b.app === null ? -1 : a.app.localeCompare(b.app),
  );
  const words = sumWords(entries);
  return { repos: sortedRepos, words, total: totalOf(words) };
}

/** The whole list, from the hub's reads. */
export const oneList = (
  needs: ReadonlyArray<Need>,
  toTest: ReadonlyArray<ToTestRow>,
  context: ListContext,
): OneList => groupList(listEntries(needs, toTest, context));

const EMPTY_REPO = (app: string): ListRepo => ({ app, groups: [], words: NO_WORDS, total: 0 });

/** One repo's part of the list (empty when nothing waits there). */
export const repoPart = (list: OneList, app: string): ListRepo =>
  list.repos.find((repo) => repo.app === app) ?? EMPTY_REPO(app);

/** One agent's, ticket's or chat's part of a repo (by the cards' key); null when nothing waits. */
export const groupPart = (repo: ListRepo, key: string): ListGroup | null =>
  repo.groups.find((group) => group.key === key) ?? null;

/** What a card or row asks of Rigo besides tests: the entries to answer, approve or fix. */
export const asksIn = (part: { readonly words: WordCounts }): number =>
  part.words.fix + part.words.approve + part.words.answer;

/** The chips under one number, in the fixed order; empty words are left out. */
export const wordChips = (
  words: WordCounts,
): ReadonlyArray<{ readonly word: NeedWord; readonly n: number }> =>
  WORD_ORDER.flatMap((word) => (words[word] > 0 ? [{ word, n: words[word] }] : []));

/** "Fix 1 · Answer 2", the chips as words (hover text, screen readers). */
export const wordsText = (words: WordCounts): string =>
  wordChips(words)
    .map((chip) => `${NEED_WORD[chip.word]} ${chip.n}`)
    .join(" · ");

/** How many waiting in the batches of a repo: the Deploys box's "waiting for your approval". */
export const batchesIn = (repo: ListRepo): number =>
  repo.groups.reduce(
    (sum, group) => sum + group.entries.filter((entry) => entry.need?.batch !== undefined).length,
    0,
  );

export interface RowsGroup<R> {
  readonly group: ListGroup;
  readonly rows: ReadonlyArray<{ readonly key: string; readonly row: R }>;
}

export interface RowsRepo<R> {
  readonly repo: ListRepo;
  readonly groups: ReadonlyArray<RowsGroup<R>>;
}

/**
 * The list laid out with a screen's own rows (one row can hold several entries, a chat's
 * questions): each row once, under the first group that has it, in the list's order.
 */
export function listRows<R>(
  list: OneList,
  rowFor: (entry: ListEntry) => { readonly key: string; readonly row: R } | null,
): ReadonlyArray<RowsRepo<R>> {
  const seen = new Set<string>();
  return list.repos.map((repo) => ({
    repo,
    groups: repo.groups.map((group) => ({
      group,
      rows: group.entries.flatMap((entry) => {
        const found = rowFor(entry);
        if (!found || seen.has(found.key)) return [];
        seen.add(found.key);
        return [found];
      }),
    })),
  }));
}

/** The rows' keys in the list's order: the walk J / K steps through. */
export const rowsOrder = <R>(laid: ReadonlyArray<RowsRepo<R>>): ReadonlyArray<string> =>
  laid.flatMap((repo) => repo.groups.flatMap((group) => group.rows.map((row) => row.key)));
