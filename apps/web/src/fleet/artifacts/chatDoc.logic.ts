import type { CharterSet, ChatDoc } from "./chatArtifacts.logic";

/**
 * The chat's doc button and panel: which tabs changed since Rigo read them, the tab one
 * click opens on, and the button's name. Pure; what was read is kept per doc on this device.
 */

/** Release flag: one doc button per chat in place of the Artifacts pop-up. */
export const CHAT_DOC_FLAG = "0e167dfcad94-ok";

/** What was read of one doc: the version first opened, each tab's version when last read. */
export interface DocSeen {
  readonly opened: number;
  readonly tabs: Readonly<Record<string, number>>;
  /** The tab last read, where the doc opens when nothing is new. */
  readonly last: string | null;
}

/** The panel's own tabs after the doc's. */
export const PAGES_TAB = "t3:pages";
export const NOTES_TAB = "t3:notes";

/** The doc's tabs changed since they were last read; none before the doc was ever opened. */
export function unseenTabs(doc: ChatDoc, seen: DocSeen | null): ReadonlySet<string> {
  if (!seen) return new Set();
  return new Set(
    doc.tabs
      .filter((tab) => tab.version > (seen.tabs[tab.key] ?? seen.opened))
      .map((tab) => tab.key),
  );
}

/** The button's dot: never opened here, or a tab changed since it was read. */
export const docChanged = (doc: ChatDoc, seen: DocSeen | null): boolean =>
  seen === null || unseenTabs(doc, seen).size > 0;

/** Where one click opens it: the first tab that changed, else the one last read, else the first. */
export function openingTab(doc: ChatDoc, seen: DocSeen | null): string {
  const unseen = unseenTabs(doc, seen);
  const changed = doc.tabs.find((tab) => unseen.has(tab.key));
  if (changed) return changed.key;
  if (seen?.last && doc.tabs.some((tab) => tab.key === seen.last)) return seen.last;
  return doc.tabs[0]?.key ?? PAGES_TAB;
}

/** `key` read now: a first read counts every tab as read at the doc's version. */
export function markRead(doc: ChatDoc, seen: DocSeen | null, key: string): DocSeen {
  const tab = doc.tabs.find((entry) => entry.key === key);
  const opened = seen?.opened ?? doc.version;
  if (!tab) return { opened, tabs: seen?.tabs ?? {}, last: seen?.last ?? null };
  return { opened, tabs: { ...seen?.tabs, [key]: tab.version }, last: key };
}

/** The button names the doc: "Charter #<n>" for a charter's doc, else the doc's title. */
export function docButtonLabel(doc: ChatDoc, charters: ReadonlyArray<CharterSet>): string {
  const charter = charters.find((entry) => entry.page === doc.id);
  return charter ? `Charter #${charter.number}` : doc.title;
}

export function parseDocSeen(raw: string | null): DocSeen | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { opened, tabs, last } = value as Record<string, unknown>;
    if (typeof opened !== "number") return null;
    const read: Record<string, number> = {};
    if (typeof tabs === "object" && tabs !== null)
      for (const [key, version] of Object.entries(tabs))
        if (typeof version === "number") read[key] = version;
    return { opened, tabs: read, last: typeof last === "string" ? last : null };
  } catch {
    return null;
  }
}
