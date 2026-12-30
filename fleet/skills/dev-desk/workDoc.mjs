// The one working doc a Front-end or Maintenance agent keeps, rendered from hub data so
// the agent never hand-writes it. `desk workdoc --publish` puts it on the hub as a living doc of
// the agent's chat (its doc button) and updates its one tab in place after. Pure.

/** The doc's one tab. */
export const WORK_TAB = { key: "work", title: "Working doc" };

/** Older than this, a line falls off the doc (it stays on Work Items). */
export const WEEK_MS = 7 * 86_400_000;
/** At most this many lines per section; the rest are counted. */
export const MAX_ROWS = 12;
/** Shipped lines are a reminder, not the record: fewer of them. */
export const MAX_SHIPPED = 8;
/** At most this many runs in the history. */
export const MAX_RUNS = 10;

const STYLE = `<style>
.wd{max-width:640px;font-size:14px;line-height:1.45}
.wd .sub{color:var(--muted-foreground,#57606a);font-size:12.5px;margin:0 0 12px}
.wd h2{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted-foreground,#57606a);margin:16px 0 6px;font-weight:600}
.wd ul.rows{list-style:none;margin:0;padding:0}
.wd ul.rows li{display:flex;gap:8px;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--border,#eef0f2)}
.wd ul.rows li:last-child{border-bottom:0}
.wd .num{color:var(--muted-foreground,#57606a);font-variant-numeric:tabular-nums;min-width:38px}
.wd .what{flex:1;min-width:0}
.wd .when{color:var(--muted-foreground,#8c959f);font-size:12px;white-space:nowrap}
.wd .chip{display:inline-block;font-size:11.5px;padding:1px 8px;border-radius:999px;white-space:nowrap}
.wd .done{background:color-mix(in srgb,#16a34a 18%,transparent)}
.wd .now{background:color-mix(in srgb,#2563eb 16%,transparent)}
.wd .wait{background:color-mix(in srgb,#d97706 20%,transparent)}
.wd .later{background:color-mix(in srgb,#6b7280 15%,transparent)}
.wd .bad{background:color-mix(in srgb,#dc2626 18%,transparent)}
.wd .lead{border-radius:8px;padding:10px 12px;margin:0 0 4px}
.wd .lead b{font-size:15px}
.wd .lead .line{margin-top:4px;font-size:13px}
.wd .strip{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}
.wd .strip .chip{min-width:72px;text-align:center;color:inherit;text-decoration:none}
.wd .muted{color:var(--muted-foreground,#57606a);font-size:12.5px}
.wd a{color:var(--primary,#0969da);text-decoration:none}
.wd .seen{font-size:11.5px;color:#9a3412;background:color-mix(in srgb,#f97316 18%,transparent);border-radius:999px;padding:1px 7px;white-space:nowrap}
.wd .note{font-size:12px;color:var(--muted-foreground,#57606a);margin:8px 0 0;font-style:italic}
.wd details{padding:3px 0;font-size:13px}
.wd details summary{cursor:pointer}
.wd details p{margin:4px 0 4px 16px;color:var(--muted-foreground,#57606a)}
</style>`;

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const ms = (iso) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? t : 0;
};

const short = (text, max = 110) => {
  const line = String(text ?? "")
    .split("\n")[0]
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** "8:18 am" today, "29 Dec 5:24 pm" otherwise, in `timeZone`. */
export function whenText(iso, { now, timeZone }) {
  const at = ms(iso);
  if (!at) return "";
  const day = (t) => new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "short" }).format(t);
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" })
    .format(at)
    .replace(/\s?AM$/, " am")
    .replace(/\s?PM$/, " pm");
  if (day(at) === day(now)) return `today ${time}`;
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
  }).format(at);
  return `${date} ${time}`;
}

function rows(list, render, { empty, more, max = MAX_ROWS }) {
  if (list.length === 0)
    return `<ul class="rows"><li><span class="what muted">${esc(empty)}</span></li></ul>`;
  const shown = list.slice(0, max).map(render).join("");
  const rest = list.length - max;
  const tail =
    rest > 0 ? `<li><span class="what muted">+ ${rest} more ${esc(more)}</span></li>` : "";
  return `<ul class="rows">${shown}${tail}</ul>`;
}

const chip = (cls, text) => `<span class="chip ${cls}">${esc(text)}</span>`;
const num = (n) => `<span class="num">#${esc(n)}</span>`;
const what = (text) => `<span class="what">${esc(short(text))}</span>`;
const when = (text) => (text ? `<span class="when">${esc(text)}</span>` : "");

// ── Front-end ──────────────────────────────────────────────────────────────────────────────

