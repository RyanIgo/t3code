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

/** The dev thread's instructions for drafting a charter for one long-term feature. */
export function charterPrompt(feature, { chat } = {}) {
  const at = `--chat ${chat}`;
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
