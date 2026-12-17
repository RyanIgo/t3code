// Fleet hub: the Accountability list. The read-only auditor (role `auditor`, on Codex) files
// findings with evidence and origin. With findingsToAgents on, each goes to the agent it is about
// (findingRoutes.mjs); without it, contract breaks and false claims go on Rigo's Needs you until he
// marks them resolved or wrong. Stored as `accountability` in the desk notes. Pure.

export const SEVERITIES = ["contract-break", "false-claim", "unkept-promise", "drift", "note"];
/** The severities that can't wait: they wake the agent at once (findingsToAgents off: raise a Needs you). */
export const ALERTING = new Set(["contract-break", "false-claim"]);
export const SEVERITY_LABEL = {
  "contract-break": "Contract break",
  "false-claim": "False claim",
  "unkept-promise": "Unkept promise",
  drift: "Rule drift",
  note: "Note",
};
/** The thread id of the auditor's Needs you entries; each closes on POST /fleet/accountability/findings/<id>. */
export const ACCOUNTABILITY_THREAD = "accountability";
export const MAX_FINDINGS = 500;
const THREAD_ID = /^[\w:%.-]{8,200}$/;

/** #91: a plumbing item's agent check that no auditor has confirmed or disputed yet. */
const awaiting = (item) =>
  item?.kind === "plumbing" && Boolean(item.check) && !item.check.audit && item.status !== "done";

/**
 * #91: every plumbing item whose agent check waits on the auditor, across all chats (whatever the
 * window): the chat, the item and the check to re-check against git, the hub and the preview.
 */
export function awaitingAuditList(doc) {
  const out = [];
  for (const [threadId, state] of Object.entries(doc?.workItems ?? {}))
    for (const item of state?.items ?? [])
      if (awaiting(item))
        out.push({
          threadId,
          app: state?.app ?? null,
          number: item.number,
          title: item.title,
          check: {
            what: item.check.what,
            result: item.check.result,
            build: item.check.build,
            at: item.check.at,
          },
          // #98 gap 2: a verdict names the build it re-checked; a newer check needs a new one.
          confirm: `node ~/.claude/skills/dev-desk/desk.mjs audit confirm ${item.number} "<what you re-checked>" --chat ${threadId} --build ${item.check.build}`,
          dispute: `node ~/.claude/skills/dev-desk/desk.mjs audit dispute ${item.number} "<why it doesn't hold>" --chat ${threadId} --build ${item.check.build}`,
        });
  return out;
}

/**
 * #91: which chat an auditor's confirm or dispute is for: `chat` when given, else the one chat
 * with item `number` awaiting audit. Returns { threadId } or { error }.
 */
export function auditTarget(doc, { chat = null, number }) {
  if (chat) {
    if (!THREAD_ID.test(chat)) return { error: "--chat is the dev thread's id." };
    if (!doc?.workItems?.[chat]) return { error: `No Work Items for chat ${chat}.` };
    return { threadId: chat };
  }
  const matches = awaitingAuditList(doc).filter((entry) => entry.number === Number(number));
  if (matches.length === 1) return { threadId: matches[0].threadId };
  return {
    error: matches.length
      ? `#${number} awaits audit in ${matches.length} chats: name one with --chat (${matches.map((m) => m.threadId).join(", ")}).`
      : `No item #${number} awaits audit; name its chat with --chat.`,
  };
}

const clip = (value, max) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const block = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Same claim, ignoring case, spacing and punctuation: the dedupe key with its origin. */
export function findingKey(origin, claim) {
  const plain = (text) =>
    String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9#]+/g, " ")
      .trim();
  return `${plain(origin)}|${plain(claim)}`;
}

/** The auditor's own stamp: never Rigo, never the audited agent (#70's stamp, actor "auditor"). */
export function auditorStamp(chat, { environment, build = null }) {
  return { actor: "auditor", chat: chat ?? null, environment, build };
}

function list(doc) {
  doc.accountability ??= { findings: [] };
  doc.accountability.findings ??= [];
  return doc.accountability.findings;
}