/** Why an item waits on Rigo, from the hub's own summary of it; null: it doesn't. */
export function waitReason(item) {
  const s = item.summary ?? {};
  if (!s.needsYou && s.move !== "you") return null;
  if (s.blocked) return "blocked on you";
  if (s.questions > 0) return s.questions > 1 ? `${s.questions} questions` : "question";
  if (s.toTest > 0) return s.toTest > 1 ? `${s.toTest} test cards` : "test card";
  if (s.reviews > 0) return "mark up";
  return "your move";
}

/** When Rigo last gave feedback on an item (made it, a note, a picture, a failed card); 0: never. */
export function feedbackAt(item) {
  let at = item.createdBy === "Rigo" ? ms(item.createdAt) : 0;
  for (const c of item.comments ?? []) {
    if (c.by !== "Rigo") continue;
    if (c.kind === "note" || c.kind === "shot" || (c.kind === "result" && c.outcome === "fail"))
      at = Math.max(at, ms(c.at));
  }
  return at;
}

/** Where an item Rigo gave feedback on stands, as a chip. */
export function flightState(item) {
  if (item.status === "done")
    return item.passed ? ["done", "passed, waits for a release"] : ["later", "closed"];
  if (item.status === "test") return ["now", "on preview"];
  if (item.status === "agent") return ["now", "building"];
  if (item.status === "waiting") return ["wait", "waiting"];
  if (item.status === "parked") return ["later", "parked"];
  return ["later", "not started"];
}

/** Each released item by number: its release number and when it went out. */
export function shippedItems(batches) {
  const out = new Map();
  for (const batch of batches ?? []) {
    if (batch.status !== "used") continue;
    const at = batch.usedAt ?? batch.log?.at(-1)?.at ?? null;
    for (const n of batch.items ?? []) {
      const known = out.get(n);
      if (!known || ms(at) > ms(known.at)) out.set(n, { release: batch.number, at });
    }
  }
  return out;
}

/** The Front-end agent's working doc: `{ title, html }`. */
export function frontEndDoc({ app, items, batches, now, timeZone }) {
  const live = (items ?? []).filter((item) => !item.stashed);
  const since = now - WEEK_MS;
  const opts = { now, timeZone };
  const shipped = shippedItems(batches);

  const waits = live
    .map((item) => ({ item, why: waitReason(item) }))
    .filter((row) => row.why)
    .toSorted((a, b) => b.item.number - a.item.number);
  const waiting = new Set(waits.map((row) => row.item.number));

  const flight = live
    .filter((item) => !waiting.has(item.number) && !shipped.has(item.number))
    .map((item) => ({ item, at: feedbackAt(item) }))
    .filter((row) => row.at >= since)
    .toSorted((a, b) => b.at - a.at);

  const byNumber = new Map(live.map((item) => [item.number, item]));
  const released = [...shipped]
    .filter(([, s]) => ms(s.at) >= since)
    .map(([n, s]) => ({ n, ...s, title: byNumber.get(n)?.title ?? "(item removed)" }))
    .toSorted((a, b) => ms(b.at) - ms(a.at) || b.n - a.n);

  const next = live
    .filter(
      (item) =>
        (item.status === "added" || item.status === "sorted") && ms(item.updatedAt) >= since,
    )
    .toSorted((a, b) => ms(b.updatedAt) - ms(a.updatedAt));

  const html = [
    STYLE,
    `<div class="wd">`,
    `<p class="sub">Kept by the Front-end agent: it refreshes this after each merge or test card · last refreshed ${esc(whenText(new Date(now).toISOString(), opts))}</p>`,
    `<h2>Waiting on you (${waits.length})</h2>`,
    rows(
      waits,
      ({ item, why }) => `<li>${num(item.number)}${what(item.title)}${chip("wait", why)}</li>`,
      {
        empty: "Nothing is waiting on you.",
        more: "on Work Items",
      },
    ),
    `<h2>Your feedback in flight (${flight.length})</h2>`,
    rows(
      flight,
      ({ item, at }) => {
        const [cls, label] = flightState(item);
        return `<li>${num(item.number)}${what(item.title)}${chip(cls, label)}${when(`you said ${whenText(new Date(at).toISOString(), opts)}`)}</li>`;
      },
      { empty: "Nothing from you this week that hasn't shipped.", more: "on Work Items" },
    ),
    `<h2>Shipped recently</h2>`,
    rows(
      released,
      (row) =>
        `<li>${num(row.n)}${what(row.title)}${chip("done", `Release ${row.release}`)}${when(whenText(row.at, opts))}</li>`,
      { empty: "No release this week.", more: "in earlier releases", max: MAX_SHIPPED },
    ),
    `<h2>Up next (not started)</h2>`,
    rows(
      next,
      (item) =>
        `<li>${num(item.number)}${what(item.title)}${chip("later", item.status === "sorted" ? "sorted" : "added")}</li>`,
      {
        empty: "Nothing new lined up this week.",
        more: "on Work Items",
      },
    ),
    `<p class="note">One line per thing. Items leave "in flight" once a release carries them; anything older than a week falls off this doc (it stays on Work Items).</p>`,
    `</div>`,
  ].join("\n");
  return { title: `${app}: Front-end working doc`, html };
}

