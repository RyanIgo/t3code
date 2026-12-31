#!/usr/bin/env node
// The dev-desk CLI for agents: repo pages, backlog, tickets, Work Items, release batches and the
// auditor, all on the fleet hub. Run it with no arguments for the commands; usage in SKILL.md.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  backupQuestions,
  replyForAsks,
  decidedLines,
  lastReplyText,
  stopHookDecision,
  asksToRemind,
  turnStartedAt,
  unfiledQuestions,
  agentAsksLines,
  shortQuestionId,
  splitBackup,
  isHelperChat,
  stalePending,
} from "./asksHook.mjs";
import {
  auditMark,
  evaluatorBrief,
  flagMark,
  helperBrief,
  MODE_BANNERS,
  hasPlan,
  planPrompt,
  releaseBrief,
  answeredGoAhead,
  withoutPlan,
  releaseStepsFrom,
  nextReleaseLines,
  releaseWords,
} from "./brief.mjs";
import {
  charterPrompt,
  charterStatus,
  dropCharter,
  isCharter,
  milestonesOf,
  scopeAddLine,
  scopeAddQuestion,
  withScopeAdd,
  skepticBrief,
} from "./charter.mjs";
import {
  batchFlags,
  batchFlagsMissing,
  flagShippedOf,
  batchStagePlan,
  checkReleaseFix,
  cutReleaseBranch,
  gitIsAncestor,
  gitStageReader,
  parseStages,
  releaseMergeChecks,
  FLAGS_FILE,
  shippedFlags,
  ridersNotLive,
  unbatchedUnflagged,
  ridersAtCommit,
  resolveCutBase,
} from "./releaseCut.mjs";
import { flagBody, stepList } from "./flagArgs.mjs";
import {
  cardProblem,
  landsAddress,
  openAndSee,
  panelHint,
  openCards,
  optionValues,
  withSignIn,
} from "./cardCheck.mjs";
import { deployDoneServerGap, hubServerCommit } from "./releaseChanges.mjs";
import { docKindFor, existingWorkDoc, frontEndDoc, maintenanceDoc, WORK_TAB } from "./workDoc.mjs";

// The hub runs one rolling release: say "Release 72", never "batch #72" (set by call()).
let oneRelease = false;
/** The hub's one line about a chat whose items moved, shown once. */
let noticeShown = false;
/** Prints about releases, in the hub's own words for them. */
const say = (message) => console.log(releaseWords(oneRelease, message));

function fail(message) {
  console.error(releaseWords(oneRelease, message));
  process.exit(1);
}

function hubUrl() {
  let configured = process.env.T3_FLEET_HUB_URL?.trim();
  if (!configured) {
    try {
      configured = NodeFS.readFileSync(
        NodePath.join(NodeOS.homedir(), ".config", "t3-fleet", "hub-url"),
        "utf8",
      ).trim();
    } catch {
      configured = "";
    }
  }
  if (!configured) fail("No fleet hub address (~/.config/t3-fleet/hub-url). Ask the user for it.");
  return new URL(configured).origin;
}

/** A contract refusal: counted on the hub (Health tab's "bounced"), then the same as fail. */
async function bounce(message) {
  try {
    await fetch(`${hubUrl()}/fleet/measures`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "bounced" }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // Counting is best effort; the refusal still stands.
  }
  fail(message);
}

/**
 * #86: the chat T3 runs this in, so the hub can refuse a write that names another chat; #88: and
 * the token T3 gave that chat, which proves it. Never printed.
 */
function chatHeaders() {
  return {
    ...(process.env.T3CODE_THREAD_ID ? { "x-t3-thread": process.env.T3CODE_THREAD_ID } : {}),
    ...(process.env.T3CODE_HUB_TOKEN ? { "x-t3-chat-token": process.env.T3CODE_HUB_TOKEN } : {}),
  };
}

async function call(path, init = {}) {
  let response;
  try {
    response = await fetch(`${hubUrl()}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        // the hub logs who still sends whole-notes saves; this names the copy.
        "user-agent": "dev-desk/work-actions",
        ...chatHeaders(),
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    fail(`Couldn't reach the fleet hub (${error.cause?.code ?? error.message}).`);
  }
  const notice = response.headers.get("x-hub-notice");
  if (notice && !noticeShown) {
    noticeShown = true;
    console.error(decodeURIComponent(notice));
  }
  const text = await response.text();
  // An older hub answers a route it lacks with plain text (405 "Method not allowed").
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text.trim() };
  }
  if (body?.hubFlags) oneRelease = body.hubFlags.nextRelease === true;
  return { status: response.status, body };
}

function currentRepo() {
  try {
    const remote = NodeChildProcess.execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return (
      remote
        .replace(/\.git$/, "")
        .split(/[/:]/)
        .pop() || null
    );
  } catch {
    return null;
  }
}

/** A repo page by its app name, or the page whose GitHub repo this is (hub GET /fleet/projects). */
async function resolveApp(given) {
  const wanted = (given ?? currentRepo() ?? "").trim().toLowerCase();
  if (!wanted) fail("Say which app (or run inside its repo).");
  const answer = await call("/fleet/projects");
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  const pages = answer.body?.projects ?? [];
  const page =
    pages.find((entry) => entry.app.toLowerCase() === wanted) ??
    pages.find((entry) => entry.repo?.split("/").pop().toLowerCase() === wanted);
  if (!page)
    fail(
      `No app named or holding the repo "${wanted}". Apps: ${pages.map((entry) => entry.app).join(", ")}`,
    );
  return page.app;
}

/**
 * Chat `threadId`'s work entry and its parent's role and app, `{ work, parent }`, from hub
 * GET /fleet/work/<thread>. A hub without the route (404 with its flag off, 405 or text from an
 * older hub) gets the whole-notes GET instead, read the same way.
 */
async function workEntry(threadId) {
  const answer = await call(`/fleet/work/${encodeURIComponent(threadId)}`);
  if (answer.status === 200 && answer.body && "work" in answer.body)
    return { work: answer.body.work ?? null, parent: answer.body.parent ?? null };
  if (answer.status !== 404 && answer.status !== 405)
    fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  const notes = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const work = notes.work?.[threadId] ?? null;
  const lead = typeof work?.parent === "string" ? notes.work?.[work.parent] : null;
  return {
    work,
    parent: lead ? { thread: work.parent, role: lead.role ?? null, app: lead.app ?? null } : null,
  };
}

/** Reads the desk notes, changes them, and saves them, retrying when someone saved meanwhile. */
async function changeNotes(change) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const record = (await call("/fleet/desknotes")).body ?? { version: 0, document: null };
    const doc = record.document ? JSON.parse(record.document) : {};
    doc.schemaVersion = 1;
    doc.sprintGoals ??= {};
    doc.sprintNotes ??= {};
    doc.work ??= {};
    change(doc, new Date().toISOString());
    const saved = await call("/fleet/desknotes", {
      method: "PUT",
      body: JSON.stringify({ baseVersion: record.version, document: JSON.stringify(doc) }),
    });
    if (saved.status === 200) return;
    if (saved.status !== 409) fail(saved.body?.error ?? `The hub answered ${saved.status}.`);
  }
  fail("The notes kept changing; try again.");
}

/**
 * one small action on chat `threadId`'s work entry (hub POST /fleet/work/<thread>). Returns
 * false when the hub has no such route yet (404 with the flag off, 405 from a hub older
 * than this route), so the caller falls
 * back to the whole-notes save; any other refusal fails with the hub's reason.
 */
async function workAction(threadId, action) {
  const answer = await call(`/fleet/work/${encodeURIComponent(threadId)}`, {
    method: "POST",
    body: JSON.stringify(action),
  });
  if (answer.status === 404 || answer.status === 405) return false;
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  return true;
}

// #95 (Rigo, 2026-12-10): Rigo is asked only on a Work Item or on the chat's Agent asks entry.
// `decide`, `decisions` and the "waiting on you" line are retired.
const ASK_INSTEAD = [
  "Ask Rigo on the Work Item instead (#95):",
  '  about one item:      node ~/.claude/skills/dev-desk/desk.mjs items ask <#n> "<question>" "<choice>" "<choice>"',
  '  blocked on him:      node ~/.claude/skills/dev-desk/desk.mjs items block <#n> question|approval|stuck "<what you need>"',
  '  not about one item:  node ~/.claude/skills/dev-desk/desk.mjs items ask-general "<question>" "<choice>" "<choice>"',
].join("\n");

/** Refuses a retired way of asking, with where to ask instead. */
function refuseRetired(what) {
  fail(`${what} is retired: one place for questions.\n${ASK_INSTEAD}`);
}

function thisThread() {
  const threadId = process.env.T3CODE_THREAD_ID;
  if (!threadId) fail("This only works inside a T3 chat (T3CODE_THREAD_ID isn't set).");
  return threadId;
}

/** Reads `--name value` flags after the positional arguments. */
function flags(list) {
  const out = {};
  for (let index = 0; index < list.length; index += 1) {
    if (list[index]?.startsWith("--")) out[list[index].slice(2)] = list[index + 1] ?? "";
  }
  return out;
}

/** `--background "a | b | c"` as its lines. */
const backgroundLines = (text) =>
  text
    .split("|")
    .map((entry) => entry.trim())
    .filter(Boolean);

/** The item's three lines; "a | b" in the first two shows as bullets. */
const briefLines = (options) => ({
  next: options.next,
  asked: options.asked && backgroundLines(options.asked).join("\n"),
  stands: options.stands && backgroundLines(options.stands).join("\n"),
});

// The old Desk's today, planner and work roles are retired (#68, #96).
const ROLES = [
  "helper",
  "frontend",
  "developer",
  "maintenance",
  "support",
  "project",
  "monitoring",
  "auditor",
];
/**
 * The three agents of a repo page, Support (#32, a short-term fixer), and the Project and
 * Monitoring threads (#71); each needs --app. A Project thread also names its feature.
 */
const REPO_ROLES = ["frontend", "developer", "maintenance", "support", "project", "monitoring"];
// T3 thread ids: a UUID for chats started from the sidebar, longer ids with ":" and "%" for chats
// another chat started (mcp:launch:…, thread:delegated-task:…). The Board reads the same pattern.
const THREAD_ID = /^[\w:%.-]{8,200}$/;

/** `role <repo role|auditor|helper> [--app "<app>"] [--parent <thread id>] [--thread <id>]` */
async function role(value, options) {
  if (!ROLES.includes(value)) {
    fail(
      'Usage: node desk.mjs role <frontend|developer|maintenance|support|project|monitoring|auditor|helper> [--app "<app>"] [--feature "<feature>"] [--parent <thread id>] [--thread <thread id>]',
    );
  }
  const given = flags(options);
  const threadId = given.thread ?? thisThread();
  if (!THREAD_ID.test(threadId)) fail("--thread needs a chat's thread id.");
  if (given.parent && !THREAD_ID.test(given.parent)) fail("--parent needs a chat's thread id.");
  if (REPO_ROLES.includes(value) && !given.app)
    fail(`A ${value} agent needs --app: its repo page.`);
  if (value === "project" && !given.feature?.trim())
    fail('A Project thread is one feature\'s go-live: give it --feature "<feature>".');
  const feature = given.feature?.replace(/\s+/g, " ").trim().slice(0, 120) || null;
  if (value === "helper" && !given.parent && !given.thread) {
    fail("A helper names its parent chat: --parent <thread id>.");
  }
  if (value === "auditor") {
    // #93: Rigo sets the auditor on the hub. The chat asks; it becomes the auditor when he allows.
    const asked = await call(`/fleet/workitems/${encodeURIComponent(threadId)}`, {
      method: "POST",
      body: JSON.stringify({ op: "auditor-request", by: "agent", actor: threadId }),
    });
    if (asked.status === 200 && asked.body?.pending)
      return console.log(
        `Asked Rigo to make this chat the auditor (${asked.body.pending.text}). Until he allows it, audit confirm/dispute are refused.`,
      );
    if (asked.status === 403) fail(asked.body?.error ?? "The hub refused.");
    // #98: this chat already is the auditor Rigo allowed; nothing to ask.
    if (asked.status === 200 && asked.body?.auditor === threadId)
      return console.log(
        "This chat is the auditor Rigo allowed: confirm, dispute and file findings as before.",
      );
    // An older hub without #93's rules: the role is recorded as before.
  }
  // #99: a repo agent is set the way the repo page sets it, one path for the role.
  if (REPO_ROLES.includes(value)) {
    const app = await resolveApp(given.app);
    const set = await call(
      `/fleet/projects/${encodeURIComponent(app)}/agents/${encodeURIComponent(threadId)}`,
      { method: "POST", body: JSON.stringify({ role: value, feature }) },
    );
    if (set.status !== 200) fail(set.body?.error ?? `The hub answered ${set.status}.`);
    return console.log(
      `${given.thread ? `Chat ${threadId.slice(0, 8)}` : "This chat"} is now a ${value} for ${app}${feature && ["project", "monitoring"].includes(value) ? ` (${feature})` : ""}.`,
    );
  }
  const app = given.app ? await resolveApp(given.app) : null;
  const acted = await workAction(threadId, {
    op: "role",
    role: value,
    ...(app ? { app } : {}),
    ...(given.parent ? { parent: given.parent } : {}),
  });
  if (!acted)
    await changeNotes((doc, at) => {
      const current = doc.work[threadId] ?? { items: [], next: null };
      doc.work[threadId] = {
        ...current,
        role: value,
        ...(app ? { app } : {}),
        ...(given.parent ? { parent: given.parent } : {}),
        updatedAt: at,
      };
    });
  console.log(
    `${given.thread ? `Chat ${threadId.slice(0, 8)}` : "This chat"} is now a ${value}${app ? ` for ${app}` : ""}.`,
  );
}

/**
 * `asks`: what this chat still has in Rigo's court (raised blocks, open questions, its "waiting"
 * line, tickets waiting on him), each with the command that clears it. `asks --hook` is the Stop
 * hook install-client.sh adds (#6): nothing open, it is silent; otherwise it asks the agent once
 * per turn to clear what the turn settled. One hub call, a short timeout; never fails the turn.
 */