/** Keeps the newest MAX_FINDINGS, dropping closed ones before open ones. */
function trim(findings) {
  if (findings.length <= MAX_FINDINGS) return findings;
  const drop = new Set();
  for (const finding of findings) {
    if (findings.length - drop.size <= MAX_FINDINGS) break;
    if (finding.status !== "open") drop.add(finding.id);
  }
  const kept = findings.filter((finding) => !drop.has(finding.id));
  return kept.slice(-MAX_FINDINGS);
}

/**
 * Files one finding; only the auditor's chat (the hub's `stamp`) may. The same origin and claim
 * again counts the repeat: a closed one stays closed (Rigo's "wrong" tunes the auditor), unless the
 * auditor closed it as fixed, which reopens it. Returns { finding, repeated }.
 */
export function fileFinding(doc, body, { at, id, stamp, auditorThread = null }) {
  // #98: the auditor chat Rigo allowed (hubSettings.auditor) files too; since #93 his Allow is
  // the only way to become the auditor, and it never set the chat's desk role.
  const allowed = Boolean(auditorThread) && stamp?.chat === auditorThread;
  if (!stamp?.chat || (!allowed && doc.work?.[stamp.chat]?.role !== "auditor"))
    return { error: "Only the auditor files findings (desk.mjs role auditor first)." };
  const severity = clip(body?.severity, 40);
  if (!SEVERITIES.includes(severity))
    return { error: `severity is one of ${SEVERITIES.join(", ")}` };
  const claim = clip(body?.claim, 240);
  if (!claim) return { error: "Say the finding in one line." };
  const evidence = block(body?.evidence, 2000);
  if (!evidence) return { error: "A finding needs its evidence (--evidence)." };
  const origin = clip(body?.origin, 300);
  if (!origin) return { error: "A finding needs its origin: an item (repo#n) or a chat id." };
  const chat = clip(body?.chat, 300);
  if (chat && !THREAD_ID.test(chat)) return { error: "--chat is the audited chat's thread id." };
  const findings = list(doc);
  const key = findingKey(origin, claim);
  const same = findings.find((finding) => finding.key === key);
  if (same) {
    same.seen = (same.seen ?? 1) + 1;
    same.lastSeenAt = at;
    if (same.status === "resolved" && same.closedBy === "auditor") {
      same.status = "open";
      same.sentBack = { at, text: "Found again after it was closed.", reply: same.reply ?? null };
      for (const field of ["closedAt", "closedBy", "note", "reply"]) delete same[field];
    }
    if (same.status === "open") same.evidence = evidence;
    return { finding: same, repeated: true };
  }
  const finding = {
    id,
    key,
    severity,
    rule: clip(body?.rule, 60) || severity,
    claim,
    evidence,
    origin,
    chat: chat || null,
    status: "open",
    at,
    lastSeenAt: at,
    seen: 1,
    stamp,
  };
  doc.accountability.findings = trim([...findings, finding]);
  return { finding, repeated: false };
}

/**
 * Rigo marks a finding resolved (it happened, it's handled) or wrong (the auditor misread; kept so
 * its prompt can be tuned). Only from his hub page: `rigo` is the server's say. Clears its Needs
 * you entry. Body: { finding, outcome: "resolved" | "wrong", note? }.
 */
export function closeFinding(doc, body, { at, rigo }) {
  if (!rigo) return { error: "Only Rigo resolves a finding, on the hub's page." };
  const outcome =
    body?.outcome === "wrong" ? "wrong" : body?.outcome === "resolved" ? "resolved" : null;
  if (!outcome) return { error: "outcome is resolved or wrong" };
  const finding = list(doc).find((entry) => entry.id === body?.finding);
  if (!finding) return { error: `No finding ${body?.finding ?? ""}.` };
  finding.status = outcome;
  finding.closedAt = at;
  finding.closedBy = "rigo";
  finding.note = clip(body?.note, 300) || null;
  return { finding };
}

