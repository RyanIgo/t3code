// A chat's Page: markdown-ish text with sections (# headings) and task lines (- [ ] / - [x] /
// - [!]). Pure functions only; the hub stores the text in the notes under `pages[threadId]`.

export const DEFAULT_SECTIONS = [
  "Working on",
  "Priority",
  "Squirrels",
  "To test",
  "Feedback",
  "Done",
];

export function defaultPage() {
  return DEFAULT_SECTIONS.map((name) => `# ${name}\n`).join("\n");
}

export const MAX_PAGE_CHARS = 200_000;

const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const TASK = /^(\s*(?:[-*+]|\d+\.)\s)\[([ xX!~])\]\s?(.*)$/;

const norm = (name) => name.trim().toLowerCase();
const split = (text) => text.split("\n");

/** Longest-common-subsequence alignment: for each line of `a`, its index in `b` or -1. */
function align(a, b) {
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) return null;
  const width = m + 1;
  const table = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const map = new Array(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      map[i] = j;
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  return map;
}

const same = (x, y) => x.length === y.length && x.every((line, index) => line === y[index]);

/**
 * Three-way merge by lines. `base` is what an editor started from, `mine` its edit and `theirs`
 * what is stored now. Changes on different lines both land; when both changed the same lines,
 * both versions are kept (mine first) so nothing is lost.
 */
export function mergeText(base, mine, theirs) {
  if (mine === theirs) return mine;
  if (base === theirs) return mine;
  if (base === mine) return theirs;
  const b = split(base);
  const a = split(mine);
  const t = split(theirs);
  const toA = align(b, a);
  const toT = align(b, t);
  if (!toA || !toT) return mine;
  const anchors = [];
  for (let i = 0; i < b.length; i++) if (toA[i] !== -1 && toT[i] !== -1) anchors.push(i);
  anchors.push(b.length);
  const out = [];
  let prevB = -1;
  let prevA = -1;
  let prevT = -1;
  for (const anchor of anchors) {
    const endA = anchor === b.length ? a.length : toA[anchor];
    const endT = anchor === b.length ? t.length : toT[anchor];
    const baseChunk = b.slice(prevB + 1, anchor);
    const aChunk = a.slice(prevA + 1, endA);
    const tChunk = t.slice(prevT + 1, endT);
    if (same(aChunk, baseChunk)) out.push(...tChunk);
    else if (same(tChunk, baseChunk) || same(aChunk, tChunk)) out.push(...aChunk);
    else out.push(...aChunk, ...tChunk);
    if (anchor < b.length) out.push(b[anchor]);
    prevB = anchor;
    prevA = endA;
    prevT = endT;
  }
  return out.join("\n");
}

/** The range of lines under a heading: [headingIndex, endExclusive], or null. */
function sectionRange(lines, name) {
  const want = norm(name);
  for (let i = 0; i < lines.length; i++) {
    const heading = HEADING.exec(lines[i]);
    if (!heading || norm(heading[2]) !== want) continue;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const next = HEADING.exec(lines[j]);
      if (next && next[1].length <= heading[1].length) {
        end = j;
        break;
      }
    }
    return [i, end];
  }
  return null;
}

/** A task line from free text: keeps "- ..." and numbered lines, otherwise makes a task. */
export function asLine(text) {
  const line = text.replace(/\r?\n/g, " ").trimEnd();
  return /^\s*(?:[-*+]|\d+\.)\s/.test(line) ? line : `- [ ] ${line.trim()}`;
}

/** Adds a line at the end of a section (or its top), creating the section when it is missing. */
export function addLine(text, section, line, { top = false } = {}) {
  const lines = split(text);
  const entry = asLine(line);
  const range = sectionRange(lines, section);
  if (!range) {
    while (lines.length > 0 && lines.at(-1).trim() === "") lines.pop();
    lines.push("", `# ${section.trim()}`, entry);
    return `${lines.join("\n")}\n`;
  }
  const [start, end] = range;
  let at = start + 1;
  if (!top) {
    at = end;
    while (at > start + 1 && lines[at - 1].trim() === "") at--;
  }
  lines.splice(at, 0, entry);
  return lines.join("\n");
}

/** One line by 1-based number or by a unique, case-insensitive piece of its text. */
export function findLine(text, needle) {
  const lines = split(text);
  const wanted = String(needle).trim();
  if (/^\d+$/.test(wanted)) {
    const index = Number(wanted) - 1;
    return index >= 0 && index < lines.length && lines[index].trim() !== ""
      ? { index }
      : { error: `There is no line ${wanted}.` };
  }
  const lower = wanted.toLowerCase();
  const hits = lines.flatMap((line, index) =>
    lower !== "" && !HEADING.test(line) && line.toLowerCase().includes(lower) ? [index] : [],
  );
  if (hits.length === 1) return { index: hits[0] };
  return {
    error:
      hits.length === 0
        ? `No line matches "${wanted}".`
        : `${hits.length} lines match "${wanted}"; use a longer piece of it or its line number.`,
  };
}

