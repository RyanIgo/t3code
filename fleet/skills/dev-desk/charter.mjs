// Feature charters (pilot, Rigo 21 Dec): a long-term feature as one Work Item in the repo agent's
// chat (its details hold the charter), milestone items that point back to it, a skeptic that
// advises, and the times that show how long agent work and Rigo's review take.

export const CHARTER_MARK = "CHARTER (feature)";
export const DROPPED_MARK = "CHARTER (dropped)";

const DESK = "node ~/.claude/skills/dev-desk/desk.mjs items";

export const isCharter = (item) => String(item.details ?? "").includes(CHARTER_MARK);

/** The milestone items of charter #n: their details carry "Charter: #n". */
export const milestonesOf = (charter, items) =>
  items.filter(
    (item) =>
      item.id !== charter.id &&
      new RegExp(`Charter: #${charter.number}\\b`).test(String(item.details ?? "")),
  );

/** Turn a charter off: the mark changes, so nothing treats it as a charter; every item stays. */
export const dropCharter = (details) => String(details ?? "").replace(CHARTER_MARK, DROPPED_MARK);

/** The charter's ten parts, in order. The outcome is Rigo's to write. */
export const CHARTER_PARTS = [
  "Outcome: (Rigo writes this: what becomes true for the people who use it)",
  "Why now: <what makes this the right time>",
  "Who it's for: <the people who use it>",
  "In scope: <the parts>",
  "Out of scope: <what this does not do, and when it might>",
  "How we'll know it worked: <what Rigo or the users will see>",
  "Limits: <what agents may not touch: systems, data, cost>",
  "Lead agent: <the chat that carries it>",
  "Defaults: check-ins at 9:00 am, 12:30 pm and 4:00 pm | tell Rigo when a milestone lands before its due check-in",
  "Approval: (Rigo, dated) | each change a dated line",
];

/** The plan's shape, kept under the charter on the same item. */
export const PLAN_PARTS = [
  "PLAN",
  "Milestones (in order):",
  "- M1 <name> (~2-3h) · due: <the check-in it should land by, YYYY-MM-DD HH:MM> · done when: <line> | <line> · tests: Contract, Feature or Integration (one work item each) · review: Whole feature, Screens, Contract only or a mix · release: straight away, held or gradual",
  "Assumptions: <a few short lines>",
  "Risks: <a few short lines>",
  "Scope adds: (proposed lines; Rigo accepts, moves or drops each)",
  "Change log: <date> <what changed>",
];

/** The milestone label an item's title starts with ("M3 …" → "M3"), or null. */
export const milestoneLabel = (item) => /^(M\d+)\b/.exec(String(item?.title ?? ""))?.[1] ?? null;

const SHORT_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "America/New_York",
});

/** A scope add as a proposed plan line, with its schedule effect, waiting on Rigo. */
export function scopeAddLine(what, { to, effect, at = new Date() }) {
  return `- ${SHORT_DATE.format(new Date(at))} PROPOSED: add ${what} to ${to} · schedule: ${effect || "no change"} · Rigo: accept, move or drop`;
}

/**
 * Rigo's question on a scope add, with its context lines: what led to it (`background`, else the
 * charter and the milestone it would join) and what each answer starts.
 */
export function scopeAddQuestion(charter, what, { to, effect, rec, background = null }) {
  const led = background?.length
    ? background
    : [
        `Charter #${charter.number} ${charter.title}: a scope add was proposed for ${to}`,
        `Schedule effect: ${effect || "no change"}`,
      ];
  return {
    op: "comment",
    item: `#${charter.number}`,
    kind: "question",
    text: `Add ${what} to ${to}? Schedule: ${effect || "no change"}.`,
    options: [`Accept: it joins ${to}`, "Move: say which milestone", "Drop: leave it out"],
    type: "question",
    rec: rec || "Accept",
    why: "Rigo decides what joins the plan.",
    background: led,
    changes: `Accept puts it in ${to} and moves the schedule as stated.`,
  };
}

/** Puts `line` under the plan's "Scope adds:" heading (added at the end when missing). */
export function withScopeAdd(details, line) {
  const lines = String(details ?? "").split("\n");
  const head = lines.findIndex((l) => /^Scope adds:/.test(l));
  if (head === -1) return [...lines, "Scope adds:", line].join("\n");
  let end = head + 1;
  while (end < lines.length && lines[end].startsWith("- ")) end += 1;
  return [...lines.slice(0, end), line, ...lines.slice(end)].join("\n");
}