async function asks(options) {
  const hook = options.includes("--hook");
  const threadId = process.env.T3CODE_THREAD_ID;
  // #54: questions the hook flagged this turn, until the agent files them or says none need him.
  const pendingFile = (thread) =>
    NodePath.join(NodeOS.homedir(), ".cache", "t3-fleet", `unfiled-asks-${thread}.json`);
  if (options[0] === "none") {
    const thread = flags(options).chat || threadId;
    if (thread) NodeFS.rmSync(pendingFile(thread), { force: true });
    return console.log("Noted: nothing in that reply needs an answer from Rigo.");
  }
  if (hook) {
    if (!threadId) return;
    let input = {};
    try {
      input = JSON.parse(NodeFS.readFileSync(0, "utf8") || "{}");
    } catch {}
    let hub = process.env.T3_FLEET_HUB_URL?.trim();
    if (!hub)
      hub = NodeFS.readFileSync(
        NodePath.join(NodeOS.homedir(), ".config", "t3-fleet", "hub-url"),
        "utf8",
      ).trim();
    const origin = new URL(hub).origin;
    const pendingPath = pendingFile(threadId);
    let pending = null;
    try {
      pending = JSON.parse(NodeFS.readFileSync(pendingPath, "utf8"));
    } catch {}
    if (input.stop_hook_active && !pending) return;
    const response = await fetch(`${origin}/fleet/asks/${encodeURIComponent(threadId)}`, {
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) return;
    // `batches` (proposed, on Rigo's list for his Approve) from a hub with the flag on.
    // `cards` (items with an untested test card) and `parent` (a helper's dev thread).
    const {
      asks: open,
      waiting,
      rigoSpokeAt,
      batches = null,
      cards = null,
      parent = null,
      filed = null,
      nextLine = null,
    } = await response.json();
    const list = Array.isArray(open) ? open : [];
    if (input.stop_hook_active) {
      // The agent had its turn to file them: whatever it left goes to Rigo as it is.
      NodeFS.rmSync(pendingPath, { force: true });
      // A backup left by a turn that never got its continuation is not this turn's.
      if (pending && stalePending(pending)) return;
      // #90: a question naming no Work Item goes on the chat's pinned Agent asks entry; one that
      // names an item stays "from chat", beside that item.
      const { general, chat } = splitBackup(backupQuestions({ pending, asks: list, filed }));
      const post = (body) =>
        fetch(`${origin}/fleet/workitems/${encodeURIComponent(threadId)}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...chatHeaders() },
          body: JSON.stringify({ ...body, by: "agent" }),
          signal: AbortSignal.timeout(4_000),
        }).catch(() => undefined);
      if (general.length > 0) await post({ op: "ask-general", questions: general, fromChat: true });
      if (chat.length > 0) await post({ op: "chat-asks", questions: chat });
      return;
    }
    let transcript = "";
    try {
      transcript = NodeFS.readFileSync(input.transcript_path, "utf8").slice(-400_000);
    } catch {}
    const startedAt = turnStartedAt(transcript);
    const reply = lastReplyText(transcript);
    const unfiled = isHelperChat(threadId, parent)
      ? []
      : unfiledQuestions({
          asks: list,
          startedAt,
          reply: replyForAsks(reply, nextLine),
          waiting,
          batches,
          cards,
          filed,
        });
    if (unfiled.length > 0) {
      NodeFS.mkdirSync(NodePath.dirname(pendingPath), { recursive: true });
      NodeFS.writeFileSync(
        pendingPath,
        JSON.stringify({ questions: unfiled, at: new Date().toISOString() }),
      );
    } else NodeFS.rmSync(pendingPath, { force: true });
    const decision = stopHookDecision({
      input,
      threadId,
      asks: list,
      startedAt,
      reply,
      waiting,
      rigoSpokeAt,
      batches,
      cards,
      parent,
      filed,
      nextLine,
    });
    if (decision) {
      // #76: record what this check reminded of, so it (and the hub's settle check) stays quiet
      // about those asks until Rigo writes again.
      const keys = asksToRemind({ asks: list, startedAt, rigoSpokeAt }).map((ask) => ask.key);
      if (keys.length > 0)
        await fetch(`${origin}/fleet/asks/${encodeURIComponent(threadId)}/reminded`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ keys }),
          signal: AbortSignal.timeout(4_000),
        }).catch(() => undefined);
      process.stdout.write(`${JSON.stringify(decision)}\n`);
    }
    return;
  }
  const chat = flags(options).chat || thisThread();
  const answer = await call(`/fleet/asks/${encodeURIComponent(chat)}`);
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  const open = answer.body.asks ?? [];
  if (open.length === 0) return console.log("Nothing in Rigo's court from this chat.");
  for (const ask of open)
    console.log(
      `- ${ask.label}: ${ask.text}\n    clear: ${ask.clear}\n    rewrite: ${ask.rewrite}`,
    );
}

// Repo pages (hub /fleet/projects): About, Objectives, backlog and the three repo agents.

const LANE_NAMES = ["now", "next", "later", "parked", "done"];

/** Each flag's stage in release-flags.json at `ref` (empty when the repo has none). */
function flagStagesAt(cwd, ref) {
  try {
    const text = NodeChildProcess.execFileSync("git", ["show", `${ref}:${FLAGS_FILE}`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return Object.fromEntries(
      Object.entries(JSON.parse(text).flags ?? {}).map(([name, flag]) => [name, flag?.stage]),
    );
  } catch {
    return {};
  }
}

/** The app a repo-page command is about: --app, else this chat's app, else the repo it runs in. */
async function pageApp(given) {
  if (given.app) return resolveApp(given.app);
  const threadId = process.env.T3CODE_THREAD_ID;
  if (threadId) {
    const mine = (await workEntry(threadId)).work?.app;
    if (mine) return mine;
  }
  return resolveApp(null);
}

const projectPath = (app, rest = "") => `/fleet/projects/${encodeURIComponent(app)}${rest}`;

async function projectCall(app, rest, body) {
  const answer = await call(
    projectPath(app, rest),
    body === undefined ? {} : { method: "POST", body: JSON.stringify(body) },
  );
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  return answer.body;
}

const itemLine = (item) =>
  `- [${item.id}] ${item.title} (${item.kind}${item.count > 1 ? `, seen ${item.count}x` : ""}${item.agent ? `, ${item.agent} has it` : ""}${item.source ? `, from ${item.source}` : ""})${item.link ? ` ${item.link}` : ""}`;

/** `page [show] [--app X]` | `page set <vision|goals|next> "<text>"` | `page set <now|next-objectives|later> "<line>" …` */
async function page(sub, rest) {
  const positional = rest.filter(
    (_, i) => !rest[i]?.startsWith("--") && !rest[i - 1]?.startsWith("--"),
  );
  const given = flags(rest);
  const app = await pageApp(given);
  if (!sub || sub === "show") {
    const view = await projectCall(app, "");
    const out = [`# ${view.app}${view.repo ? ` (${view.repo})` : ""}`];
    if (view.vision) out.push(`\nVision: ${view.vision}`);
    if (view.goals) out.push(`Goals: ${view.goals}`);
    for (const lane of ["now", "next", "later"]) {
      if (view.objectives[lane].length)
        out.push(
          `\nObjectives, ${lane}:\n${view.objectives[lane].map((l) => `- ${l}`).join("\n")}`,
        );
    }
    out.push(`\nNext long-lead step: ${view.nextStep ?? "(none)"}`);
    for (const lane of ["now", "next", "parked"]) {
      out.push(`\nBacklog, ${lane} (${view.backlog[lane].length}):`);
      out.push(...view.backlog[lane].slice(0, 15).map(itemLine));
    }
    out.push(`\nAgents:`);
    for (const agent of view.roster) {
      const chats = agent.chats ?? [];
      if (chats.length <= 1)
        out.push(`- ${agent.name}: ${agent.state}${agent.on ? `, on ${agent.on}` : ""}`);
      else {
        out.push(`- ${agent.name}: ${chats.length} chats`);
        for (const chat of chats)
          out.push(
            `  - ${chat.title ?? chat.threadId.slice(0, 8)}${chat.machine ? ` (${chat.machine})` : ""}: ${chat.state}${chat.on ? `, on ${chat.on}` : ""}`,
          );
      }
    }
    if (view.records?.length) out.push(`\nAgent records:`, ...view.records.map(recordLine));
    out.push(`\nHome machine: ${view.machine ?? "(not set)"}`);
    const found = view.machines?.foundOn ?? [];
    if (found.length) out.push(`Found on: ${found.map((row) => row.machine).join(", ")}`);
    for (const warning of view.machines?.warnings ?? []) out.push(`! ${warning}`);
    console.log(out.join("\n"));
    return;
  }
  if (sub !== "set")
    fail(
      'Usage: node desk.mjs page [show] | page set <vision|goals|next> "<text>" | page set repo <owner/name> | page set machine <name> | page set <now|later|next-objectives> "<line>" …',
    );
  const [field, ...values] = positional;
  const fields = {
    vision: "vision",
    goals: "goals",
    next: "nextStep",
    repo: "repo",
    machine: "machine",
  };
  const lanes = { now: "now", "next-objectives": "next", later: "later" };
  if (fields[field]) await projectCall(app, "", { [fields[field]]: values.join(" ") });
  else if (lanes[field]) await projectCall(app, "", { objectives: { [lanes[field]]: values } });
  else
    fail(
      "page set takes vision, goals, next (the long-lead step), repo (owner/name), machine (its home machine), now, next-objectives or later.",
    );
  console.log(`${app}: ${field} saved.`);
}

const recordPath = (app, mode = "") =>
  mode
    ? `/fleet/records/${encodeURIComponent(app)}/${mode}`
    : `/fleet/records?app=${encodeURIComponent(app)}`;

const recordLine = (r) =>
  [
    `- ${r.mode}: ${r.repo ?? "(no repo)"}${r.repos?.length ? ` (also ${r.repos.join(", ")})` : ""}`,
    `${r.devBranch ?? "?"} -> ${r.prodBranch ?? "?"}`,
    `home ${r.machine ?? "(not set)"}`,
    `chat ${r.chat ? `${r.chat.title ? `${r.chat.title} [${r.chat.threadId}]` : r.chat.threadId}${r.chat.machine ? ` on ${r.chat.machine}` : ""}${r.chat.archived ? " (ARCHIVED)" : ""}` : "(none)"}`,
    `test ${r.test?.port ? `localhost:${r.test.port}` : "(no port)"}${r.test?.tailscaleUrl ? ` / ${r.test.tailscaleUrl}` : ""}`,
  ].join(" · ");

/**
 * `agent title "<3-6 words>" [--mode frontend|developer|maintenance] [--app X]` sets the
 * short title of what this repo agent is working on (its card's title line); `agent title ""`
 * clears it. A helper sets its dev thread's. Run it again whenever the scope changes.
 */
async function agentTitle(sub, more) {
  const given = flags(more);
  const words = more.filter((word, i) => !word.startsWith("--") && !more[i - 1]?.startsWith("--"));
  if (sub !== "title" || words.length !== 1)
    fail(
      'Usage: node desk.mjs agent title "<3-6 plain words of what you are working on>" [--mode frontend|developer|maintenance] [--app X]   (empty "" clears it)',
    );
  const { work: mine, parent } = await workEntry(thisThread());
  const lead = REPO_ROLES.includes(mine?.role) ? mine : parent;
  const mode = given.mode ?? lead?.role;
  if (!["frontend", "developer", "maintenance"].includes(mode))
    fail("This chat isn't a repo agent or its helper: add --mode frontend|developer|maintenance.");
  const app = given.app ? await resolveApp(given.app) : (lead?.app ?? (await pageApp(given)));
  const answer = await call(`${recordPath(app, mode)}/title`, {
    method: "POST",
    body: JSON.stringify({ title: words[0] }),
  });
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  console.log(
    answer.body.title
      ? `${app} ${mode}: title is now "${answer.body.title.text}".`
      : `${app} ${mode}: title cleared; the card shows the agent's name.`,
  );
}

/** `items move <new chat> [--yes]` | `items move --undo`: preview, move or undo (hub itemsMove.mjs). */
async function moveToChat(from, to, { yes, undo }) {
  if (undo ? Boolean(to) || yes : !to || !THREAD_ID.test(to))
    fail("Usage: node desk.mjs items move <new chat's thread id> [--yes] | items move --undo");
  const action = undo ? "undo" : yes ? "move" : "preview";
  const answer = await call("/fleet/items-move", {
    method: "POST",
    body: JSON.stringify({ action, from, to }),
  });
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  const result = answer.body;
  if (result.nothing) return console.log("Nothing to undo: no move brought items into this chat.");
  if (result.already)
    return console.log(`Already moved: chat ${to} has these Work Items. Nothing changed.`);
  if (undo)
    return console.log(
      `Undone: ${result.app}'s Work Items are back in chat ${result.to}, as they were before the move.`,
    );
  const c = result.counts;
  console.log(
    [
      `${yes ? "Moved" : "Would move"} ${result.app}'s Work Items`,
      `  from chat ${result.from} on ${result.machine.from ?? "?"}`,
      `  to chat ${result.to} on ${result.machine.to ?? "?"}`,
      `- ${c.items} Work Items (${c.openItems} open) with ${c.comments} comments and cards; ${c.waitingOnRigo} waiting on Rigo`,
      `- ${c.releases} releases, ${c.deploys} deploys, ${c.history} history lines; the next item is still #${result.nextNumber}`,
      `- ${c.agentAsks} Agent asks entries, ${c.replyQuestions} questions from replies, ${c.messagesWaiting} messages not yet delivered`,
      `- ${c.helpers} helpers, ${c.backlog} backlog items, ${c.tickets} tickets, ${c.findings} findings, ${c.snoozesAndReminders} snoozes and reminders point at the new chat`,
      ...(result.testAddress
        ? [
            `The record's test address is still ${result.testAddress}: if that is the old machine's, set it with records set.`,
          ]
        : []),
      yes
        ? `${result.changes} entries changed, backed up as move ${result.move}. Undo from the new chat, until something new is written there: items move --undo`
        : `Nothing changed yet. To move: items move ${to} --yes`,
    ].join("\n"),
  );
}

/**
 * `records [show] [--app X]` | `records set <frontend|developer|maintenance> [--repo o/n]
 * [--also o/n,o/n] [--dev <branch>] [--prod <branch>] [--machine <name>] [--chat <thread>|this]
 * [--env <environment id>] [--port <n>] [--tailscale <url>]`. A new --chat moves the agent's open
 * Work Items, questions, test cards and queued backlog items to that chat.
 */
async function records(first, more) {
  const [sub, rest] = first?.startsWith("--") ? [undefined, [first, ...more]] : [first, more];
  const given = flags(rest);
  const app = await pageApp(given);
  if (!sub || sub === "show") {
    const answer = await call(recordPath(app));
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const list = answer.body.records ?? [];
    console.log(
      list.length
        ? [`# ${app}: agent records`, ...list.map(recordLine)].join("\n")
        : `${app} has no agent records yet: records set <mode> …`,
    );
    return;
  }
  const mode = rest.find((word, i) => !word.startsWith("--") && !rest[i - 1]?.startsWith("--"));
  if (sub !== "set" || !["frontend", "developer", "maintenance"].includes(mode))
    fail(
      "Usage: node desk.mjs records [show] [--app X] | records set <frontend|developer|maintenance> [--repo owner/name] [--also owner/name,…] [--dev <branch>] [--prod <branch>] [--machine <name>] [--chat <thread id>|this] [--env <environment id>] [--port <n>] [--tailscale <url>]",
    );
  const body = {};
  if (given.repo !== undefined) body.repo = given.repo;
  if (given.also !== undefined) body.repos = given.also;
  if (given.dev !== undefined) body.devBranch = given.dev;
  if (given.prod !== undefined) body.prodBranch = given.prod;
  if (given.machine !== undefined) body.machine = given.machine;
  if (given.port !== undefined) body.testPort = given.port;
  if (given.tailscale !== undefined) body.tailscaleUrl = given.tailscale;
  if (given.chat !== undefined)
    body.chat = {
      threadId: given.chat === "this" ? thisThread() : given.chat,
      environmentId: given.env ?? null,
    };
  if (Object.keys(body).length === 0) fail("records set: say what to change (--repo, --chat, …).");
  const answer = await call(recordPath(app, mode), { method: "POST", body: JSON.stringify(body) });
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  console.log(`${app}: ${mode} record saved.\n${recordLine(answer.body.record)}`);
  const moved = answer.body.moved;
  if (moved)
    console.log(
      `Moved to chat ${moved.to}: ${moved.openItems} open Work Item(s), ${moved.queued} queued backlog item(s). Chat ${moved.from} gets nothing new.`,
    );
}

/** `backlog [list [lane]]` | `backlog add "<title>" [--kind …] [--source …] [--link …]` | `backlog move <id> <lane>` | `backlog take <id>` | `backlog drop <id>` */
async function backlog(sub, rest) {
  const positional = rest.filter(
    (_, i) => !rest[i]?.startsWith("--") && !rest[i - 1]?.startsWith("--"),
  );
  const given = flags(rest);
  const app = await pageApp(given);
  if (!sub || sub === "list") {
    const view = await projectCall(app, "");
    const lanes = positional[0] ? [positional[0]] : ["now", "next", "later", "parked"];
    for (const lane of lanes) {
      if (!view.backlog[lane]) fail(`Lanes: ${LANE_NAMES.join(", ")}`);
      console.log(`${lane} (${view.backlog[lane].length}):`);
      console.log(view.backlog[lane].map(itemLine).join("\n") || "  (empty)");
    }
    return;
  }
  if (sub === "add") {
    const title = positional.join(" ");
    if (!title)
      fail(
        'Usage: node desk.mjs backlog add "<title>" [--kind error|update|feedback|idea] [--source "<where>"] [--link <url>]',
      );
    const result = await projectCall(app, "/backlog", {
      title,
      kind: given.kind ?? "idea",
      source: given.source ?? null,
      link: given.link ?? null,
      lane: given.lane,
    });
    console.log(
      result.repeated
        ? `Already on ${app}'s backlog as ${result.item.id}; now seen ${result.item.count}x.`
        : `Added to ${app}'s backlog as ${result.item.id} (${result.item.lane}).`,
    );
    return;
  }
  const [id, lane] = positional;
  if (!id) fail("Say which item: its id from `backlog list`.");
  if (sub === "move") {
    if (!LANE_NAMES.includes(lane)) fail(`Lanes: ${LANE_NAMES.join(", ")}`);
    await projectCall(app, `/backlog/${id}`, { lane });
    console.log(`${id} moved to ${lane}.`);
    return;
  }
  if (sub === "take" || sub === "drop") {
    let agent = null;
    if (sub === "take") {
      agent = (await workEntry(thisThread())).work?.role;
      if (!REPO_ROLES.includes(agent))
        fail(`Only a repo agent takes items: role ${REPO_ROLES.join("|")} --app "<app>" first.`);
    }
    await projectCall(app, `/backlog/${id}`, { agent });
    console.log(sub === "take" ? `${id} is yours (${agent}) and in Now.` : `${id} is free again.`);
    return;
  }
  fail("Usage: node desk.mjs backlog list|add|move|take|drop …");
}

const TICKET_TYPES = ["hotfix", "question", "issue", "request", "reconcile"];
const TICKET_USAGE =
  'Usage: node desk.mjs ticket list [--all] | show <id> | new <hotfix|question|issue|request|reconcile> "<title>" [--who "<name>"] [--channel teams|email|app|phone] [--said "<their words>"] | take <id> | step <id> "<what I did>" [--stands "<where it stands now>"] [--next "<what comes next>"] | lines <id> [--asked "<what was asked>"] [--stands "<where it stands>"] [--next "<what comes next>"] (the three lines on top of the ticket, one plain sentence each) | summary <id> [--issue "<what happened>"] [--resolution "<what was done>"] [--procore "<ready to paste into Procore>"] | heard <id> "<more from them>" | waiting <id> you|them "<what for>" | waiting <id> you "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" --changes "<what it changes>" [--why "…"] [--background "<line> | <line>"] (entry rules: a question on the list for Rigo; without one the line goes on the ticket History) | waiting <id> working (no longer on Rigo) | branch <id> <branch> | link <id> <url> | close <id> "<how it ended>"';

const ticketLine = (t) =>
  `- [${t.id}] ${t.type} · ${t.app} · ${t.title} — ${t.state}${t.waitingFor ? ` (${t.waitingFor})` : ""}${t.who ? ` · from ${t.who}` : ""}`;

/**
 * Tickets: one expedited agent each. The hub never contacts the person and nobody drafts a reply:
 * the agent writes three short summaries (issue, resolution, Procore) for Rigo to review (#13).
 */
async function ticket(sub, rest) {
  const positional = rest.filter(
    (_, i) => !rest[i]?.startsWith("--") && !rest[i - 1]?.startsWith("--"),
  );
  const given = flags(rest);
  const all = async () => {
    const answer = await call("/fleet/tickets");
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    return answer.body.tickets;
  };
  if (!sub || sub === "list") {
    const app = rest.includes("--all") ? null : await pageApp(given);
    const tickets = (await all()).filter((t) => !app || t.app === app);
    console.log(tickets.map(ticketLine).join("\n") || "No tickets.");
    return;
  }
  if (sub === "new") {
    const [type, ...words] = positional;
    if (!TICKET_TYPES.includes(type) || !words.length) fail(TICKET_USAGE);
    const app = await pageApp(given);
    const { ticket: made } = await projectCall(app, "/tickets", {
      type,
      title: words.join(" "),
      who: given.who ?? null,
      channel: given.channel ?? null,
      said: given.said ?? null,
    });
    console.log(`Opened ticket ${made.id} on ${app}.`);
    return;
  }
  const [id, ...words] = positional;
  if (!id) fail(TICKET_USAGE);
  const found = (await all()).find((t) => t.id === id);
  if (!found) fail(`No open or recent ticket ${id}.`);
  const text = words.join(" ");
  const change = (body) => projectCall(found.app, `/tickets/${id}`, body);
  if (sub === "show") {
    const out = [ticketLine(found)];
    if (found.branch) out.push(`Branch: ${found.branch}`);
    if (found.link) out.push(`Link: ${found.link}`);
    out.push("\nSteps:", ...found.steps.map((st) => `- ${st.text}`));
    out.push(
      "\nWhat they said:",
      ...found.messages
        .filter((m) => m.from !== "draft")
        .map((m) => `- ${m.from === "them" ? (found.who ?? "Them") : "Sent"}: ${m.text}`),
    );
    const summary = found.summary ?? {};
    out.push(
      "\nThe three lines:",
      `- What was asked: ${summary.asked ?? "(not written yet)"}`,
      `- Where it stands: ${summary.stands ?? "(not written yet)"}`,
      `- Next: ${summary.next ?? "(not written yet)"}`,
    );
    out.push(
      "\nSummaries:",
      `- Issue: ${summary.issue ?? "(not written yet)"}`,
      `- Resolution: ${summary.resolution ?? "(not written yet)"}`,
      `- For Procore: ${summary.procore ?? "(not written yet)"}`,
    );
    if (found.outcome) out.push(`\nOutcome: ${found.outcome}`);
    console.log(out.join("\n"));
    return;
  }
  if (sub === "draft" || sub === "sent")
    fail(
      `Drafted replies are retired: nobody emails from a ticket. Write the summaries instead: node desk.mjs ticket summary ${id} --issue "<what happened>" --resolution "<what was done>" --procore "<ready to paste into Procore>"`,
    );
  const summaryOf = (fields) => {
    const parts = Object.fromEntries(
      fields
        .filter((field) => typeof given[field] === "string" && given[field].trim())
        .map((field) => [field, given[field]]),
    );
    return Object.keys(parts).length ? { summary: parts } : null;
  };
  const bodies = {
    take: () => ({ agent: thisThread() }),
    step: () => text && { step: text, ...summaryOf(["asked", "stands", "next"]) },
    lines: () => summaryOf(["asked", "stands", "next"]),
    summary: () => summaryOf(["issue", "resolution", "procore"]),
    heard: () => text && { heard: text },
    branch: () => text && { branch: text },
    link: () => text && { link: text },
    close: () => text && { close: text },
    waiting: () =>
      words[0] === "working"
        ? { state: "working" }
        : words[0] === "you" && words.length > 2 && (given.rec || given.changes)
          ? // Entry rules: the question Rigo answers, filed on this ticket chat's Agent asks.
            {
              state: "you",
              waitingFor: words[1],
              ask: {
                text: words[1],
                options: words.slice(2),
                rec: given.rec,
                changes: given.changes,
                ...(given.why ? { why: given.why } : {}),
                ...(given.background ? { background: backgroundLines(given.background) } : {}),
              },
            }
          : ["you", "them"].includes(words[0]) && words[1]
            ? { state: words[0], waitingFor: words.slice(1).join(" ") }
            : null,
  };
  const body = bodies[sub]?.();
  if (!body) fail(TICKET_USAGE);
  const result = await change(body);
  if (result.info)
    console.log(
      `No question, so it went on the ticket's History, not Rigo's list. To ask him: ticket waiting ${id} you "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" --changes "<what it changes>"`,
    );
  console.log(ticketLine(result.ticket));
  const behind = sub === "step" && !body.summary;
  if (behind || (sub === "take" && !found.summary?.asked))
    console.log(
      `The top of the ticket shows Rigo three lines: what was asked, where it stands, what's next. ${behind ? "If this step changed them" : "Write them"}: node desk.mjs ticket lines ${id} --asked "…" --stands "…" --next "…"`,
    );
}

/** `chats [--app X]`: the repo's older chats. `chats done <thread id> "<where its work went>"`. */
async function olderChats(sub, rest) {
  const positional = rest.filter(
    (_, i) => !rest[i]?.startsWith("--") && !rest[i - 1]?.startsWith("--"),
  );
  const given = flags(rest);
  const app = await pageApp(given);
  if (!sub || sub === "list") {
    const { chats } = await projectCall(app, "/chats");
    if (!chats.length) return console.log(`${app}: no older chats left.`);
    console.log(`${app}: ${chats.length} older chat(s)\n`);
    for (const chat of chats) {
      const out = [`- ${chat.title}  [${chat.threadId}] on ${chat.machine}`];
      out.push(
        `  ${chat.needsYou ? "waiting on Rigo" : chat.working ? "working" : "idle"}${chat.role ? ` · was ${chat.role}` : ""}${chat.branch ? ` · branch ${chat.branch}` : ""}${chat.worktree ? " (worktree)" : ""}`,
      );
      if (chat.board)
        out.push(
          `  Board: ${chat.board.verb}${chat.board.ask ? ` — ${chat.board.ask}` : ""}${chat.board.lastMove ? ` (last: ${chat.board.lastMove})` : ""}`,
        );
      if (chat.items.length) out.push(`  Issues: ${chat.items.join(" ")}`);
      if (chat.pullRequests.length) out.push(`  PRs: ${chat.pullRequests.join(" ")}`);
      if (chat.next) out.push(`  Its next step: ${chat.next}`);
      console.log(out.join("\n"));
    }
    return;
  }
  const [threadId, ...words] = positional;
  if (sub !== "done" || !threadId || !words.length)
    fail(
      'Usage: node desk.mjs chats [--app "<app>"] | chats done <thread id> "<where its work went>"',
    );
  await projectCall(app, `/chats/${encodeURIComponent(threadId)}`, { note: words.join(" ") });
  console.log(`${threadId} reconciled. Rigo archives it in T3.`);
}

/** `on "<what this chat is working on>"`, `ask "<a prompt Rigo can send it>"`, `waiting "<what>"|off`: the roster's cell. */
async function rosterField(field, text) {
  const threadId = thisThread();
  const value = text?.trim() && text.trim() !== "off" ? text.trim().slice(0, 200) : null;
  // Clearing the line ("waiting off") still works, so an old one can be taken down.
  if (field === "waiting" && value) refuseRetired('The chat\'s "waiting on you" line');
  // Entry rules: a line on the chat's card isn't on Rigo's list; a question goes there instead.
  if (field === "ask" && value)
    fail(
      'A question for Rigo goes on his list: items ask-general "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" --changes "<what it changes>" (or items ask <#n> … on its item). A status goes in items note <#n> "…".',
    );
  if (!(await workAction(threadId, { op: "set", field, value })))
    await changeNotes((doc, at) => {
      const mine = doc.work[threadId] ?? { items: [] };
      const next = { ...mine, updatedAt: at };
      if (field === "waiting") next.waitingOnRigo = value;
      else next[field] = value;
      doc.work[threadId] = next;
    });
  console.log(value ? `${field}: ${value}` : `${field} cleared.`);
}

/** `image <id> <file>`: save a picture Rigo pasted on a Work Item, so you can Read it. */
async function saveImage([id, outFile]) {
  if (!id || !outFile)
    fail("Usage: node desk.mjs image <image id, e.g. 0a1b…c3.png> <file to save to>");
  const response = await fetch(
    `${hubUrl()}/fleet/workpages/images/${encodeURIComponent(id.replace(/^img:/, ""))}`,
  ).catch(() => null);
  if (!response?.ok) fail("That image isn't on the hub.");
  NodeFS.writeFileSync(outFile, Buffer.from(await response.arrayBuffer()));
  console.log(`Saved ${outFile}. Look at it with the Read tool.`);
}

/** One line for a release batch (#65). */
function batchLine(batch) {
  const items = batch.items.map((n) => `#${n}`).join(", ");
  const unpassed = batch.notPassed?.length
    ? ` · NOT PASSED: ${batch.notPassed.map((n) => `#${n}`).join(", ")}`
    : "";
  const decided = batch.decidedAt
    ? ` (${batch.status} by ${batch.decidedBy} ${batch.decidedAt})`
    : ` (${batch.status})`;
  const cut = batch.release
    ? ` · release branch ${batch.release.branch} at ${batch.release.commit.slice(0, 10)}`
    : "";
  // #89: Rigo's Deploy anyway, a logged bypass of the must-pass gate.
  const bypass = batch.bypass
    ? ` · DEPLOY ANYWAY by Rigo${batch.bypass.carried?.length ? ` (carries unflaggable ${batch.bypass.carried.map((n) => `#${n}`).join(", ")})` : ""}: ${batch.bypass.reason ?? "no reason given"}`
    : "";
  return `batch #${batch.number} [id ${batch.id}]${decided}: ${items}${unpassed}${bypass} · ${batch.summary}${cut}`;
}

/**
 * `items`: this chat's Work Items (the Items view in Rigo's Review window): bugs, fixes and
 * features, each with comments. Agents read them, add items, move their status, post notes, test
 * cards and questions, and name the code flag the work ships behind; Rigo passes, fails, answers,
 * pins, stashes and approves release stages.
 */
async function items(sub, allArgs) {
  const usage = `Usage: node desk.mjs items [show] [--chat <thread id>] [--as <your thread id>]
  items add bug|fix|feature "<title>" [--details "<text>"] [--status added|sorted|agent|test] [--area <name>] [--link <url>]
  items status <#n> added|sorted|agent|test|done ["<note>"]
  items status <#n> waiting|parked "<reason>"   # Waiting: on whom/what. Parked: when to pick it up.
  items update <#n> [--title "…"] [--type bug|fix|feature] [--details "…"] [--link <url>]
  items note <#n> "<text>"                      # what you did, with the link to look at
  items note <#n> "<one concrete next step>" --chat <its chat> --nudge   # #221: from another chat, wakes the chat that owns a stuck item once (at most every 12 hours)
  items test <#n> "<what to check>" --judge "<one sentence: what Rigo is judging>" --build <commit sha> --preview <the exact screen> --see "<text on that screen>" [--see "<more>"] [--lands "<where the link ends>"] [--pass "<what passing looks like>"] [--why "<what a Pass unblocks>"] [--background "<line> | <line> | <line>"] [--changes "<what his Pass starts>"] [--minutes <about how long>] [--where phone|computer] [--signin] [--replace <card id>]   # opens the link, requires each --see text, takes the picture, then posts. Layout: a title line, then one numbered step per line (max 6), no links; title or step 1 names the example, in a --see text's words; --pass as "- " bullets
    # --lands: only when the app uses up or rewrites the link's values (?open=7 goes away); same host, never a general page
    # can't be opened from here (another app's login, Excel): --unchecked "<why>" instead of --see. A home or list page that is itself the thing tested (also the fleet's left panel, Home's Me list): --screen "<why>". --signin adds the sign-in step
  items preview-chat <thread id> --preview <the preview's address>   # #217: copy a chat on another machine (or newer than the preview's data) into the preview, read-only, so a review about it can show it. Can't? say so on the card: items test … --cant-show "<what the preview can't show>"
  items recheck                                  # opens every open card's link again and looks for its text; run it after a preview refresh. Failures are yours to fix, never Rigo's
  items withdraw <#n> <card id> ["<why>"]        # take back a card Rigo hasn't tested (ids in items show)
  items review <#n> mockup|sheet "<what to mark>" --link <hub page url> --why "<what this is>" --background "<what happened so far> | <more>" --changes "<what his marks start>" [--where phone|computer]   # #109: waits in Rigo's review queue (not Needs you); never raise a markup as a question. Marks sent on the page close it
  items review-done <#n> <card id> ["<why>"]     # #109: take a mockup or sheet out of the review queue (replaced, or marked another way)
  items ask <#n> "<question>" "<label>: <what it does>" "<label>: <what it does>" [...] [--type question|blocking|pre-release|post-release|info] [--why "<one sentence>"] [--rec "<the label you recommend>"] [--changes "<what the answer changes>"] [--background "<line> | <line> | <line>"] [--steps "<what to do> <url> | <what to do> | …"] [--agent-cant "<why an agent can't do it>"]   # steps: a checklist he works through, max 10, each with its link (ask-general and block take it too). Plain words only (#217): a command or path goes in --steps, with --agent-cant. entry rules: info = a status, onto the item's History
  items ask-general "<question>" "<label>: <what it does>" "<label>: <what it does>" [...] [--type question|blocking|pre-release] [--why "…"] [--rec "<label>"] [--changes "…"] [--background "<line> | <line>"]   # #90: a question not about one item ("push to production?"), on the pinned Agent asks entry; unask/answer/escalate/decided take "asks" for <#n>
  items unask <#n> <question id> ["<why>"]       # take back a question the chat settled (ids in items show)
  items reask <#n> <entry key> "<question>" "<label>: <what it does>" "<label>: <what it does>" [--rec "<label>"] [--changes "…"] [--why "…"]   # rewrite a question Rigo sent back (Fix this option); the key is in the hub's message
  items answer <#n> <question id> "<answer>"     # dev thread (#74): answer a helper's question that is yours to decide; never Rigo's
  items escalate <#n> <question id>|block        # dev thread (#74): pass a helper's question on to Rigo (his call: scope, security, cost, anything users see)
  items decided <#n|asks> "<decision>" [--source "<where Rigo said it>"] [--answers <question id>|block|none]   # #75: record a decision Rigo made anywhere, before anyone acts on it. It also closes the one question open there; with several open, name it with --answers (ids: items show); none: it answers no question
  items progress <#n> planned|helper|building|merged "<one line: what's happening>" [--stands "<where it stands> | <more>"] [--next "<what Rigo does next>"] [--asked "<what was asked> | <more>"]   # the options keep the item's three lines current (foryou); merged: "<sha>: <what changed, how to check it>" (#98: the hub writes the merge note); helper on a shared item: "<helper chat id>: <its part>"
  items foryou <#n> --next "<one or two plain lines: what Rigo does next>" [--asked "<what was asked> | <more>"] [--stands "<where it stands now> | <more>"] [--answer "<short answer to his latest note>"]   |   items foryou <#n> --clear
  items block <#n> stuck|approval|question|issue "<what you need from Rigo>" [--options "A|B"] [--where phone|computer] [--type blocking|question|pre-release|post-release|info] [--why "<one sentence>"] [--rec "<what you recommend>"] [--changes "<what the answer changes>"]   |   items unblock <#n>
    # #107 Needs you types: blocking (you can't go on), question (a choice), pre-release (approve or acknowledge before it ships), post-release (test once live: stays hidden until the item's deploy is live). Defaults: block = blocking, ask = question.
  items chat-ask-clear <id>   # a question from your reply (end-of-turn check) that you filed on an item or that is settled
  items charter "<feature>" | charter <#n> status|off | charter <#n> add "<what>" --to M<n> --effect "<schedule effect>" [--rec Accept|Move|Drop] [--background "<what led to it> | <more>"]   # pilot: the charter prompt for a long-term feature (one item in this chat, milestones point to it); add: a proposed scope line in its plan, Rigo accepts, moves or drops it; status in a manager and a technical view, with agent and review times; off keeps every item
  items skeptic <#n>   # pilot: the skeptic's brief for a charter (before work) or a milestone (after its merge); start it as a background child; advises, never blocks
  items plan <#n> [off]   # off: drop the plan (Rigo's text stays), back to the usual brief. Without off: the dev thread's planning prompt: split the item into deliverables with checks a helper runs itself, settle Rigo's questions first, save the plan in the item's details; items brief then tells the helper to work it to the end
  items evaluate <#n> --build <merged sha> [--worktree <path>] [--dev <dev branch>]   # pilot: a planned item's evaluator brief; start it as a background child after the helper merges. Read-only, one shot, no gate
  items brief <#n> [--worktree <path>] [--branch <helper branch>] [--dev <dev branch>] [--fix]   # the helper's instructions: commit, merge into the dev branch (default: the repo's), no deploy, no test cards; --fix (#85): after a failed card, for the helper that built it (the failure, the card, what passing looks like)
  items brief release <batch #> [--worktree <path>]   # #84: the release helper's brief: deploy exactly this approved, cut batch, nothing else
  items release propose --items <n,n,…> "<one line: what the batch carries>"   # dev thread: ask Rigo to approve a release batch (Deploys view). With the rolling release (release show prints "Next: Release <#>"): nothing to propose, it says where each item stands
  items release add <#n>   # dev thread: put an item that passed before the rolling release into it (release show lists them); already live: items flag <#n> live <build>
  items release show | withdraw <batch #> ["<why>"]
  items release hand <batch #> --helper <thread id>   # #84: hand the approved, cut batch to its release helper (a background child); only it may deploy it
  items release cut <batch #> [--at <dev commit, default HEAD>] [--push no] [--stage <item #>=dev|me|everyone,...]   # #69: release branch release/b<#>-<id> from the dev branch at one commit, only the batch's flags on; deploy from it
  items release fix <batch #> --at <sha> ["<what the fix is>"]   # #117: after a fix committed and pushed on the batch's release branch: the batch releases that commit (on the branch, on top of the recorded one); logged on the batch
  items release cleanup <batch #>   # after the deploy: the shipped flags to remove from the dev branch in one cleanup commit
  items proof <#n> code|e2e|live "<what was proved>" [--result "<command and its output>"] [--build <sha>] [--image <file>]...   # #214: what you proved, on the item's Testing section: code tests you ran; e2e: you drove the preview (a screenshot or more); live: your check after the release
  items kind <#n> ui|plumbing   # #91: ui (default) passes by Rigo's test card; plumbing (guards, wakes, rules, hub logic) by your check + the auditor
  items verify <#n> "<what was checked>" --result "<command and its output>" --build <sha>   # #91, dev thread, plumbing only: record the agent check, which passes the item; the auditor looks afterwards and can send it back
  items flag <#n> none "<why: schema change, shared refactor>" | flagged | on | live <build> | reverted <revert commit sha> | merged-again | name <flag> [--why "<why>" --rec Allow|Decline]   # #69 (on: put it behind its flag; live: it already went out at <build>): name an item that can't sit behind a flag (it blocks every batch until it passes or is reverted)
  items deploy start ["<first step>"] [--batch <#>] | step "<what just happened>" | done "<what went out>" [--later <machine>]... [--pr <url>] [--server-skip "<why>"] | failed "<why>"   # fleet: done refuses while the hub's server build lacks the release's apps/server or packages changes
  items deploy wait "<why it's critical>" --item <#n>   # critical change: holds for Rigo's go-ahead (red on his phone)
  items deploy rollback "<what didn't come up; what you put back>"   # app didn't come up: ends the deploy, tells Rigo
  items remove <#n>
  items move <new chat's thread id> [--yes]   |   items move --undo   # this repo's items, releases and history to its new chat on any machine. Without --yes it only shows what would move. Run it from the chat that has the items; undo from the new chat, until something new is written there`;
  // `--fix` (#85, items brief) and `--signin` (items test) take no value: drop them before the
  // --name value pairs are read.
  const fix = (allArgs ?? []).includes("--fix");
  const signin = (allArgs ?? []).includes("--signin");
  // `--nudge` (items note from another chat) takes no value either.
  const nudge = sub === "note" && (allArgs ?? []).includes("--nudge");
  // `--yes` and `--undo` (items move) take no value either.
  const yes = sub === "move" && (allArgs ?? []).includes("--yes");
  const undo = sub === "move" && (allArgs ?? []).includes("--undo");
  allArgs = (allArgs ?? []).filter(
    (arg) =>
      arg !== "--fix" &&
      arg !== "--signin" &&
      !(sub === "note" && arg === "--nudge") &&
      !(sub === "move" && (arg === "--yes" || arg === "--undo")),
  );
  const options = flags(allArgs ?? []);
  const positional = [];
  for (let index = 0; index < (allArgs ?? []).length; index += 1) {
    if (allArgs[index].startsWith("--")) index += 1;
    else positional.push(allArgs[index]);
  }
  const chat = options.chat || thisThread();
  if (!THREAD_ID.test(chat)) fail("--chat needs a chat's thread id.");
  const path = `/fleet/workitems/${encodeURIComponent(chat)}`;
  // #67: the chat making the change (this one, or --as), so the item's log says which chat did it.
  const actor = options.as || process.env.T3CODE_THREAD_ID || undefined;
  if (actor && !THREAD_ID.test(actor)) fail("--as needs a chat's thread id.");
  // #86: a chat acts only as itself; --chat still names whose items it writes to.
  const own = process.env.T3CODE_THREAD_ID;
  if (own && options.as && options.as !== own)
    fail(
      `--as names another chat (${options.as}); this chat is ${own}. A chat acts only as itself: drop --as (use --chat <dev thread> to write to its items).`,
    );

  if (!sub || sub === "show") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const list = answer.body.items ?? [];
    const general = answer.body.asks ?? null;
    const findings = answer.body.findings ?? [];
    for (const line of findingLines(findings)) console.log(line);
    if (list.length === 0 && !general) return console.log("No Work Items in this chat yet.");
    console.log(MODE_BANNERS[answer.body.mode] ?? MODE_BANNERS.handson);
    for (const line of agentAsksLines(general)) console.log(line);
    const deploys = answer.body.deploys ?? [];
    const queued = deploys.find((entry) => entry.status === "queued");
    const deploy = deploys.filter((entry) => entry !== queued).at(-1);
    if (deploy?.status === "requested")
      console.log(
        `DEPLOY ASKED FOR (${deploy.urgency === "now" ? "now: pause at a safe point" : "when free"}): run \`items deploy start\`, the release steps with \`items deploy step\`, then \`items deploy done\`.`,
      );
    else if (deploy?.status === "running")
      console.log(`Deploy #${deploy.number} running: ${deploy.steps.at(-1)?.text ?? "started"}`);
    else if (deploy)
      console.log(`Last deploy #${deploy.number}: ${deploy.status} ${deploy.finishedAt ?? ""}`);
    if (queued)
      console.log(
        `Deploy #${queued.number} goes next: Rigo queued it. Don't start it; the hub tells you when the running one ends.`,
      );
    for (const batch of (answer.body.batches ?? []).filter((b) =>
      ["proposed", "approved"].includes(b.status),
    ))
      console.log(`Release ${batchLine(batch)}`);
    const order = ["agent", "added", "sorted", "test", "waiting", "parked", "done"];
    for (const status of order) {
      const group = list.filter((item) => item.status === status && !item.stashed);
      if (group.length === 0) continue;
      console.log(`\n${status}`);
      for (const item of group) {
        const marks = [
          item.summary?.hold ? `${item.status}: ${item.summary.hold}` : "",
          item.status === "test" && item.summary?.move === "agent"
            ? "nothing open for Rigo: post a check or move it"
            : "",
          item.summary?.blocked ? `RAISED TO RIGO (${item.summary.blocked})` : "",
          item.summary?.withDev
            ? `${item.summary.withDev} HELPER QUESTION(S) WITH YOU: answer or escalate`
            : "",
          item.progress ? `progress ${item.progress.stage} ${item.progress.at.slice(11, 16)}Z` : "",
          item.pinned ? "pinned" : "",
          item.helper ? `helper chat ${item.helper.thread}` : "",
          // #98: helpers sharing the item, each with its part.
          (item.helpers ?? []).length > 1
            ? `shared by ${item.helpers.map((h) => `${h.thread}${h.part ? ` (${h.part})` : ""}`).join(", ")}`
            : "",
          item.urgent ? "urgent" : "",
          item.milestone
            ? `${item.milestone.label ?? "milestone"} of charter #${item.milestone.charter.number}`
            : "",
          flagMark(item),
          hasPlan(item) ? "PLANNED: autonomous run (items plan <#n> off to drop it)" : "",
          item.kind === "plumbing" ? `plumbing${auditMark(item)}` : "",
          item.reverted ? "merge reverted from the dev branch" : "",
          item.summary.toTest ? `${item.summary.toTest} to test` : "",
          item.summary.failed ? `${item.summary.failed} failed` : "",
          item.summary.questions ? `${item.summary.questions} open question(s)` : "",
        ].filter(Boolean);
        console.log(
          `  #${item.number} ${item.type}: ${item.title}${marks.length ? `  (${marks.join(", ")})` : ""}`,
        );
        if (item.unread?.length)
          console.log(
            `      ${answer.body.mode === "later" ? (item.handedAt ? "HANDED OVER: " : "SAVED FOR LATER (not yet): ") : "NEW FROM RIGO: "}${item.unread.join("; ")}`,
          );
        if (item.details) console.log(`      ${item.details.split("\n").join("\n      ")}`);
        const box = item.forYou;
        if (box?.next)
          console.log(
            `      for you${box.stale ? " (STALE: Rigo wrote since; set it again)" : ""}: ${box.next}`,
          );
        else if (box?.missing)
          console.log(`      for you: NOT SET (items foryou ${item.number} --next "…")`);
        for (const card of item.comments.filter((c) => c.kind === "review"))
          console.log(
            `      ${card.review} to mark ${card.id.slice(0, 8)} (${card.doneAt ? `done${card.doneReason ? `: ${card.doneReason}` : ""}` : "in the review queue"}): ${card.text}`,
          );
        for (const card of item.comments.filter((c) => c.kind === "test")) {
          const result = item.comments.findLast((c) => c.kind === "result" && c.testId === card.id);
          const state = card.withdrawnAt ? "withdrawn" : (result?.outcome ?? "not tested");
          console.log(`      test card ${card.id.slice(0, 8)} (${state}): ${card.text}`);
        }
        if (item.check)
          console.log(
            `      agent check at ${item.check.build}: ${item.check.what}${item.check.audit ? ` (auditor ${item.check.audit.outcome}: ${item.check.audit.text})` : auditPending(item)}`,
          );
        // #75: Rigo's decisions are the record: read them before acting on the item.
        for (const entry of item.comments.filter((c) => c.kind === "decided"))
          console.log(
            `      DECIDED ${entry.at.slice(0, 10)}: ${entry.text}${entry.source ? ` (${entry.source})` : ""}`,
          );
        for (const card of item.comments.filter(
          (c) => c.kind === "question" && !c.answer && !c.withdrawnAt,
        ))
          console.log(
            `      ${card.routed && !card.escalatedAt ? "HELPER QUESTION (with you: answer or escalate)" : "open question"} ${shortQuestionId(item, card.id)}: ${card.text}${card.options?.length ? `  [${card.options.join(" | ")}]` : ""}`,
          );
        if (
          item.blocked &&
          !item.blocked.answeredAt &&
          item.blocked.routed &&
          !item.blocked.escalatedAt
        )
          console.log(
            `      HELPER QUESTION (raised; with you: unblock with your answer, or escalate ${item.number} block): ${item.blocked.text}`,
          );
        for (const comment of item.comments.filter((c) => c.kind !== "test").slice(-3)) {
          const what = comment.kind === "result" ? `${comment.outcome}` : comment.kind;
          console.log(
            `      [${comment.by} ${what}] ${comment.text ?? ""}${comment.answer ? ` -> ${comment.answer.text}` : ""}`,
          );
        }
      }
    }
    const stashed = list.filter((item) => item.stashed).length;
    if (stashed) console.log(`\n(${stashed} stashed; leave those alone)`);
    return;
  }

  const ref = positional[0];
  if (sub === "release") {
    const action = positional[0] ?? "show";
    if (action === "show") {
      const answer = await call(`${path}?reader=agent`);
      if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
      const batches = answer.body.batches ?? [];
      for (const line of nextReleaseLines(answer.body.nextRelease)) console.log(line);
      if (batches.length === 0) return say("No release batches in this chat yet.");
      for (const batch of batches.slice(-8)) say(batchLine(batch));
      return;
    }
    if (action === "fix") {
      // A fix on the release branch (e.g. a Mac-only build break) moves the batch's release
      // commit, so the release scripts deploy it; the batch's log keeps the move.
      const answer = await call(`${path}?reader=agent`);
      if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
      const wanted = String(positional[1] ?? "").replace(/^#/, "");
      const batch = (answer.body.batches ?? []).find(
        (b) => String(b.number) === wanted || b.id === wanted,
      );
      if (!batch) fail(`No release batch ${wanted} in this chat.\n${usage}`);
      if (!batch.release)
        fail(
          `Batch #${batch.number} has no release branch yet: items release cut ${batch.number}.`,
        );
      if (!options.at) fail(`Name the fix commit: items release fix ${batch.number} --at <sha>.`);
      const { branch, commit: recorded } = batch.release;
      // Fail closed: without origin's copy of the release branch, nothing proves the fix is pushed.
      try {
        NodeChildProcess.execFileSync(
          "git",
          ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`],
          { cwd: process.cwd(), stdio: "ignore" },
        );
      } catch {
        fail(
          `Not recorded: couldn't fetch ${branch} from origin. Push the release branch first (git push origin ${branch}), then run this again.`,
        );
      }
      let commit;
      try {
        commit = checkReleaseFix({ cwd: process.cwd(), branch, recorded, at: String(options.at) });
      } catch (error) {
        fail(`Not recorded: ${error.message}`);
      }
      const recordedFix = await call(path, {
        method: "POST",
        body: JSON.stringify({
          op: "release-fix",
          batch: batch.id,
          branch,
          commit,
          previous: recorded,
          ...(positional.length > 2 ? { reason: positional.slice(2).join(" ") } : {}),
          by: "agent",
          actor,
        }),
      });
      if (recordedFix.status !== 200)
        fail(`The hub didn't record the fix: ${recordedFix.body?.error ?? recordedFix.status}`);
      say(
        `Batch #${batch.number}: ${branch} now releases ${commit.slice(0, 10)} (was ${recorded.slice(0, 10)}); logged on the batch. Merge the fix back into the dev branch too.`,
      );
      return;
    }
    if (action === "cut" || action === "cleanup") {
      const answer = await call(`${path}?reader=agent`);
      if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
      const wanted = String(positional[1] ?? "").replace(/^#/, "");
      const batch = (answer.body.batches ?? []).find(
        (b) => String(b.number) === wanted || b.id === wanted,
      );
      if (!batch) fail(`No release batch ${wanted} in this chat.\n${usage}`);
      const cwd = process.cwd();
      if (action === "cleanup") {
        const names = batch.release?.flags ?? batchFlags(answer.body.items, batch.items);
        let fileText = null;
        try {
          fileText = NodeFS.readFileSync(NodePath.join(cwd, FLAGS_FILE), "utf8");
        } catch {}
        const left = fileText === null ? names : shippedFlags(fileText, names);
        // Flags a staged cut left at dev or me aren't released yet: they stay, gates and all.
        const kept = Object.entries(batch.release?.stages ?? {}).filter(
          ([, stage]) => stage !== "everyone",
        );
        if (kept.length)
          say(
            `Kept (shipped at a staged rollout, not released): ${kept.map(([name, stage]) => `${name} at ${stage}`).join(", ")}. A later batch turns them on.`,
          );
        if (left.length === 0)
          return say(`Batch #${batch.number}: no shipped flags left to remove here.`);
        say(
          `Batch #${batch.number} shipped these flags; remove them on the dev branch in ONE cleanup commit ("Remove flags shipped in batch #${batch.number}"):`,
        );
        for (const name of left) {
          say(
            `  ${name}: its ${FLAGS_FILE} entry, and every gate on it (the code keeps the on path):`,
          );
          let hits = "";
          try {
            hits = NodeChildProcess.execFileSync(
              "git",
              ["grep", "-n", "-F", name, "--", ".", `:!${FLAGS_FILE}`],
              { cwd, encoding: "utf8" },
            );
          } catch {}
          for (const line of hits.split("\n").filter(Boolean)) say(`    ${line}`);
        }
        say(
          "First merge the release branch back into the dev branch (with any fix made on it), so the two don't drift.",
        );
        return;
      }
      if (batch.status !== "approved")
        fail(
          `Batch #${batch.number} is ${batch.status}; cut a release branch only for one Rigo approved.`,
        );
      if (batch.release)
        fail(
          `Batch #${batch.number} already has release branch ${batch.release.branch} at ${batch.release.commit}. Deploy from a checkout of it.`,
        );
      // The cut commit, resolved once: the checks below may fetch and move a ref like origin/<dev>.
      let base;
      try {
        base = resolveCutBase(cwd, options.at || "HEAD");
      } catch (error) {
        fail(`Not cut: ${error.message}`);
      }
      let riders = ridersNotLive(
        unbatchedUnflagged(answer.body.items, batch),
        answer.body,
        base,
        gitIsAncestor(cwd),
      );
      // Only those the cut commit holds count.
      if (riders.length) {
        riders = ridersAtCommit(riders, base, gitIsAncestor(cwd)).map(({ item, why }) => ({
          ...item,
          title: `${item.title} (${why})`,
        }));
      }
      if (riders.length)
        await bounce(
          `Not cut: the dev branch carries work with no release flag that isn't in batch #${batch.number}, so it would ship live without Rigo's approval: ${riders.map((item) => `#${item.number} ${item.title}`).join("; ")}. ${batch.rolling ? "Cut at the commit before it merged (--at <commit>)" : "Propose a batch that includes it (items release propose)"}, or revert its merge from the dev branch (then: items flag <n> reverted <revert commit sha>).`,
        );
      const blocked = (answer.body.items ?? []).filter(
        (item) => batch.items.includes(item.number) && (item.flagged === false || item.unflaggable),
      );
      const names = batchFlags(answer.body.items, batch.items);
      // An item still naming a flag an earlier release shipped and removed would ship its
      // follow-up dark; refuse until it names the flag its work is behind now.
      let baseFlags = null;
      try {
        baseFlags = NodeChildProcess.execFileSync("git", ["show", `${base}:${FLAGS_FILE}`], {
          cwd,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {}
      const unnamed =
        baseFlags === null ? [] : batchFlagsMissing(answer.body.items, batch.items, baseFlags);
      if (unnamed.length)
        fail(
          `Not cut: ${FLAGS_FILE} at ${base.slice(0, 10)} has no flag ${unnamed.map((entry) => `${entry.name} (#${entry.number})`).join(", ")}, so the release would switch nothing on for ${unnamed.length === 1 ? "it" : "them"}. If its work is behind another flag (a follow-up after its first flag shipped), record that flag: ${unnamed.map((entry) => `items flag ${entry.number} name <flag>`).join("; ")}; then cut again.`,
        );
      // Staged rollout: each item ships at the stage Rigo approved on its card (or
      // --stage <item #>=dev|me|everyone), else everyone.
      let overrides = {};
      if (options.stage !== undefined) {
        try {
          overrides = parseStages(options.stage);
        } catch (error) {
          fail(error.message);
        }
        const outside = Object.keys(overrides)
          .map(Number)
          .filter((n) => !batch.items.includes(n));
        if (outside.length)
          fail(
            `--stage names ${outside.map((n) => `#${n}`).join(", ")}, not in batch #${batch.number}.`,
          );
      }
      const plan = batchStagePlan(
        answer.body.items,
        batch.items,
        overrides,
        flagStagesAt(cwd, base),
        answer.body.batches,
        { readStage: gitStageReader(cwd) },
      );
      const { stages } = plan;
      // Batch numbers are per chat; the id keeps two chats on one repo apart.
      const branch = `release/b${batch.number}-${String(batch.id)
        .replace(/[^\w-]/g, "")
        .slice(-6)}`;
      let cut;
      try {
        cut = cutReleaseBranch({
          cwd,
          base,
          branch,
          names,
          message: `${releaseWords(oneRelease, `Release batch #${batch.number}`)}: flags on for ${batch.items.map((n) => `#${n}`).join(", ")}\n\n${batch.summary}\n${
            Object.entries(stages).some(([, stage]) => stage !== "everyone")
              ? `\nStaged: ${Object.entries(stages)
                  .filter(([, stage]) => stage !== "everyone")
                  .map(([name, stage]) => `${name} at ${stage}`)
                  .join(", ")}\n`
              : ""
          }`,
          tmpIndex: NodePath.join(NodeOS.tmpdir(), `release-cut-${process.pid}.index`),
          stages,
        });
      } catch (error) {
        fail(`Couldn't cut ${branch}: ${String(error?.stderr || error?.message || error).trim()}`);
      }
      if (options.push !== "no") {
        try {
          NodeChildProcess.execFileSync(
            "git",
            ["push", "origin", `${branch}:refs/heads/${branch}`],
            { cwd, stdio: "inherit" },
          );
        } catch {
          fail(
            `Cut ${branch} at ${cut.commit} locally, but the push failed. Push it, then run this again with the hub record (the branch exists, so delete it locally first).`,
          );
        }
      }
      const recorded = await call(path, {
        method: "POST",
        body: JSON.stringify({
          op: "release-cut",
          batch: batch.id,
          branch,
          commit: cut.commit,
          from: cut.from,
          flags: names.filter((n) => !cut.missing.includes(n) && stages[n] === "everyone"),
          stages,
          by: "agent",
          actor,
        }),
      });
      if (recorded.status !== 200)
        fail(
          `Cut ${branch} at ${cut.commit}, but the hub didn't record it: ${recorded.body?.error ?? recorded.status}`,
        );
      say(`Cut ${branch} at ${cut.commit} from the dev branch at ${cut.from}.`);
      if (cut.noFile)
        say(
          `This repo has no ${FLAGS_FILE}: nothing was switched; gate its flags the repo's own way.`,
        );
      else
        say(
          `Flags on: ${cut.on.join(", ") || "none changed"}${cut.missing.length ? ` · NOT IN ${FLAGS_FILE} (ungated in the code?): ${cut.missing.join(", ")}` : ""}`,
        );
      for (const conflict of plan.conflicts)
        say(
          `Items sharing flag ${conflict.name} disagree (${[
            ...conflict.items.map((entry) => `#${entry.number} ${entry.stage}`),
            ...(conflict.leftOut ?? []).map(
              (entry) => `#${entry.number} ${entry.stage} (not in this batch: ${entry.why})`,
            ),
          ].join(
            "; ",
          )}): it ships at ${conflict.stage}, the most restrictive stage. Approve one stage for all of them, or --stage, to change it.`,
        );
      const held = Object.entries(stages).filter(([, stage]) => stage !== "everyone");
      if (held.length)
        say(
          `Ships at a staged rollout (not on for everyone): ${held.map(([name, stage]) => `${name} at ${stage}${stage === "dev" ? " (dark on live)" : " (the hub owner only)"}`).join(", ")}`,
        );
      if (blocked.length)
        say(`Ship as is (no flag): ${blocked.map((item) => `#${item.number}`).join(", ")}`);
      say(
        `Deploy from a checkout of it (git worktree add <path> ${branch}), with --batch ${batch.id}; the release scripts refuse any other commit. A fix found during the release goes on ${branch} and is merged back into the dev branch.`,
      );
      return;
    }
    if (action === "add") {
      const added = await call(path, {
        method: "POST",
        body: JSON.stringify({
          op: "release-add",
          item: Number(String(positional[1] ?? "").replace(/^#/, "")),
          by: "agent",
          actor,
        }),
      });
      if (added.status !== 200) fail(added.body?.error ?? `The hub answered ${added.status}.`);
      return console.log(
        `#${String(positional[1]).replace(/^#/, "")} is in the next release; it ships when Rigo presses Deploy.`,
      );
    }
    const body =
      action === "propose"
        ? {
            op: "release-propose",
            items: String(options.items ?? "")
              .split(/[\s,]+/)
              .filter(Boolean),
            summary: positional.slice(1).join(" "),
          }
        : action === "hand"
          ? {
              op: "release-hand",
              batch: String(positional[1] ?? "").replace(/^#/, ""),
              helper: options.helper,
            }
          : action === "withdraw"
            ? {
                op: "release-withdraw",
                batch: String(positional[1] ?? "").replace(/^#/, ""),
                reason: positional.slice(2).join(" ") || undefined,
              }
            : fail(usage);
    const answer = await call(path, {
      method: "POST",
      body: JSON.stringify({ ...body, by: "agent", actor }),
    });
    if (answer.status !== 200)
      fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}\n${usage}`);
    if (action === "withdraw") return say("Batch withdrawn.");
    if (action === "hand")
      return say(
        `Batch handed to release helper ${options.helper}. Brief it with: node ~/.claude/skills/dev-desk/desk.mjs items brief release ${positional[1]} --chat ${chat}, and start it as a background child; the hub tells you when it's live.`,
      );
    // One rolling release: nothing to propose; the hub says where each item stands.
    if (answer.body?.message) return console.log(answer.body.message);
    const after = await call(path);
    const batch = (after.body?.batches ?? []).findLast((b) => b.status === "proposed");
    say(
      batch
        ? `Proposed ${batchLine(batch)}\nTell Rigo it's waiting for his Approve on the chat's Deploys view. Don't start the deploy until it's approved.`
        : "Proposed.",
    );
    return;
  }
  if (sub === "deploy") {
    const action = positional[0];
    const text = positional.slice(1).join(" ") || undefined;
    const ops = {
      start: "deploy-start",
      step: "deploy-step",
      wait: "deploy-wait",
      rollback: "deploy-rollback",
      done: "deploy-done",
      failed: "deploy-failed",
    };
    if (!ops[action]) fail(usage);
    // A fleet release isn't live until the machines' server program has the release's server code.
    let serverNote = "";
    if (action === "done" && options["server-skip"]) {
      serverNote = ` (server build skipped: ${options["server-skip"]})`;
    } else if (action === "done") {
      // Checked against the bound batch's recorded release commit, failing closed (see
      // deployDoneServerGap): a lookup that fails never stands in for "no build needed".
      let state;
      try {
        const response = await fetch(`${hubUrl()}${path}?reader=agent`, {
          headers: chatHeaders(),
          signal: AbortSignal.timeout(20_000),
        });
        const raw = await response.text();
        let body = null;
        try {
          body = JSON.parse(raw);
        } catch {
          state = { error: `unreadable answer, status ${response.status}` };
        }
        state ??= { status: response.status, body };
      } catch (error) {
        state = { error: error.cause?.code ?? error.message };
      }
      let root = "";
      try {
        root = NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
      } catch {}
      const gap = await deployDoneServerGap({
        state,
        root,
        readBuilt: () => hubServerCommit(hubUrl()),
      });
      if (gap)
        fail(`${gap}\nThen run deploy done again, or record why not: --server-skip "<why>".`);
    }
    const prs = (allArgs ?? []).flatMap((arg, index) =>
      allArgs[index - 1] === "--pr" ? [arg] : [],
    );
    // Machines whose chat is busy: they install after the release is done.
    const later = (allArgs ?? []).flatMap((arg, index) =>
      allArgs[index - 1] === "--later" ? [arg] : [],
    );
    const item = options.item ? Number(options.item.replace(/^#/, "")) : undefined;
    // Which unflagged merges each cut batch's release commit holds, checked in git here: the hub
    // can't see git, and blocks the start on any it can't tell.
    let mergeChecks;
    if (action === "start") {
      const before = await call(path);
      if (before.status === 200) {
        const root = (() => {
          try {
            return NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
            }).trim();
          } catch {
            return "";
          }
        })();
        mergeChecks = releaseMergeChecks(before.body, root ? gitIsAncestor(root) : () => null);
      }
    }
    const answer = await call(path, {
      method: "POST",
      body: JSON.stringify({
        mergeChecks,
        op: ops[action],
        text: text && serverNote ? text + serverNote : text,
        prs,
        ...(later.length ? { later } : {}),
        item,
        batch: options.batch?.replace(/^#/, ""),
        by: "agent",
        actor,
      }),
    });
    if (answer.status !== 200)
      fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}\n${usage}`);
    return say(`deploy ${action} recorded.`);
  }
  if (sub === "charter" || sub === "skeptic") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const items = answer.body.items ?? [];
    const item = items.find(
      (entry) => entry.id === ref || `#${entry.number}` === ref || String(entry.number) === ref,
    );
    if (sub === "charter" && !item) {
      const feature = positional.join(" ").trim();
      if (!feature) fail(usage);
      return say(charterPrompt(feature, { chat }));
    }
    if (!item) fail(`No item ${ref} in this chat.\n${usage}`);
    const charterOf = (entry) =>
      items.find(
        (c) =>
          isCharter(c) && new RegExp(`Charter: #${c.number}\\b`).test(String(entry.details ?? "")),
      ) ?? null;
    if (sub === "skeptic") {
      const charter = isCharter(item) ? item : charterOf(item);
      return say(
        skepticBrief(item, {
          chat,
          charter,
          milestones: charter ? milestonesOf(charter, items) : [],
        }),
      );
    }
    if (!isCharter(item)) fail(`#${item.number} is not a charter.`);
    if (positional[1] === "status") {
      // Agent time from the hub's run history.
      const times = await call(`${path}?charterTime=${item.number}`);
      const runTimes =
        times.status === 200
          ? { agentMs: times.body?.agentMs ?? {} }
          : { runTimeError: times.body?.error ?? `the hub answered ${times.status}` };
      return say(charterStatus(item, milestonesOf(item, items), runTimes));
    }
    if (positional[1] === "add") {
      // A scope add lands as a proposed line in the plan; Rigo accepts, moves or drops it.
      const what = positional.slice(2).join(" ").trim();
      if (!what || !/^M\d+$/.test(options.to ?? ""))
        fail(`items charter <#n> add "<what>" --to M<n> --effect "<schedule effect>"\n${usage}`);
      const line = scopeAddLine(what, { to: options.to, effect: options.effect });
      // The question and the plan line land together or not at all: ask first, and take the
      // question back if the line can't be saved.
      const question = scopeAddQuestion(item, what, {
        to: options.to,
        effect: options.effect,
        rec: options.rec,
        background: options.background ? backgroundLines(options.background) : null,
      });
      const asked = await call(path, {
        method: "POST",
        body: JSON.stringify({ ...question, by: "agent", actor }),
      });
      if (asked.status !== 200)
        fail(`Nothing was added: ${asked.body?.error ?? `the hub answered ${asked.status}`}.`);
      const added = await call(path, {
        method: "POST",
        body: JSON.stringify({
          op: "update",
          item: ref,
          details: withScopeAdd(item.details, line),
          by: "agent",
          actor,
        }),
      });
      if (added.status !== 200) {
        const askedId = asked.body?.comment?.id;
        const undone = askedId
          ? await call(path, {
              method: "POST",
              body: JSON.stringify({
                op: "withdraw-question",
                item: ref,
                question: askedId,
                reason: "the plan line couldn't be saved",
                by: "agent",
                actor,
              }),
            })
          : null;
        fail(
          `Nothing was added: ${added.body?.error ?? `the hub answered ${added.status}`}.${undone?.status === 200 ? " The question was taken back." : ` Take the question back with items unask ${item.number} ${askedId ?? "<id>"}.`}`,
        );
      }
      return say(`Proposed on charter #${item.number}'s plan: ${line}`);
    }
    if (positional[1] === "off") {
      const off = await call(path, {
        method: "POST",
        body: JSON.stringify({
          op: "update",
          item: ref,
          details: dropCharter(item.details),
          by: "agent",
          actor: options.as || process.env.T3CODE_THREAD_ID || undefined,
        }),
      });
      if (off.status !== 200) fail(off.body?.error ?? `The hub answered ${off.status}.`);
      return say(`Charter #${item.number} is off; its milestones stay as normal Work Items.`);
    }
    fail(usage);
  }
  if (sub === "evaluate") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const item = (answer.body.items ?? []).find(
      (entry) => entry.id === ref || `#${entry.number}` === ref || String(entry.number) === ref,
    );
    if (!item) fail(`No item ${ref} in this chat.\n${usage}`);
    if (!hasPlan(item))
      fail(
        `#${item.number} has no plan, so there is nothing to evaluate against: items plan ${item.number} first.`,
      );
    return say(
      evaluatorBrief(item, {
        chat,
        build: options.build,
        worktree: options.worktree,
        dev: options.dev,
      }),
    );
  }
  if (sub === "plan") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const item = (answer.body.items ?? []).find(
      (entry) => entry.id === ref || `#${entry.number}` === ref || String(entry.number) === ref,
    );
    if (!item) fail(`No item ${ref} in this chat.\n${usage}`);
    if (positional[1] !== "off") return say(planPrompt(item, { chat }));
    // The way back out: drop the plan, keep Rigo's text; the next brief is the usual one.
    if (!hasPlan(item))
      return say(`#${item.number} has no plan: its brief is already the usual one.`);
    const off = await call(path, {
      method: "POST",
      body: JSON.stringify({
        op: "update",
        item: ref,
        details: withoutPlan(item.details),
        by: "agent",
        actor: options.as || process.env.T3CODE_THREAD_ID || undefined,
      }),
    });
    if (off.status !== 200) fail(off.body?.error ?? `The hub answered ${off.status}.`);
    return say(
      `Plan off for #${item.number}: its details are back to Rigo's text and the next brief is the usual one.${item.helper ? ` A helper is on it (${item.helper.thread}): send it the new brief (items brief ${item.number} …) so it stops working the plan.` : ""}`,
    );
  }
  if (sub === "brief") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    if (ref === "release") {
      // #84: the release helper's brief for one approved, cut batch.
      const wanted = String(positional[1] ?? "").replace(/^#/, "");
      const batch = (answer.body.batches ?? []).find(
        (b) => String(b.number) === wanted || b.id === wanted,
      );
      if (!batch) fail(`No release batch ${wanted} in this chat.\n${usage}`);
      if (batch.status !== "approved")
        fail(
          `Batch #${batch.number} is ${batch.status}; brief a release helper only for an approved one.`,
        );
      if (!batch.release)
        fail(
          `Cut batch #${batch.number}'s release branch first: items release cut ${batch.number}.`,
        );
      let steps = null;
      for (const name of ["AGENTS.md", "CLAUDE.md"]) {
        try {
          steps ??= releaseStepsFrom(
            NodeFS.readFileSync(NodePath.join(process.cwd(), name), "utf8"),
          );
        } catch {}
      }
      say(
        releaseBrief(batch, {
          chat,
          steps,
          worktree: options.worktree,
          goAhead: answeredGoAhead(answer.body, batch),
        }),
      );
      if (!batch.releaseHelper)
        say(
          `\n(Not handed over yet: once the helper's chat exists, run items release hand ${batch.number} --helper <its thread id>; the guard lets only that chat release this batch.)`,
        );
      return;
    }
    const item = (answer.body.items ?? []).find(
      (entry) => entry.id === ref || `#${entry.number}` === ref || String(entry.number) === ref,
    );
    if (!item) fail(`No item ${ref} in this chat.\n${usage}`);
    say(
      helperBrief(item, {
        chat,
        worktree: options.worktree,
        branch: options.branch,
        dev: options.dev,
        fix,
        flagShipped: flagShippedOf(item, answer.body),
      }),
    );
    if (fix && !item.comments.some((c) => c.kind === "result" && c.outcome === "fail"))
      say("\n(No failed check on this item: this is the usual brief.)");
    return;
  }
  // A Needs you ask's type (the hub's default when --type is left out), why and recommendation.
  const needOptions = (type) => ({
    type: options.type || type,
    ...(options.why ? { why: options.why } : {}),
    ...(options.rec ? { rec: options.rec } : {}),
    ...(options.changes ? { changes: options.changes } : {}),
    ...(options.steps ? { steps: stepList(options.steps) } : {}),
    ...(options["agent-cant"] ? { agentCant: options["agent-cant"] } : {}),
    ...context(),
  });
  // What the waiting block says around the ask: up to three lines of background, and the minutes.
  const context = () => ({
    ...(options.background ? { background: backgroundLines(options.background) } : {}),
    ...(options.minutes ? { minutes: options.minutes } : {}),
  });
  const bodies = {
    add: () => ({
      op: "create",
      type: positional[0],
      title: positional.slice(1).join(" "),
      details: options.details,
      // A Front-end chat's item waits as Rigo's Allow ask: it shows what happened so far.
      ...context(),
      area: options.area,
      link: options.link,
    }),
    status: () => ({
      op: "status",
      item: ref,
      status: positional[1],
      reason: positional.slice(2).join(" ") || undefined,
    }),
    update: () => {
      const body = { op: "update", item: ref };
      for (const key of ["title", "type", "details", "link", "area"])
        if (key in options) body[key] = options[key];
      return body;
    },
    note: () => ({
      op: "comment",
      item: ref,
      kind: "note",
      text: positional.slice(1).join(" "),
      ...(nudge ? { nudge: true } : {}),
    }),
    kind: () => ({ op: "kind", item: ref, kind: positional[1] }),
    verify: () => ({
      op: "verify",
      item: ref,
      text: positional.slice(1).join(" "),
      result: options.result,
      build: options.build,
    }),
    test: () =>
      options.replace
        ? {
            op: "replace-test",
            item: ref,
            test: options.replace,
            text: positional[1],
            pass: options.pass,
            ...(options.judge ? { judge: options.judge } : {}),
            ...(options["cant-show"] ? { cantShow: options["cant-show"] } : {}),
            ...(options.where ? { where: options.where } : {}),
            ...(options.build ? { build: options.build } : {}),
            ...(options.preview ? { preview: options.preview } : {}),
            ...(options.changes ? { changes: options.changes } : {}),
            ...context(),
          }
        : {
            op: "comment",
            item: ref,
            kind: "test",
            text: positional[1],
            pass: options.pass,
            build: options.build,
            preview: options.preview,
            ...(options.judge ? { judge: options.judge } : {}),
            ...(options["cant-show"] ? { cantShow: options["cant-show"] } : {}),
            ...(options.where ? { where: options.where } : {}),
            ...(options.changes ? { changes: options.changes } : {}),
            ...context(),
          },
    // a mockup or sheet for Rigo to mark waits in his review queue, not Needs you.
    review: () => ({
      op: "comment",
      item: ref,
      kind: "review",
      review: positional[1],
      text: positional.slice(2).join(" "),
      link: options.link,
      ...(options.where ? { where: options.where } : {}),
      ...(options.changes ? { changes: options.changes } : {}),
      ...context(),
    }),
    "review-done": () => ({
      op: "review-done",
      item: ref,
      review: positional[1],
      reason: positional.slice(2).join(" ") || undefined,
    }),
    withdraw: () => ({
      op: "withdraw-test",
      item: ref,
      test: positional[1],
      reason: positional.slice(2).join(" ") || undefined,
    }),
    "ask-general": () => ({
      op: "ask-general",
      text: positional[0],
      options: positional.slice(1),
      ...needOptions("question"),
    }),
    ask: () => ({
      op: "comment",
      item: ref,
      kind: "question",
      text: positional[1],
      options: positional.slice(2),
      ...needOptions("question"),
    }),
    answer: () => ({
      op: "answer",
      item: ref,
      question: positional[1],
      answer: positional.slice(2).join(" "),
    }),
    escalate: () => ({ op: "escalate", item: ref, question: positional[1] }),
    decided: () => ({
      op: "decided",
      item: ref,
      text: positional.slice(1).join(" "),
      ...(options.source ? { source: options.source } : {}),
      ...(options.answers ? { answers: options.answers } : {}),
    }),
    unask: () => ({
      op: "withdraw-question",
      item: ref,
      question: positional[1],
      reason: positional.slice(2).join(" ") || undefined,
    }),
    flag: () => flagBody(ref, positional),
    progress: () => ({
      op: "progress",
      item: ref,
      stage: positional[1],
      text: positional.slice(2).join(" "),
      ...briefLines(options),
    }),
    block: () => ({
      op: "block",
      item: ref,
      kind: positional[1],
      text: positional.slice(2).join(" "),
      options: options.options ? options.options.split("|").map((o) => o.trim()) : undefined,
      where: options.where || undefined,
      ...needOptions("blocking"),
    }),
    unblock: () => ({ op: "block", item: ref, clear: true }),
    reask: () => ({
      op: "reask",
      item: ref,
      entry: positional[1],
      text: positional[2],
      options: positional.slice(3),
      ...needOptions("question"),
    }),
    foryou: () =>
      "clear" in options
        ? { op: "foryou", item: ref, clear: true }
        : {
            op: "foryou",
            item: ref,
            answer: options.answer,
            ...briefLines(options),
          },
    remove: () => ({ op: "remove", item: ref }),
    // built by proofBody (it uploads the pictures first); listed so the sub is known.
    proof: () => null,
  };
  if (sub === "chat-ask-clear") {
    // #54: a question from a reply that was filed on an item, or is settled.
    if (!positional[0])
      fail("Usage: items chat-ask-clear <id>  (the id the end-of-turn check gave)");
    const cleared = await call(path, {
      method: "POST",
      body: JSON.stringify({ op: "chat-ask-clear", chatAsk: positional[0], by: "agent", actor }),
    });
    if (cleared.status !== 200) fail(cleared.body?.error ?? `The hub answered ${cleared.status}.`);
    return console.log("chat-ask-clear done.");
  }
  if (sub === "recheck") return recheckCards(path);
  if (sub === "preview-chat") return previewChat(positional[0], options.preview);
  if (sub === "move") return moveToChat(chat, positional[0], { yes, undo });
  if (!bodies[sub]) fail(usage);
  if (sub === "add" && !["bug", "fix", "feature"].includes(positional[0])) fail(usage);
  // #93: only Rigo marks an item Done; an agent never adds one already done.
  if (sub === "add" && options.status === "done")
    fail("Only Rigo marks an item Done: add it without --status done.");
  const post = (body) =>
    call(path, { method: "POST", body: JSON.stringify({ ...body, by: "agent", actor }) });
  // An op that needs Rigo's OK goes to him as Allow / Decline with the agent's reason and pick.
  const built =
    sub === "test"
      ? await checkedCard(bodies.test(), { path, options, args: allArgs, signin })
      : sub === "proof"
        ? await proofBody(ref, positional, options, allArgs ?? [])
        : bodies[sub]();
  const answer = await post({
    ...built,
    ...(options.why && !("why" in built) ? { why: options.why } : {}),
    ...(options.rec && !("rec" in built) ? { rec: options.rec } : {}),
  });
  if (answer.status !== 200)
    fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}\n${usage}`);
  // #93: an op the dev thread may run only with Rigo's OK waits as an Allow / Decline on his list.
  if (answer.body?.pending)
    return console.log(
      `Asked Rigo: ${answer.body.pending.text} It runs when he taps Allow; you'll hear either way.`,
    );
  if (sub === "test") await confirmCard(built, answer.body?.comment, post);
  const item = answer.body.item;
  if (built.op === "decided")
    for (const line of decidedLines(answer.body, built)) console.log(line);
  if (built.steps && !(answer.body.comment?.steps ?? item?.blocked?.steps))
    console.log("This hub doesn't show steps yet: put what he must do in the question itself.");
  if (sub === "add" && options.status && options.status !== "added") {
    const moved = await post({ op: "status", item: item.id, status: options.status });
    if (moved.status !== 200) fail(moved.body?.error ?? `The hub answered ${moved.status}.`);
  }
  if (item?.general)
    return console.log(
      sub === "ask-general" && !answer.body.comment
        ? `Already open on ${item.title}: not filed twice.`
        : `${sub} done: ${item.title}.`,
    );
  console.log(
    `${sub} done: #${item.number} ${item.title}${sub === "add" && options.status ? ` (${options.status})` : ""}.`,
  );
  if (sub === "verify") console.log(await verifiedLine(item, path, options.build));
}

/**
 * `items proof <#n> code|e2e|live "<what was proved>" [--result "…"] [--build <sha>]
 * [--image <file>]...`: what an agent proved on an item, shown in its Testing section.
 */
async function proofBody(ref, positional, options, args, upload = uploadPicture) {
  const level = positional[1];
  const text = positional.slice(2).join(" ");
  if (!["code", "e2e", "live"].includes(level) || !text)
    fail(
      'Usage: items proof <#n> code|e2e|live "<what was proved>" [--result "<command and its output>"] [--build <sha>] [--image <file>]...',
    );
  const files = args.flatMap((arg, index) =>
    arg === "--image" && args[index + 1] ? [args[index + 1]] : [],
  );
  if (level === "e2e" && files.length === 0)
    fail("An end-to-end proof needs at least one screenshot of the preview: --image <file>.");
  const images = [];
  for (const file of files) images.push(await upload(file));
  return {
    op: "comment",
    item: ref,
    kind: "proof",
    level,
    text,
    images,
    ...(options.result ? { result: options.result } : {}),
    ...(options.build ? { build: options.build } : {}),
  };
}

/** A picture's file on the hub: its id. */
async function uploadPicture(file) {
  const data = NodeFS.readFileSync(file).toString("base64");
  const answer = await call("/fleet/workpages/images", {
    method: "POST",
    body: JSON.stringify({ name: NodePath.basename(file), data }),
  });
  if (answer.status !== 200 || !answer.body?.id)
    fail(
      `The picture didn't upload, so nothing was posted: ${answer.body?.error ?? answer.status}.`,
    );
  return answer.body.id;
}

/** The chat's Work Items, read without marking Rigo's changes as picked up. */
async function readItems(path) {
  const answer = await call(path);
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  return answer.body.items ?? [];
}

/** The card `--replace` names, with the item it is on. */
async function cardToReplace(path, { item: ref, test }) {
  const item = (await readItems(path)).find(
    (entry) => entry.id === ref || String(entry.number) === String(ref ?? "").replace(/^#/, ""),
  );
  const cards = openCards(item ?? { comments: [] }).filter(
    (card) => card.id === test || (test.length >= 4 && card.id.startsWith(test)),
  );
  if (cards.length !== 1) fail(`No one open check ${test} on ${ref} (ids in items show).`);
  return cards[0];
}

/**
 * A test card ready to post: its link opened, every --see text found there and the picture
 * uploaded, or its --unchecked reason. Anything wrong ends here, with nothing posted.
 */
async function checkedCard(body, { path, options, args, signin }) {
  // What a replacement leaves out stands as it was, and is checked again all the same.
  const old = options.replace ? await cardToReplace(path, body) : null;
  const text = body.text ?? old?.text;
  const given = optionValues(args, "--see");
  const see = given.length > 0 || "unchecked" in options ? given : (old?.check?.see ?? []);
  const preview = options.preview ?? old?.preview;
  const where = options.where ?? old?.where;
  const screen = options.screen ?? old?.screen;
  const problem = cardProblem({
    text,
    pass: options.pass ?? old?.pass,
    previews: optionValues(args, "--preview"),
    see,
    unchecked: options.unchecked,
    screen,
    kept: old !== null && body.text === undefined,
  });
  if (problem) fail(problem);
  if (!/^https?:\/\//i.test(preview ?? ""))
    fail("A test card needs the preview it runs on (--preview <the exact screen's url>).");
  if (!(options.build ?? old?.build))
    fail("A test card needs the build it checks (--build <commit sha>).");
  // Where the old link ended says nothing about a new one.
  const landsGiven = options.lands ?? (options.preview ? undefined : old?.check?.lands);
  const lands =
    landsGiven === undefined || "unchecked" in options ? null : landsAddress(landsGiven, preview);
  if (lands?.error) fail(lands.error);
  if (old || !("unchecked" in options)) await requireCardChecks();
  const card = {
    ...body,
    text: signin ? withSignIn(text, where) : text,
    ...(screen ? { screen } : {}),
  };
  if ("unchecked" in options) return { ...card, unchecked: options.unchecked };
  const out = NodePath.join(tempFolder(), "card.png");
  const phone = where === "phone";
  const seen = openAndSee({
    url: preview,
    see,
    phone,
    out,
    lands: lands?.url ?? null,
    screen: Boolean(screen),
    // A card about the left panel itself (Home's Me list) is checked there.
    panel: Boolean(screen),
  });
  if (!seen.ok) fail(`Not posted. ${seen.error}${panelHint(seen.inPanel)}`);
  const images = [];
  for (const picture of seen.pictures) images.push(await uploadPicture(picture));
  return {
    ...card,
    check: { url: preview, see, phone, ...(lands ? { lands: lands.url } : {}) },
    // The same picture twice is one file on the hub.
    images: [...new Set(images)],
  };
}

/** A folder for pictures, gone when this run ends, also when it ends in `fail`. */
function tempFolder() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-card-"));
  process.once("exit", () => NodeFS.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Stops before anything is opened on a hub that would drop a card's check or keep an old picture. */
async function requireCardChecks() {
  const who = await call("/fleet/whoami");
  if (who.status === 200 && who.body?.cardChecks === true) return who.body;
  fail(
    "Not posted: this hub can't keep a card's check and picture yet (a replaced card would keep the old screen's picture). It needs the hub release with test card checks first. Stop here and say so; don't work around it.",
  );
}

/** The hub's answer carries the check and picture just sent; if not, the card comes back off. */
async function confirmCard(sent, comment, post) {
  if (!sent.check) return;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (
    same(comment?.check?.see, sent.check.see) &&
    same(comment.images, sent.images) &&
    comment.check.lands === sent.check.lands &&
    comment.preview === sent.check.url
  )
    return;
  const id = comment?.id ?? sent.test;
  const back = id
    ? await post({
        op: "withdraw-test",
        item: sent.item,
        test: id,
        reason: "The hub didn't keep its check and picture",
      })
    : null;
  fail(
    `The hub didn't keep the card's check and picture, so it can't be trusted. ${back?.status === 200 ? "It was withdrawn" : `Withdraw it yourself (items withdraw${id ? ` ${sent.item} ${id}` : ""})`}, and tell whoever runs the hub.`,
  );
}

/** `items recheck`: every open card's saved link and text again. Writes nothing to the hub. */
/** The preview copies one chat from the live hub (read-only), for a review about it. */
async function previewChat(threadId, preview) {
  if (!threadId || !preview)
    fail("Usage: items preview-chat <thread id> --preview <the preview's address>");
  let origin;
  try {
    origin = new URL(preview).origin;
  } catch {
    fail(`--preview is the preview's address (https://…), not "${preview}".`);
  }
  let answer;
  try {
    answer = await fetch(`${origin}/fleet/preview/copy-chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    fail(`Couldn't reach the preview at ${origin} (${error.cause?.code ?? error.message}).`);
  }
  const body = await answer.json().catch(() => ({}));
  if (!answer.ok)
    fail(
      `${body.error ?? `The preview answered ${answer.status}.`} If the preview can't show it, say what it can't show on the card: --cant-show "<what>".`,
    );
  console.log(
    `Copied chat ${threadId} into the preview, read-only (${body.items} item${body.items === 1 ? "" : "s"}). Link the card to it on the preview.`,
  );
}

async function recheckCards(path) {
  const out = NodePath.join(tempFolder(), "card.png");
  let failed = 0;
  let checked = 0;
  for (const item of await readItems(path))
    for (const card of openCards(item)) {
      const name = `#${item.number} card ${card.id.slice(0, 8)} "${card.text.split("\n")[0]}"`;
      if (!card.check) {
        console.log(`NOT CHECKED ${name}: ${card.unchecked ?? "posted before cards were checked"}`);
        continue;
      }
      checked += 1;
      const seen = openAndSee({
        url: card.preview,
        see: card.check.see,
        phone: card.check.phone === true,
        out,
        lands: card.check.lands ?? null,
        compareHome: false,
        panel: Boolean(card.screen),
      });
      if (!seen.ok) failed += 1;
      const ends = card.check.lands ? ` (lands on ${card.check.lands})` : "";
      console.log(seen.ok ? `OK ${name}${ends}` : `FAILED ${name}${ends}: ${seen.error}`);
    }
  console.log(`${checked} checked, ${failed} failed.`);
  if (failed > 0)
    fail(
      "Fix these yourself before Rigo opens them: bring the screen back (a preview without the item needs --fresh-data), replace the card (items test … --replace) or withdraw it. Don't ask Rigo.",
    );
}

/** What a recorded agent check did: passed the item, or what it still waits for. */
async function verifiedLine(item, path, build) {
  if (item.status === "done" && item.passed?.by === "agent-checked")
    return "It passed on your check and joins the next release by itself. Don't wait for the auditor: its next run looks at the check and can send it back, which wakes you.";
  const now = (await readItems(path)).find((entry) => entry.id === item.id);
  if (now?.summary?.audit === "held")
    return "Recorded, but not passed yet: a question, something raised or a test card on it is still open. It passes by itself once that is settled (items show).";
  return auditorHint(item.number, build);
}

/** In `items show`: where a check without the auditor's verdict stands. */
function auditPending(item) {
  switch (item.summary?.audit) {
    case "checked":
      return " (passed; the auditor looks at it afterwards)";
    case "held":
      return " (not passed yet: something on the item is still open)";
    case "reopened":
      return " (reopened: check it again)";
    default:
      return " (awaiting audit)";
  }
}

/** #98 gap 1: where a plumbing check's re-check goes: the standing auditor chat Rigo allowed. */
async function auditorHint(number, build) {
  const who = await call("/fleet/accountability/auditor").catch(() => ({ status: 0 }));
  if (who.status !== 200) return "Now the auditor re-checks it (AUDITOR.md).";
  if (!who.body?.thread)
    return 'No auditor yet: start one Codex child (delegate_task) with "Run an auditor pass: follow ~/.claude/skills/dev-desk/AUDITOR.md." It runs desk.mjs role auditor once, and Rigo allows it once; after that it is the standing auditor.';
  return `Now send the re-check to the standing auditor chat ${who.body.thread}${who.body.title ? ` (${who.body.title})` : ""} with t3_thread_send: "Re-check #${number} at ${build ?? "<build>"}: follow ~/.claude/skills/dev-desk/AUDITOR.md §3b." Don't start a new auditor chat: only the one Rigo allowed may confirm or dispute.`;
}

const FINDING_STATE = {
  "with-agent": "answer it",
  "sent-back": "SENT BACK: answer it again",
  answered: "answered, waiting for the auditor",
};

/** The auditor's open findings on this chat, for `items show` and `finding`. */
function findingLines(findings, { evidence = false } = {}) {
  if (findings.length === 0) return [];
  const open = findings.filter((f) => f.state !== "answered").length;
  return [
    `AUDITOR FINDINGS: ${open} to answer${findings.length > open ? `, ${findings.length - open} waiting for the auditor` : ""} (evidence and commands: desk.mjs finding)`,
    ...findings.flatMap((f) => [
      `  ${f.id} ${f.severity}: ${f.claim}  (${FINDING_STATE[f.state] ?? f.state})`,
      ...(f.sentBack && f.state !== "answered" ? [`      auditor: ${f.sentBack.text}`] : []),
      ...(evidence
        ? [
            `      origin ${f.origin}`,
            `      evidence: ${f.evidence.split("\n").join("\n        ")}`,
            ...(f.reply ? [`      you said (${f.reply.outcome}): ${f.reply.text}`] : []),
          ]
        : []),
    ]),
  ];
}

const FINDING_USAGE = `Usage (what the auditor found about this chat, #193):
  node desk.mjs finding                         # the open ones, with their evidence
  node desk.mjs finding fixed <id> "<what you did>" --evidence "<command and result, commit or link>"
  node desk.mjs finding dispute <id> "<why it doesn't hold>" [--evidence "<command and result>"]`;

/** `finding [fixed|dispute]`: the agent answers a finding; the auditor re-checks and closes it. */
async function finding(sub, args) {
  if (!sub || sub === "list" || sub === "show") {
    const answer = await call(`/fleet/workitems/${encodeURIComponent(thisThread())}`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    if (!answer.body.findings)
      return console.log(
        "This hub doesn't send findings to chats yet: they are on the Accountability page, where Rigo closes them.",
      );
    if (answer.body.findings.length === 0) return console.log("No open findings on this chat.");
    for (const line of findingLines(answer.body.findings, { evidence: true })) console.log(line);
    return;
  }
  const options = flags(args);
  const [id, ...words] = args.slice(0, args.findIndex((arg) => arg.startsWith("--")) >>> 0);
  if (!["fixed", "dispute"].includes(sub) || !id || !words.length) fail(FINDING_USAGE);
  await answerFinding(id, "reply", {
    outcome: sub === "fixed" ? "fixed" : "disputed",
    text: words.join(" "),
    evidence: options.evidence || undefined,
  });
  console.log(`Answered ${id}. The auditor re-checks it on its next pass; nothing to tell Rigo.`);
}

/** Posts an answer to a finding (the agent's reply or the auditor's re-check). */
async function answerFinding(id, kind, body) {
  const answer = await call(`/fleet/accountability/findings/${encodeURIComponent(id)}/${kind}`, {
    method: "POST",
    body: JSON.stringify({ ...body, actor: thisThread() }),
  });
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
}

const AUDIT_USAGE = `Usage (the auditor, #80; see AUDITOR.md):
  node desk.mjs audit context [--since <iso>] [--repo <path of the t3code checkout>]
  node desk.mjs audit finding <contract-break|false-claim|unkept-promise|drift|note> "<one line>" --evidence "<command and result, or file:line>" --origin <repo#n or chat id> [--chat <audited chat id>] [--rule "<rule, a few words>"]
  node desk.mjs audit list
  node desk.mjs audit close <finding id> "<what you re-checked>" [--outcome resolved|wrong]   # #193: the agent's answer holds (wrong: you misread it)
  node desk.mjs audit send-back <finding id> "<why it isn't settled>"   # #193: back to its agent
  node desk.mjs audit summary [--since <iso>]
  node desk.mjs audit confirm <#n> "<what you re-checked>" --build <sha> [--chat <dev thread id>]   # #91: a plumbing item's agent check holds: it passes (#98: --build is the check's build you re-ran)
  node desk.mjs audit dispute <#n> "<why it doesn't hold>" --build <sha> [--chat <dev thread id>]   # #91: back to the dev thread with the reason
  node desk.mjs audit who   # #98: the standing auditor chat Rigo allowed (re-checks and hourly runs go to it)`;

/** The heads of the dev and production branches of the fleet repo, as its remote has them. */
function fleetHeads(repo) {
  const candidates = [repo, NodePath.join(NodeOS.homedir(), "t3code"), "."].filter(Boolean);
  for (const dir of candidates) {
    try {
      const out = NodeChildProcess.execFileSync(
        "git",
        ["-C", dir, "ls-remote", "origin", "refs/heads/fleet/dev", "refs/heads/fleet/main"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 },
      );
      const heads = {};
      for (const line of out.trim().split("\n").filter(Boolean)) {
        const [sha, ref] = line.split(/\s+/);
        heads[ref.replace("refs/heads/", "")] = sha;
      }
      if (Object.keys(heads).length) return { repo: NodePath.resolve(dir), ...heads };
    } catch {
      // Not a checkout of the fleet repo, or offline: try the next place.
    }
  }
  return { error: "Couldn't read fleet/dev and fleet/main (pass --repo <t3code checkout>)." };
}

/** `audit …`: the auditor's reads, its findings and its verdicts. */
async function audit(sub, args) {
  const options = flags(args);
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index].startsWith("--")) index += 1;
    else positional.push(args[index]);
  }
  const since = options.since ? `since=${encodeURIComponent(options.since)}` : "";
  if (sub === "context") {
    const answer = await call(
      `/fleet/accountability/context?reader=auditor${since ? `&${since}` : ""}`,
    );
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    return console.log(
      JSON.stringify({ ...answer.body, branches: fleetHeads(options.repo) }, null, 2),
    );
  }
  if (sub === "summary") {
    const answer = await call(`/fleet/accountability/summary${since ? `?${since}` : ""}`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    return console.log(JSON.stringify(answer.body, null, 2));
  }
  if (sub === "who") {
    // #98 gap 1: the standing auditor chat (hubSettings.auditor, set by Rigo's Allow).
    const answer = await call("/fleet/accountability/auditor");
    if (answer.status !== 200)
      fail("This hub doesn't name its standing auditor yet (#98's flag is off here).");
    const a = answer.body;
    if (!a.thread)
      return console.log(
        "No auditor yet: a chat asks with desk.mjs role auditor; Rigo allows it once.",
      );
    return console.log(
      `Auditor: ${a.thread}${a.title ? ` (${a.title})` : ""}${a.machine ? ` on ${a.machine}` : ""}, since ${a.since ?? "?"}.${a.thread === thisThread() ? " That is this chat." : ""}\nSend it each re-check and the after-release pass (t3_thread_send); its hourly run is scheduled in that same chat.`,
    );
  }
  if (sub === "list") {
    const answer = await call("/fleet/accountability/findings");
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const open = answer.body.open ?? [];
    if (!open.length) return console.log("No open findings.");
    for (const f of open)
      console.log(
        `${f.id} · ${f.severity}${f.seen > 1 ? ` ×${f.seen}` : ""} · ${f.claim}\n    origin ${f.origin}${f.chatTitle ? ` · chat ${f.chatTitle}` : ""}${f.state ? ` · ${f.state}` : ""}${f.reply ? `\n    agent says ${f.reply.outcome}: ${f.reply.text}` : ""}`,
      );
    return;
  }
  if (sub === "close" || sub === "send-back") {
    const [id, ...words] = positional;
    const outcome = sub === "send-back" ? "back" : options.outcome || "resolved";
    if (!id || !words.length) fail(AUDIT_USAGE);
    await answerFinding(id, "recheck", { outcome, text: words.join(" ") });
    return console.log(
      sub === "close" ? `Closed ${id} (${outcome}).` : `Sent ${id} back to its agent.`,
    );
  }
  if (sub === "confirm" || sub === "dispute") {
    // #91: the auditor's verdict on a plumbing item's agent check (awaitingAudit in the context).
    const [number, ...words] = positional;
    const n = Number(String(number ?? "").replace(/^#/, ""));
    if (!Number.isInteger(n) || n <= 0 || !words.length) fail(AUDIT_USAGE);
    const answer = await call("/fleet/accountability/audit", {
      method: "POST",
      body: JSON.stringify({
        outcome: sub,
        item: n,
        text: words.join(" "),
        chat: options.chat || undefined,
        // #98 gap 2: the build this verdict re-checked; the hub refuses one for an older check.
        build: options.build || undefined,
        actor: thisThread(),
      }),
    });
    if (answer.status !== 200)
      fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}`);
    return console.log(
      sub === "confirm"
        ? `Confirmed #${n}: ${answer.body?.item?.passed?.by === "agent-checked" ? "recorded; it had passed on its agent's check" : "it passes (auditor-confirmed)"}.`
        : `Disputed #${n}: back to its dev thread with your reason.`,
    );
  }
  if (sub === "finding") {
    const [severity, claim] = positional;
    if (!severity || !claim || !options.evidence || !options.origin) fail(AUDIT_USAGE);
    const answer = await call("/fleet/accountability/findings", {
      method: "POST",
      body: JSON.stringify({
        severity,
        claim,
        evidence: options.evidence,
        origin: options.origin,
        chat: options.chat || undefined,
        rule: options.rule || undefined,
        actor: thisThread(),
      }),
    });
    if (answer.status !== 200)
      fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}`);
    const f = answer.body.finding;
    return console.log(
      answer.body.repeated
        ? `Already filed (${f.id}, ${f.status}); counted again (×${f.seen}).`
        : `Filed ${f.id}: ${f.severity} · ${f.claim}`,
    );
  }
  fail(AUDIT_USAGE);
}

const WORKDOC_USAGE =
  "Usage: node desk.mjs workdoc [--chat <thread id>] [--publish] [--out <file.html>] [--tz <time zone>]   # M7 (#236): a Front-end or Maintenance agent's working doc from hub data; --publish puts it on the chat's doc button (first time) or updates it in place";

/**
 * `workdoc`: renders the chat's working doc (Front-end: what waits on Rigo, his feedback in
 * flight, shipped, up next; Maintenance: its runs and findings) and, with --publish, publishes it
 * as the chat's living doc the first time and updates its one tab after.
 */
async function workdoc(args) {
  const publish = args.includes("--publish");
  const options = flags(args.filter((arg) => arg !== "--publish"));
  const chat = options.chat || thisThread();
  if (!THREAD_ID.test(chat)) fail(WORKDOC_USAGE);
  const answer = await call(`/fleet/workitems/${encodeURIComponent(chat)}`);
  if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
  const state = answer.body;
  // Behind its release flag: a hub that names it off skips quietly, so a scheduled run never fails on it.
  if (state.hubFlags?.workDocs === false) {
    console.log("Working docs aren't on for this hub yet (#236); nothing published.");
    return;
  }
  const role = String(state.record ?? "").split("|")[1] ?? null;
  const kind = docKindFor(role);
  if (!kind || !state.app)
    fail(
      `This chat isn't a repo's Front-end or Maintenance agent (record: ${state.record ?? "none"}). A Developer agent keeps its charter instead.`,
    );
  const now = Date.now();
  const timeZone = options.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const doc =
    kind === "frontend"
      ? frontEndDoc({ app: state.app, items: state.items, batches: state.batches, now, timeZone })
      : maintenanceDoc({
          app: state.app,
          items: state.items,
          backlog: (await projectCall(state.app, "")).backlog,
          batches: state.batches,
          now,
          timeZone,
          repoPage: `${hubUrl()}/fleet/project?app=${encodeURIComponent(state.app)}`,
        });
  if (options.out) NodeFS.writeFileSync(options.out, doc.html);
  if (!publish) {
    console.log(
      `${doc.title}: ${doc.html.length} characters${options.out ? `, written to ${options.out}` : ""}. Add --publish to put it on the hub.`,
    );
    return;
  }
  const author = kind === "frontend" ? "Front-end agent" : "Maintenance agent";
  const list = await call("/fleet/artifacts");
  if (list.status !== 200) fail(list.body?.error ?? `The hub answered ${list.status}.`);
  const existing = existingWorkDoc(list.body.artifacts, chat);
  if (existing) {
    const saved = await call(`/fleet/artifacts/${existing.id}/tabs/${WORK_TAB.key}`, {
      method: "POST",
      body: JSON.stringify({ html: doc.html, title: WORK_TAB.title, author }),
    });
    if (saved.status !== 200) fail(saved.body?.error ?? `The hub answered ${saved.status}.`);
    console.log(
      `${saved.body.unchanged ? "Unchanged" : `Updated (version ${saved.body.version})`}: [${existing.title}](${hubUrl()}/a/${existing.id})`,
    );
    return;
  }
  const created = await call("/fleet/artifacts", {
    method: "POST",
    body: JSON.stringify({
      kind: "doc",
      title: doc.title,
      author,
      tabs: [{ ...WORK_TAB, html: doc.html }],
      thread: { environmentId: "", threadId: chat },
    }),
  });
  if (created.status !== 201 && created.status !== 200)
    fail(created.body?.error ?? `The hub answered ${created.status}.`);
  console.log(
    `Published: [${doc.title}](${hubUrl()}/a/${created.body.id}). It opens from the chat's doc button.`,
  );
}

const [command, first, ...rest] = process.argv.slice(2);
if (command === "page") await page(first, rest);
else if (command === "backlog") await backlog(first, rest);
else if (command === "records") await records(first, rest);
else if (command === "agent") await agentTitle(first, rest);
else if (command === "image") await saveImage([first, ...rest]);
else if (command === "items") await items(first, rest);
else if (command === "ticket") await ticket(first, rest);
else if (command === "chats") await olderChats(first, rest);
else if (command === "on" || command === "ask" || command === "waiting")
  await rosterField(command, [first, ...rest].join(" "));
else if (command === "role") await role(first, rest);
else if (command === "decide") refuseRetired('"decide"');
else if (command === "audit") await audit(first, rest);
else if (command === "workdoc") await workdoc([first, ...rest].filter(Boolean));
else if (command === "finding") await finding(first, rest);
else if (command === "decisions") refuseRetired('"decisions"');
// The retired turn-report Stop hook may linger in an old settings.json: do nothing for it.
else if (command === "report" && first === "--hook") process.exit(0);
else if (command === "asks")
  await asks([first, ...rest].filter(Boolean)).catch((error) => {
    // The hook never fails a turn; a person running it sees why.
    if (first !== "--hook") fail(String(error?.message ?? error));
  });
else
  fail(
    'Usage: node desk.mjs page [show|set …] | records [show|set <mode> …] | image <id> <file> | items [show|add|status|update|note|test|ask|flag|remove|release|deploy …] | backlog [list|add|move|take|drop …] | ticket [list|show|new|take|step|summary|heard|waiting|close …] | asks [--hook|none] | chats [done <thread> "<where>"] | on "<text>" | ask "<prompt>" | waiting off | role <level> … | workdoc [--publish] | finding [fixed|dispute …] | audit [context|finding|list|summary|close|send-back|confirm|dispute …]',
  );