// ── Maintenance ────────────────────────────────────────────────────────────────────────────

/** Splits on ", " outside parentheses. */
function splitList(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(", ", at)) {
      out.push(text.slice(start, at));
      start = at + 2;
    }
  }
  out.push(text.slice(start));
  return out.map((part) => part.trim()).filter(Boolean);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const hourLabel = (hour, minute) => {
  const h = hour % 12 || 12;
  return `${h}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
};

/**
 * One run's note as MAINTENANCE.md step 4 writes it ("Maintenance <YYYY-MM-DD HH:MM> · <ok | n
 * findings>: fixed … · proposed … · not checked: …"); null: not a run note.
 */
export function parseRunNote(comment) {
  const text = String(comment?.text ?? "");
  const head = text.match(
    /^Maintenance (\d{4})-(\d{2})-(\d{2}) (\d{1,2}):(\d{2})\s*·\s*(ok|(\d+) findings?)/i,
  );
  if (!head) return null;
  const [, y, mo, d, hh, mm, status, count] = head;
  const findings = /^ok$/i.test(status) ? 0 : Number(count);
  const fixed = Number(text.match(/\bfixed (\d+)/i)?.[1] ?? 0);
  const proposed = Number(text.match(/\bproposed (\d+)/i)?.[1] ?? 0);
  const rawNot = text.match(/·\s*not checked:\s*(.*)$/i)?.[1]?.trim() ?? "";
  const notChecked =
    /^none\.?$/i.test(rawNot) || !rawNot
      ? []
      : splitList(rawNot).map((entry) => {
          const m = entry.match(/^(.*?)\s*\((.*)\)\s*$/);
          return m ? { what: m[1], why: m[2] } : { what: entry, why: "" };
        });
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))).getUTCDay()];
  const hour = Number(hh);
  const minute = Number(mm);
  const critical = /\bcritical\b/i.test(text) && !/\b0 critical\b/i.test(text);
  const failed = /\b(run failed|failed to run)\b/i.test(text);
  return {
    at: comment.at ?? null,
    key: `${y}-${mo}-${d} ${hh.padStart(2, "0")}:${mm}`,
    label: `${weekday} ${hourLabel(hour, minute)}`,
    date: `${Number(d)} ${new Date(Date.UTC(2000, Number(mo) - 1, 1)).toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`,
    findings,
    fixed,
    proposed,
    notChecked,
    tone: failed || critical ? "bad" : findings > 0 ? "wait" : "done",
    text,
  };
}

/** The next 5:00 or 17:00 run after `now` in `timeZone`, as "Wed 5 pm". */
export function nextRunLabel(now, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour);
  if (hour < 5) return `${parts.weekday} 5 am`;
  if (hour < 17) return `${parts.weekday} 5 pm`;
  const tomorrow = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(
    now + 86_400_000,
  );
  return `${tomorrow} 5 am`;
}

const LANE_CHIP = {
  now: ["now", "now"],
  next: ["wait", "on the backlog"],
  later: ["later", "later"],
  parked: ["later", "parked"],
};

/** The Maintenance review item of a chat: the one its runs note on. */
export const reviewItemOf = (items) =>
  (items ?? []).find(
    (item) => !item.stashed && /^maintenance review$/i.test(String(item.title ?? "").trim()),
  ) ?? null;

/** The Maintenance agent's working doc: `{ title, html }`. */
export function maintenanceDoc({ app, items, backlog, batches, now, timeZone, repoPage }) {
  const opts = { now, timeZone };
  const review = reviewItemOf(items);
  const runs = (review?.comments ?? [])
    .map(parseRunNote)
    .filter(Boolean)
    .toSorted((a, b) => a.key.localeCompare(b.key));
  // A run noted twice (a retry) shows once: the later note wins.
  const byKey = new Map(runs.map((run) => [run.key, run]));
  const history = [...byKey.values()].slice(-MAX_RUNS);
  const latest = history.at(-1) ?? null;

  const lanes = backlog ?? {};
  const findings = ["now", "next", "later", "parked"]
    .flatMap((lane) => (lanes[lane] ?? []).map((entry) => ({ ...entry, lane })))
    .filter((entry) => /^maintenance review$/i.test(String(entry.source ?? "").trim()))
    .toSorted((a, b) => (b.count ?? 1) - (a.count ?? 1) || ms(b.lastSeenAt) - ms(a.lastSeenAt));

  const shipped = shippedItems(batches);
  const fixes = (items ?? [])
    .filter((item) => !item.stashed && item.type === "fix")
    .toSorted((a, b) => b.number - a.number);

  const banner = latest
    ? `<div class="lead ${latest.tone}"><b>Latest run · ${esc(latest.label)}, ${esc(latest.date)} · ${latest.findings === 0 ? "all clear" : `${latest.findings} finding${latest.findings === 1 ? "" : "s"}`}</b><div class="line">Fixed ${latest.fixed} · Raised ${latest.proposed} for you or the backlog · ${latest.notChecked.length === 0 ? "everything was checked" : `${latest.notChecked.length} thing${latest.notChecked.length === 1 ? "" : "s"} couldn't be checked`}</div></div>`
    : `<div class="lead later"><b>No run noted yet</b><div class="line">The first review notes its results here.</div></div>`;

  const chips = history
    .map(
      (run, at) =>
        `<a class="chip ${run.tone}" href="#run-${at}" title="${esc(run.findings === 0 ? "all clear" : `${run.findings} findings`)}">${esc(run.label)}</a>`,
    )
    .concat(
      `<span class="chip later" title="not run yet">${esc(nextRunLabel(now, timeZone))}</span>`,
    )
    .join("");

  const notes = history
    .map(
      (run, at) =>
        `<details id="run-${at}"><summary>${esc(run.label)}, ${esc(run.date)} · ${run.findings === 0 ? "all clear" : `${run.findings} findings`}</summary><p>${esc(run.text)}</p></details>`,
    )
    .toReversed()
    .join("");

  const findingLink = (entry) =>
    entry.link
      ? `<a href="${esc(entry.link)}">details</a>`
      : repoPage
        ? `<a href="${esc(repoPage)}">backlog</a>`
        : "";

  const html = [
    STYLE,
    `<div class="wd">`,
    `<p class="sub">Security and health review, 5:00 am and 5:00 pm · it never releases anything · last refreshed ${esc(whenText(new Date(now).toISOString(), opts))}</p>`,
    banner,
    `<h2>Run history</h2>`,
    `<div class="strip">${chips}</div>`,
    `<p class="muted">Green: all clear · Amber: findings raised · Red: something critical or the run failed · Grey: not run yet. Tap a run for its full note.</p>`,
    `<h2>Open findings (${findings.length})</h2>`,
    rows(
      findings,
      (entry) => {
        const [cls, label] = entry.agent
          ? ["now", "fixing"]
          : (LANE_CHIP[entry.lane] ?? ["later", entry.lane]);
        const seen = entry.count ?? 1;
        return `<li>${what(entry.title)}<span class="seen">${seen} run${seen === 1 ? "" : "s"}</span>${findingLink(entry)}${chip(cls, label)}</li>`;
      },
      { empty: "No open findings.", more: "on the backlog" },
    ),
    `<h2>Fixed by this agent</h2>`,
    rows(
      fixes,
      (item) => {
        const out = shipped.get(item.number);
        const [cls, label] = out
          ? ["done", `Release ${out.release}`]
          : item.status === "done"
            ? ["done", "merged, waits for a release"]
            : ["now", "fixing"];
        return `<li>${num(item.number)}${what(item.title)}${chip(cls, label)}</li>`;
      },
      {
        empty: "None yet. Fixes land on the dev branch and ship in a release you approve.",
        more: "on Work Items",
      },
    ),
    `<h2>Couldn't check, and why</h2>`,
    rows(
      latest?.notChecked ?? [],
      (entry) =>
        `<li><span class="what">${esc(short(entry.what))}</span><span class="muted">${esc(short(entry.why, 90))}</span></li>`,
      { empty: latest ? "Everything was checked on the latest run." : "No run yet.", more: "" },
    ),
    history.length ? `<h2>Run notes</h2>${notes}` : "",
    `<p class="note">A finding stays open until it leaves the backlog. "N runs" counts the reviews that raised it.</p>`,
    `</div>`,
  ]
    .filter(Boolean)
    .join("\n");
  return { title: `${app}: Maintenance working doc`, html };
}

/** Which doc a chat keeps, by its agent role; null: none (a Developer agent keeps a charter). */
export const docKindFor = (role) =>
  role === "frontend" ? "frontend" : role === "maintenance" ? "maintenance" : null;

/** The chat's working doc among the hub's artifact summaries (newest first); null: none yet. */
export function existingWorkDoc(summaries, thread) {
  return (
    (summaries ?? [])
      .filter(
        (a) =>
          a.kind === "doc" &&
          a.thread?.threadId === thread &&
          (a.tabs ?? []).some((tab) => tab.key === WORK_TAB.key) &&
          /working doc$/i.test(String(a.title ?? "")),
      )
      .toSorted((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))[0] ??
    null
  );
}