/** The dev thread's instructions for drafting a charter for one long-term feature. */
export function charterPrompt(feature, { chat, shape = false } = {}) {
  const at = `--chat ${chat}`;
  if (shape) return shapedCharterPrompt(feature, at);
  return [
    `Charter the feature: ${feature}`,
    "Goal: one page Rigo reads in two minutes, then milestones an agent works through with three check-ins for him a day (9:00, 12:30, 4:00).",
    "",
    "Steps:",
    "1. Read the repo's CLAUDE.md, its page (objectives, backlog) and the code the feature touches.",
    "2. Draft the charter below in plain words a manager reads: no file names, commands or code.",
    "3. Cut the work into milestones of about 2-3 hours of agent work, each ending in something Rigo can check (a test card, or a check for plumbing). Estimate each in hours.",
    `4. Save it: ${DESK} add feature "Charter: ${feature}" --details "<the charter>" --status sorted ${at}`,
    `5. Add each milestone as its own item, its details starting with "Charter: #<charter number>": ${DESK} add feature "M1 <name>" --details "Charter: #<n>\\n<what it delivers>" ${at}. Plan each one with items plan when you start it.`,
    `6. Start the skeptic on the charter as a background child, prompted with exactly: ${DESK} skeptic <charter number> ${at}`,
    `7. Then ask Rigo to approve it, with the skeptic's open points in --background: ${DESK} ask <charter number> "Approve the charter for ${feature}?" "Approve: start M1" "Change it: say what" --rec "Approve" ${at}`,
    "",
    "The charter (its first line exactly as shown):",
    CHARTER_MARK,
    "Outcome: <what becomes true for the people who use it, one or two sentences>",
    "In scope: <the parts>",
    "Out of scope: <what this does not do, and when it might>",
    "Milestones: M1 <name> (~<hours>h) | M2 <name> (~<hours>h) | ...",
    "Assumptions, concerns, clarifications: <a few short lines; this is the risk list>",
    "Definitions: <the terms and rules every agent on this charter works by, as Term: meaning | Rule · <name>: what it says>",
    "",
    `Status at any time: ${DESK} charter <n> status ${at}. Off: ${DESK} charter <n> off ${at} (every item stays a normal Work Item).`,
  ].join("\n");
}

/** The charter in its ten parts with the plan under it, the outcome left for Rigo. */
function shapedCharterPrompt(feature, at) {
  return [
    `Charter the feature: ${feature}`,
    "Goal: a one-page charter Rigo reads in two minutes, then a plan of 2-3 hour milestones an agent works through, with three check-ins for him a day.",
    "",
    "Steps:",
    "1. Read the repo's CLAUDE.md, its page (objectives, backlog) and the code the feature touches.",
    "2. Fill in the charter and plan below in plain words a manager reads: no file names, commands or code. Leave the Outcome line as it is: Rigo writes it. Leave Approval for him too.",
    "3. Cut the work into milestones of about 2-3 hours of agent work, each ending in something Rigo can check.",
    "4. Make one Claude doc for it (Claude Docs connector), the charter and the plan as written below; Rigo reads it there.",
    `5. Save it as one item, linked to the doc: ${DESK} add feature "Charter: ${feature}" --details "<the charter and plan>" --link "<the Claude doc's link>" --status sorted ${at}`,
    `6. Add each milestone as its own item, titled "M<n> <name>", its details starting with "Charter: #<charter number>": ${DESK} add feature "M1 <name>" --details "Charter: #<n>\\nDue: <YYYY-MM-DD HH:MM, the check-in it should land by, 24-hour New York time>\\nDone when: <line> | <line>\\nTests: <types>\\nReview: <shape>\\nRelease: <straight away|held|gradual>" ${at}. Each test type is its own work item. A milestone that merges before its Due check-in tells Rigo at once; without a Due line it never does. Its own check-in times (only for this charter's chat) go on a line like "Check-ins: 9:00, 12:30, 16:00, 19:00". Plan each milestone with items plan when you start it.`,
    `7. Start the skeptic on the charter as a background child, prompted with exactly: ${DESK} skeptic <charter number> ${at}`,
    `8. Then ask Rigo to write the outcome and approve it, with the skeptic's open points in --background: ${DESK} ask <charter number> "Write the outcome and approve the charter for ${feature}?" "Approve: start M1" "Change it: say what" --rec "Approve" ${at}`,
    "",
    "The charter (its first line exactly as shown):",
    CHARTER_MARK,
    ...CHARTER_PARTS,
    "",
    ...PLAN_PARTS,
    "",
    `Scope added later ("add X to M3"): ${DESK} charter <n> add "<X>" --to M3 --effect "<what it does to the schedule>" ${at}. It lands as a proposed line in the plan and asks Rigo to accept, move or drop it; write his answer in the change log, and keep the Claude doc in step.`,
    `Status at any time: ${DESK} charter <n> status ${at}. Off: ${DESK} charter <n> off ${at} (every item stays a normal Work Item).`,
  ].join("\n");
}

/**
 * The skeptic's brief (advises, never blocks): on the charter, before work starts; on a milestone,
 * once its helper merged. Only scope, risk or date changes go to Rigo, as questions on the charter.
 */