export function removeLine(text, needle) {
  const found = findLine(text, needle);
  if (found.error) return found;
  const lines = split(text);
  const [line] = lines.splice(found.index, 1);
  return { text: lines.join("\n"), line };
}

export function moveLine(text, needle, section, options) {
  const removed = removeLine(text, needle);
  if (removed.error) return removed;
  return { text: addLine(removed.text, section, removed.line, options), line: removed.line };
}

const MARKS = { open: " ", done: "x", failed: "!", doing: "~" };

/** Sets a line's checkbox (open, done, failed, doing); a plain line becomes a task. */
export function markLine(text, needle, state) {
  const mark = MARKS[state];
  if (!mark) return { error: `State must be one of ${Object.keys(MARKS).join(", ")}.` };
  const found = findLine(text, needle);
  if (found.error) return found;
  const lines = split(text);
  const line = lines[found.index];
  const task = TASK.exec(line);
  lines[found.index] = task
    ? `${task[1]}[${mark}] ${task[3]}`
    : `- [${mark}] ${line.replace(/^\s*(?:[-*+]|\d+\.)\s/, "").trim()}`;
  return { text: lines.join("\n"), line: lines[found.index] };
}

/** Per section: how many task lines are open, and how many lines in all. For lists and badges. */
export function sectionCounts(text) {
  const lines = split(text);
  const out = [];
  let current = null;
  for (const line of lines) {
    const heading = HEADING.exec(line);
    if (heading) {
      current = { name: heading[2], open: 0, lines: 0 };
      out.push(current);
      continue;
    }
    if (!current || line.trim() === "") continue;
    current.lines++;
    const task = TASK.exec(line);
    if (task && (task[2] === " " || task[2] === "!" || task[2] === "~")) current.open++;
  }
  return out;
}

/** The text with line numbers, as agents read it. */
export function numbered(text) {
  return split(text)
    .map((line, index) => `${String(index + 1).padStart(3)}  ${line}`)
    .join("\n");
}

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Page images are stored by content hash; the Page text refers to one as `![name](img:<id>)`. */
export const IMAGE_ID = /^[a-f0-9]{24}\.(?:png|jpg|gif|webp)$/;

/** The kind of a picture by its first bytes (never by what the sender claims); SVG is refused. */
export function sniffImage(bytes) {
  const starts = (...head) => head.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return { ext: "png", mime: "image/png" };
  if (starts(0xff, 0xd8, 0xff)) return { ext: "jpg", mime: "image/jpeg" };
  if (starts(0x47, 0x49, 0x46, 0x38)) return { ext: "gif", mime: "image/gif" };
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return { ext: "webp", mime: "image/webp" };
  return null;
}

export const IMAGE_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

// Comments on Page lines, like comments on a shared document: kept beside the text (never in
// it), each thread pinned to a line by its anchor, the line's words without indent, bullet or
// checkbox, so ticking a line or moving it keeps its comments. A thread whose line is gone shows
// as "line removed" until it is resolved.

export const MAX_COMMENT_CHARS = 4000;

/**
 * The comment types, the one list everything reads: the Page shows them as one-click chips, a
 * capture starts as the first one, desk.mjs prints them, and agents fix by `order`. Add, rename
 * or recolour a type here only. `ticks` also ticks the line and closes the thread; `capture` is
 * the type a Mark up capture starts as (sent as type "capture").
 */
export const COMMENT_TYPES = [
  {
    id: "bug",
    label: "Bug",
    color: "#dc2626",
    order: 1,
    hint: "Broken. Fixed first.",
    capture: true,
  },
  {
    id: "change",
    label: "Change",
    color: "#d97706",
    order: 2,
    hint: "Works, but make it different.",
  },
  { id: "question", label: "Question", color: "#2563eb", order: 3, hint: "Needs an answer." },
  {
    id: "good",
    label: "Looks good",
    color: "#16a34a",
    order: 4,
    hint: "Ticks the line and closes the comment.",
    ticks: true,
  },
];
const commentType = (id) =>
  COMMENT_TYPES.find((type) => (id === "capture" ? type.capture : type.id === id)) ?? null;
const MAX_THREADS = 500;

/** The anchor of a Page line: its words, lower-case, without indent, bullet, checkbox or #. */
export function lineAnchor(line) {
  return String(line ?? "")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
    .replace(/^\[[ xX!~]\]\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 300);
}