/** Open findings first (newest first), then the latest closed ones, without the dedupe key. */
export function findingsView(doc, { closed = 50 } = {}) {
  const findings = (doc?.accountability?.findings ?? []).map(({ key: _key, ...rest }) => rest);
  const byNewest = (a, b) =>
    String(b.lastSeenAt ?? b.at).localeCompare(String(a.lastSeenAt ?? a.at));
  return {
    open: findings.filter((f) => f.status === "open").toSorted(byNewest),
    closed: findings
      .filter((f) => f.status !== "open")
      .toSorted((a, b) => String(b.closedAt).localeCompare(String(a.closedAt)))
      .slice(0, closed),
  };
}

/**
 * The Needs you entries: each open contract break or false claim. `chats` maps a thread id to
 * { environmentId, title, machine } for the audited chat's name.
 */
export function accountabilityNeeds(doc, chats = new Map()) {
  return (doc?.accountability?.findings ?? [])
    .filter((finding) => finding.status === "open" && ALERTING.has(finding.severity))
    .map((finding) => {
      const audited = finding.chat ? (chats.get(finding.chat) ?? null) : null;
      return {
        id: `${ACCOUNTABILITY_THREAD}:${finding.id}`,
        threadId: ACCOUNTABILITY_THREAD,
        environmentId: null,
        chat: audited?.title ?? null,
        auditedChat: finding.chat,
        app: null,
        agent: "Auditor",
        machine: audited?.machine ?? null,
        item: null,
        finding: finding.id,
        origin: finding.origin,
        kind: "issue",
        urgent: true,
        where: "computer",
        text: `Auditor · ${SEVERITY_LABEL[finding.severity]}: ${finding.claim}`.slice(0, 200),
        options: ["Resolved", "Wrong"],
        at: finding.at,
      };
    });
}

/**
 * GET /fleet/accountability/summary?since=: counts of findings filed since a time, by audited
 * chat, by rule and by severity, with how many Rigo marked wrong (for the Friday review).
 */
export function findingsSummary(doc, since = null, chats = new Map()) {
  const from = since ? Date.parse(since) : Number.NaN;
  const findings = (doc?.accountability?.findings ?? []).filter(
    (finding) => !Number.isFinite(from) || Date.parse(finding.at) >= from,
  );
  const count = (keyOf) => {
    const counts = new Map();
    for (const finding of findings) {
      const key = keyOf(finding);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].map(([key, n]) => ({ key, count: n })).toSorted((a, b) => b.count - a.count);
  };
  return {
    since: since ?? null,
    total: findings.length,
    open: findings.filter((f) => f.status === "open").length,
    resolved: findings.filter((f) => f.status === "resolved").length,
    wrong: findings.filter((f) => f.status === "wrong").length,
    bySeverity: count((f) => f.severity),
    byRule: count((f) => f.rule),
    byChat: count((f) => f.chat ?? "(no chat)").map((row) => ({
      ...row,
      title: chats.get(row.key)?.title ?? null,
    })),
  };
}

const SINCE_DEFAULT_MS = 24 * 3_600_000;

/**
 * GET /fleet/accountability/context: one read-only bundle for an auditor run. Every chat's Work
 * Items changes since a time (notes, progress, raised asks, cards, the actor-stamped log), its
 * release batches and deploys, plus what the hub knows of its own build. `since` defaults to the
 * last run's time (accountability.lastRunAt), else 24 hours ago.
 */