export function skepticBrief(item, { chat, charter = null, milestones = [] } = {}) {
  const at = `--chat ${chat}`;
  const onCharter = isCharter(item);
  const target = onCharter ? item : charter;
  const notes = (item.comments ?? [])
    .filter((c) => c.by === "agent" && (c.kind ?? "note") === "note" && c.text)
    .slice(-8);
  return [
    `You are the skeptic for ${onCharter ? `the charter #${item.number}` : `milestone #${item.number}`}: ${item.title}`,
    "Your job is to find what is wrong before it costs anything. You advise; you never block, edit code or post test cards.",
    "",
    target ? `The charter:\n${target.details ?? ""}` : "No charter found for this item.",
    !onCharter ? `This milestone:\n${item.details ?? ""}` : "",
    milestones.length
      ? `Milestones: ${milestones.map((m) => `#${m.number} ${m.title} (${m.status})`).join(" | ")}`
      : "",
    notes.length ? `Latest notes:\n${notes.map((c) => `- ${c.text}`).join("\n")}` : "",
    "",
    onCharter
      ? "Look for: assumptions that are wrong, scope that is missing or too big, a simpler route, milestones that won't end in something Rigo can check, estimates that look off, and risks nobody named. Read the code where it settles a point."
      : "Look for: is it really done against its plan and charter? What did this milestone show that changes the next ones, their estimates or the risks? Read the merged code where it settles a point.",
    `Record your findings as one note on ${onCharter ? "the charter" : "this milestone"}: ${DESK} note ${item.number} "Skeptic: <finding> | <finding> | ... (or: no findings)" ${at}`,
    target
      ? `Only a change to scope, risk or dates goes to Rigo, one question each on the charter: ${DESK} ask ${target.number} "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" ${at}`
      : "",
    "End with your findings, one line each.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

const hours = (from, to) => (new Date(to) - new Date(from)) / 36e5;
const fmt = (h) => (h == null ? "-" : h < 1 ? `${Math.round(h * 60)}m` : `${h.toFixed(1)}h`);

/**
 * How long a milestone took: agent time from its first "building" check-in to its merge note, and
 * review time from each test card to Rigo's result.
 */
export function milestoneTimes(item) {
  const comments = item.comments ?? [];
  const start = comments.find((c) => c.by === "agent" && /^building:/.test(c.text ?? ""));
  const merged = comments.find((c) => /^Merged into the dev branch at /.test(c.text ?? ""));
  const reviews = comments
    .filter((c) => c.kind === "test" && !c.withdrawnAt)
    .map((card) => {
      const result = comments.find((c) => c.kind === "result" && c.testId === card.id);
      return result ? hours(card.at, result.at) : null;
    })
    .filter((h) => h != null);
  return {
    agent: start && merged ? hours(start.at, merged.at) : null,
    review: reviews.length ? reviews.reduce((a, b) => a + b, 0) / reviews.length : null,
  };
}

/**
 * The charter's status in two layers: plain words for a manager, then the technical detail.
 * `agentMs`: each milestone's run time from the hub's history, by number; it replaces the
 * time between check-ins, which counts nights and waits. `runTimeError`: why the hub had none.
 */
export function charterStatus(charter, milestones, { agentMs = null, runTimeError = null } = {}) {
  const done = milestones.filter((m) => m.status === "done").length;
  const fromRuns = agentMs !== null || runTimeError !== null;
  const rows = milestones.map((m) => {
    const t = milestoneTimes(m);
    if (!fromRuns) return { m, t };
    const run = agentMs?.[m.number];
    return { m, t: { ...t, agent: typeof run === "number" ? run / 36e5 : null } };
  });
  const sum = (key) => rows.reduce((a, r) => a + (r.t[key] ?? 0), 0);
  const asks = (charter.comments ?? []).filter(
    (c) => c.kind === "question" && !c.answer && !c.withdrawnAt,
  ).length;
  return [
    `${charter.title}`,
    "",
    "Manager view",
    `Milestones: ${done} of ${milestones.length} done.`,
    ...rows.map(({ m }) => `- ${m.title}: ${m.status}`),
    `Agent time so far${fromRuns ? " (time agents actually ran)" : ""}: ${runTimeError ? `unknown (${runTimeError})` : fmt(sum("agent"))}. Average wait for review: ${fmt(rows.some((r) => r.t.review != null) ? sum("review") / rows.filter((r) => r.t.review != null).length : null)}.`,
    asks
      ? `Waiting on Rigo: ${asks} question(s) on the charter.`
      : "Nothing on the charter waits on Rigo.",
    "",
    "Technical view",
    ...rows.map(
      ({ m, t }) =>
        `- #${m.number} ${m.title} · ${m.status} · agent ${fmt(t.agent)} · review ${fmt(t.review)}${String(m.details ?? "").includes("PLAN (deliverables)") ? " · planned" : ""}`,
    ),
  ].join("\n");
}
