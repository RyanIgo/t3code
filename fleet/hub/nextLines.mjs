// Each chat's last Next line ("Next (you)", "Next (me)", "Next: …"), saved by the end-of-turn
// check (POST /fleet/asks/<thread>/next) and shown on the chat's card. doc.nextLines[thread].

const KINDS = new Set(["you", "me", "idle"]);
/** Enough for the cards; the oldest go first. */
export const NEXT_LINES_KEEP = 300;
const TEXT_MAX = 300;
const OPEN_DEPLOY = new Set(["requested", "running"]);

/**
 * Whether something runs for the chat that will bring a "Next (me)" follow-up back: one of its
 * helpers (helpersOf in howItWorks.mjs) is running, or a release of its own is under way.
 */
export function nextBacked({ helpers = [], deploys = [] } = {}) {
  return (
    helpers.some((helper) => helper?.run?.state === "running") ||
    deploys.some((deploy) => OPEN_DEPLOY.has(deploy?.status))
  );
}

/** The posted line, cleaned, or null when it isn't one. */
export function cleanNextLine(body) {
  const kind = typeof body?.kind === "string" ? body.kind : "";
  const text = typeof body?.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
  if (!KINDS.has(kind) || !text) return null;
  return { kind, text: text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text };
}

/** doc.nextLines with the chat's line saved at `at`, the oldest dropped past the cap. */
export function storeNextLine(doc, threadId, line, at) {
  doc.nextLines ??= {};
  doc.nextLines[threadId] = { ...line, at };
  const entries = Object.entries(doc.nextLines);
  if (entries.length > NEXT_LINES_KEEP)
    for (const [id] of entries
      .toSorted((a, b) => String(a[1]?.at).localeCompare(String(b[1]?.at)))
      .slice(0, entries.length - NEXT_LINES_KEEP))
      delete doc.nextLines[id];
  return doc.nextLines[threadId];
}

/** How long a Next line stays on its card; an older one is no longer where the chat stands. */
export const NEXT_LINE_SHOWN_MS = 7 * 24 * 60 * 60 * 1000;
const CARD_TEXT_MAX = 160;

/** The lines the cards show (GET /fleet/items-home `next`): recent ones, kept short for the wire. */
export function cardNextLines(nextLines, nowMs = Date.now()) {
  const shown = {};
  for (const [threadId, line] of Object.entries(nextLines ?? {})) {
    const at = Date.parse(line?.at ?? "");
    if (Number.isNaN(at) || nowMs - at > NEXT_LINE_SHOWN_MS) continue;
    const text = String(line.text ?? "");
    shown[threadId] = {
      kind: line.kind,
      text: text.length > CARD_TEXT_MAX ? `${text.slice(0, CARD_TEXT_MAX - 1)}…` : text,
      at: line.at,
    };
  }
  return shown;
}