const commentText = (text) =>
  String(text ?? "")
    .replace(/\r\n/g, "\n")
    .trim();

/**
 * What a comment is, set when it is made: a person's is `new` (starts a thread) or `response`
 * (a reply); an agent's is `agent`. Older comments without one get it from their place.
 */
const commentKind = (by, first) => (by === "agent" ? "agent" : first ? "new" : "response");

/**
 * One comment change, answering { threads, thread } or { error }. Ops: `new` { anchor, text,
 * type? }, `reply` { thread, text, type? }, `resolve` { thread, resolved }, `type` { thread,
 * type }, `resolveLine` { anchor }. A ticking type closes the thread (the route ticks the line).
 */
export function changeComments(threads, body, { at, by, id }) {
  const list = Array.isArray(threads) ? threads.map((t) => ({ ...t, items: [...t.items] })) : [];
  const text = commentText(body?.text);
  const tooLong = text.length > MAX_COMMENT_CHARS;
  if (body?.op === "new") {
    const anchor = lineAnchor(body.anchor);
    if (!anchor) return { error: "new needs { anchor: <the line's text>, text }" };
    if (!text || tooLong) return { error: `A comment is 1 to ${MAX_COMMENT_CHARS} characters.` };
    if (list.length >= MAX_THREADS) return { error: "This Page has too many comment threads." };
    const type = commentType(body.type);
    const thread = {
      id,
      anchor,
      line: String(body.anchor).trim().slice(0, 300),
      ...(type ? { type: type.id } : {}),
      resolved: !!type?.ticks,
      createdAt: at,
      updatedAt: at,
      items: [{ id: `${id}-1`, by, kind: commentKind(by, true), text, at }],
    };
    list.push(thread);
    return { threads: list, thread };
  }
  if (body?.op === "resolveLine") {
    const anchor = lineAnchor(body.anchor);
    const hit = list.filter((t) => t.anchor === anchor && !t.resolved);
    for (const t of hit) Object.assign(t, { resolved: true, updatedAt: at });
    return { threads: list, thread: null, count: hit.length };
  }
  const thread = list.find((t) => t.id === body?.thread);
  if (!thread) return { error: "No comment thread with that id." };
  if (body.op === "reply") {
    if (!text || tooLong) return { error: `A comment is 1 to ${MAX_COMMENT_CHARS} characters.` };
    const type = body.type ? commentType(body.type) : null;
    if (body.type && !type)
      return { error: `type must be one of ${COMMENT_TYPES.map((t) => t.id).join(", ")}` };
    const kind = commentKind(by, false);
    thread.items.push({ id: `${thread.id}-${thread.items.length + 1}`, by, kind, text, at });
    if (type) thread.type = type.id;
    // Answering opens a resolved thread again, unless the answer is a ticking type.
    Object.assign(thread, { resolved: !!type?.ticks, updatedAt: at });
    return { threads: list, thread };
  }
  if (body.op === "resolve") {
    Object.assign(thread, { resolved: body.resolved !== false, updatedAt: at });
    return { threads: list, thread };
  }
  if (body.op === "type") {
    const type = commentType(body.type);
    if (body.type && !type)
      return { error: `type must be one of ${COMMENT_TYPES.map((t) => t.id).join(", ")}` };
    if (type) thread.type = type.id;
    else delete thread.type;
    Object.assign(thread, { updatedAt: at, ...(type?.ticks ? { resolved: true } : {}) });
    return { threads: list, thread };
  }
  return { error: "op must be new, reply, resolve, type or resolveLine" };
}

/** Threads with the line number they sit on now (1-based), or null when the line is gone. */
export function placeComments(text, threads) {
  const anchors = split(text).map(lineAnchor);
  return (threads ?? []).map((thread) => {
    const index = anchors.indexOf(thread.anchor);
    return { ...thread, lineNumber: index === -1 ? null : index + 1 };
  });
}

/** Removes a line and the lines indented under it (its sub-items): "dismiss". */
export function dismissLine(text, needle) {
  const found = findLine(text, needle);
  if (found.error) return found;
  const lines = split(text);
  const indent = (line) => /^\s*/.exec(line)[0].replace(/\t/g, "  ").length;
  const own = indent(lines[found.index]);
  let end = found.index + 1;
  while (
    end < lines.length &&
    lines[end].trim() !== "" &&
    !HEADING.test(lines[end]) &&
    indent(lines[end]) > own
  )
    end++;
  const removed = lines.splice(found.index, end - found.index);
  return { text: lines.join("\n"), line: removed[0], removed };
}