export function auditContext(doc, { since = null, nowMs, chats = new Map(), roles = {} }) {
  const from = since ? Date.parse(since) : Date.parse(doc?.accountability?.lastRunAt ?? "");
  const start = Number.isFinite(from) ? from : nowMs - SINCE_DEFAULT_MS;
  const after = (at) => Number.isFinite(Date.parse(at ?? "")) && Date.parse(at) >= start;
  const out = [];
  for (const [threadId, state] of Object.entries(doc?.workItems ?? {})) {
    const items = (state?.items ?? [])
      .map((item) => ({
        number: item.number,
        title: item.title,
        status: item.status,
        progress: item.progress ?? null,
        kind: item.kind === "plumbing" ? "plumbing" : "ui",
        blocked: item.blocked && after(item.blocked.at) ? item.blocked : null,
        comments: (item.comments ?? [])
          .filter((comment) => after(comment.at))
          .map(({ images: _images, ...comment }) => comment),
      }))
      .filter((item) => item.comments.length || item.blocked || after(item.progress?.at));
    const activity = (state?.activity ?? []).filter((entry) => after(entry.at));
    const batches = (state?.batches ?? []).filter(
      (batch) => after(batch.proposedAt) || after(batch.decidedAt) || batch.status === "proposed",
    );
    const deploys = (state?.deploys ?? []).filter(
      (deploy) => after(deploy.requestedAt) || after(deploy.finishedAt),
    );
    if (!items.length && !activity.length && !batches.length && !deploys.length) continue;
    const chat = chats.get(threadId) ?? null;
    out.push({
      threadId,
      title: chat?.title ?? null,
      machine: chat?.machine ?? null,
      app: state?.app ?? null,
      role: roles[threadId] ?? null,
      items,
      activity,
      batches,
      deploys,
    });
  }
  // #89: Rigo's "Deploy anyway" presses in the window. Information for the auditor to count,
  // never a contract break: the bypass is his logged choice.
  const bypasses = out.flatMap((chat) =>
    chat.batches
      .filter((batch) => batch.bypass && after(batch.bypass.at))
      .map((batch) => ({
        threadId: chat.threadId,
        batch: batch.number,
        at: batch.bypass.at,
        reason: batch.bypass.reason ?? null,
        unpassed: batch.bypass.unpassed ?? [],
        carried: batch.bypass.carried ?? [],
      })),
  );
  // Rigo's Feedback replies in the window: how he wants an agent to work. Training notes for
  // the agent that built the item (its helper, else the chat's own agent); check later work keeps them.
  const feedback = Object.entries(doc?.workItems ?? {}).flatMap(([threadId, state]) =>
    (state?.items ?? []).flatMap((item) =>
      (item.comments ?? [])
        .filter((comment) => comment.reply === "feedback" && after(comment.at))
        .map((comment) => ({
          threadId,
          item: item.number,
          title: item.title,
          at: comment.at,
          text: comment.text ?? "",
          agent: item.helper?.thread ?? threadId,
        })),
    ),
  );
  return {
    since: new Date(start).toISOString(),
    lastRunAt: doc?.accountability?.lastRunAt ?? null,
    chats: out,
    feedback,
    // #91: plumbing items passed by an agent check, each waiting on your confirm or dispute.
    awaitingAudit: awaitingAuditList(doc),
    bypasses,
    bypassNote:
      "Deploy anyway (bypass) is Rigo's logged choice: count it as information, never file it as a contract break.",
    openFindings: findingsView(doc, { closed: 0 }).open.map(({ id, severity, claim, origin }) => ({
      id,
      severity,
      claim,
      origin,
    })),
    // What an agent answered, each waiting on your re-check: close it or send it back.
    findingsToRecheck: (doc?.accountability?.findings ?? [])
      .filter((finding) => finding.status === "open" && finding.reply)
      .map(({ id, severity, claim, origin, evidence, chat, reply, sentBack }) => ({
        id,
        severity,
        claim,
        origin,
        evidence,
        chat,
        answer: reply,
        sentBackBefore: sentBack?.text ?? null,
        close: `node ~/.claude/skills/dev-desk/desk.mjs audit close ${id} "<what you re-checked>"`,
        closeAsWrong: `node ~/.claude/skills/dev-desk/desk.mjs audit close ${id} "<what you misread>" --outcome wrong`,
        sendBack: `node ~/.claude/skills/dev-desk/desk.mjs audit send-back ${id} "<why it isn't settled>"`,
      })),
    wrongFindings: (doc?.accountability?.findings ?? [])
      .filter((finding) => finding.status === "wrong")
      .slice(-30)
      .map(({ claim, origin, note }) => ({ claim, origin, note: note ?? null })),
  };
}
