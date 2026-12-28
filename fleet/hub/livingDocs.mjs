// Living docs: a hub page made of tabs (a charter's Charter, Plan, Sketches, Notes) that
// agents edit one tab at a time. Every change is a numbered version kept as its own file beside the
// doc, whole and self-describing so a later move to Postgres can import each file as one row.
// Restoring copies an old version's tabs in as the newest version, so nothing is lost. Pure.

export const DEFAULT_TABS = [
  { key: "charter", title: "Charter" },
  { key: "plan", title: "Plan" },
  { key: "sketches", title: "Sketches" },
  { key: "notes", title: "Notes" },
];
export const MAX_TABS = 12;
const TAB_KEY = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_AUTHOR = 80;

const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Who made a change, as it reads on the page: an agent's own name ("M8 helper") or its sign-in. */
export const cleanAuthor = (value) => text(value, MAX_AUTHOR) || null;

/**
 * The tabs of a published doc, each `{ key, title, html, version }`, or `{ error }`. Without tabs
 * a doc starts with the four charter tabs, empty. `version` is the doc version that last changed it.
 */
export function cleanTabs(tabs, version) {
  const given = tabs === undefined ? DEFAULT_TABS.map((tab) => ({ ...tab, html: "" })) : tabs;
  if (!Array.isArray(given) || given.length === 0) return { error: "a doc needs tabs" };
  if (given.length > MAX_TABS) return { error: `a doc has at most ${MAX_TABS} tabs` };
  const seen = new Set();
  const clean = [];
  for (const tab of given) {
    const key = typeof tab?.key === "string" ? tab.key.trim().toLowerCase() : "";
    if (!TAB_KEY.test(key))
      return { error: `tab key "${tab?.key}" must be a short lowercase word` };
    if (seen.has(key)) return { error: `tab "${key}" appears twice` };
    seen.add(key);
    if (tab.html !== undefined && typeof tab.html !== "string")
      return { error: `tab "${key}" html must be text` };
    clean.push({
      key,
      title: text(tab.title, 60) || key[0].toUpperCase() + key.slice(1),
      html: tab.html ?? "",
      version,
    });
  }
  return { tabs: clean };
}

/**
 * One tab edited in place. `baseVersion` (the doc version the editor read) refuses the edit when
 * someone changed that same tab since, so an agent never writes over an edit it didn't see.
 */
export function editTab(doc, { key, html, title, baseVersion }, version) {
  const index = doc.tabs.findIndex((tab) => tab.key === key);
  if (typeof html !== "string") return { status: 400, error: "expected { html }" };
  if (index === -1 && doc.tabs.length >= MAX_TABS)
    return { status: 400, error: `a doc has at most ${MAX_TABS} tabs` };
  if (index === -1 && !TAB_KEY.test(key))
    return {
      status: 400,
      error: `tab key "${key}" must be a short lowercase word`,
    };
  const current = doc.tabs[index];
  if (Number.isInteger(baseVersion) && current && current.version > baseVersion) {
    return {
      status: 409,
      error: `The ${current.title} tab changed in version ${current.version}, after the version ${baseVersion} you read. Read the doc again and redo your edit on top.`,
      version: doc.version,
    };
  }
  const tab = {
    key,
    title: text(title, 60) || current?.title || key[0].toUpperCase() + key.slice(1),
    html,
    version,
  };
  const tabs = [...doc.tabs];
  if (index === -1) tabs.push(tab);
  else tabs[index] = tab;
  return { tabs };
}

/** A restore: the old version's tabs, each stamped as changed now if it differs from today's. */
export function restoredTabs(doc, snapshot, version) {
  return snapshot.tabs.map((tab) => {
    const now = doc.tabs.find((entry) => entry.key === tab.key);
    const same = now && now.html === tab.html && now.title === tab.title;
    return {
      key: tab.key,
      title: tab.title,
      html: tab.html,
      version: same ? now.version : version,
    };
  });
}

/**
 * The file kept for one version: everything needed to show or import it on its own.
 * `change` is published | updated | tab | restored; `tab` names the one tab a tab edit changed.
 */
export const versionRecord = (
  doc,
  { change, tab = null, restoredFrom = null, by, author, at },
) => ({
  doc: doc.id,
  version: doc.version,
  title: doc.title,
  change,
  tab,
  ...(restoredFrom ? { restoredFrom } : {}),
  by,
  author: author ?? null,
  at,
  tabs: doc.tabs.map(({ key, title, html }) => ({ key, title, html })),
});

/** The version list the doc carries (small: no tab contents). */
export const versionSummary = ({ tabs: _tabs, doc: _doc, title: _title, ...rest }) => rest;

/**
 * Word-level changes from `before` to `after`: `[{ op: "same"|"del"|"ins", text }]`. Plain LCS
 * over words, capped so a huge rewrite reads as one replacement rather than stalling the page.
 * Its source is also sent to the doc page, so it must stay self-contained.
 */
export function wordDiff(before, after) {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 250000)
    return [
      ...(before ? [{ op: "del", text: before }] : []),
      ...(after ? [{ op: "ins", text: after }] : []),
    ];
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * cols + j] =
        a[i] === b[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
  const out = [];
  const push = (op, value) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += value;
    else out.push({ op, text: value });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i]);
      i++;
      j++;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) push("del", a[i++]);
    else push("ins", b[j++]);
  }
  while (i < a.length) push("del", a[i++]);
  while (j < b.length) push("ins", b[j++]);
  // A lone space kept between two changes reads as noise: fold each run of changes into one
  // taken-out and one put-in phrase.
  const folded = [];
  for (let k = 0; k < out.length;) {
    if (out[k].op === "same") {
      folded.push(out[k++]);
      continue;
    }
    let end = k;
    while (
      end + 1 < out.length &&
      (out[end + 1].op !== "same" ||
        (/^\s+$/.test(out[end + 1].text) && end + 2 < out.length && out[end + 2].op !== "same"))
    )
      end++;
    const run = out.slice(k, end + 1);
    const phrase = (op) =>
      run
        .map((part, at) =>
          part.op === op
            ? part.text
            : part.op === "same" &&
                run.slice(0, at).some((p) => p.op === op) &&
                run.slice(at + 1).some((p) => p.op === op)
              ? part.text
              : "",
        )
        .join("");
    if (phrase("del")) folded.push({ op: "del", text: phrase("del") });
    if (phrase("ins")) folded.push({ op: "ins", text: phrase("ins") });
    k = end + 1;
  }
  return folded;
}
