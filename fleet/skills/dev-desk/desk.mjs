#!/usr/bin/env node
// Dev Desk context for agents: `context [app or repo]` prints an application's notes for agents,
// its goal for the current sprint, the sprint's notes and its features; `note <app or repo> <text>`
// adds a dated line to its notes. The app defaults to this folder's git repo. Usage in SKILL.md.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { stopHookDecision, turnStartedAt } from "./asksHook.mjs";
import { doFormProblems, ONLY_YOU } from "./doForm.mjs";

function fail(message) {
  console.error(message);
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
    await fetch(`${hubUrl()}/fleet/desk/measure`, {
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

async function call(path, init = {}) {
  let response;
  try {
    response = await fetch(`${hubUrl()}${path}`, {
      ...init,
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    fail(`Couldn't reach the fleet hub (${error.cause?.code ?? error.message}).`);
  }
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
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

/** An app by name, or the app most of a repo's items belong to. */
function resolveApp(desk, given) {
  const wanted = (given ?? currentRepo() ?? "").trim();
  if (!wanted) fail("Say which app (or run inside its repo).");
  const apps = desk.apps ?? [];
  const byName = apps.find((app) => app.toLowerCase() === wanted.toLowerCase());
  if (byName) return byName;
  const counts = new Map();
  for (const item of desk.items) {
    if (item.app && item.repo?.split("/").pop().toLowerCase() === wanted.toLowerCase()) {
      counts.set(item.app, (counts.get(item.app) ?? 0) + 1);
    }
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!best) fail(`No app named or holding the repo "${wanted}". Apps: ${apps.join(", ")}`);
  return best;
}

function currentSprint(sprints) {
  const now = Date.now();
  const sorted = [...(sprints ?? [])].sort(
    (a, b) => Date.parse(a.startDate) - Date.parse(b.startDate),
  );
  return (
    sorted.find(
      (s) =>
        Date.parse(s.startDate) <= now && now < Date.parse(s.startDate) + s.duration * 86_400_000,
    ) ??
    sorted.find((s) => Date.parse(s.startDate) > now) ??
    null
  );
}

async function context(given) {
  const desk = (await call("/fleet/desk")).body;
  const notes = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const app = resolveApp(desk, given);
  const sprint = currentSprint(desk.sprints);
  const features = desk.items.filter(
    (item) => item.app === app && item.title.startsWith("Feature:") && item.workType === "Tracking",
  );
  const lines = [`# ${app}`];
  const section = (key, label, source) => {
    const text = source?.[key]?.text?.trim();
    if (text) lines.push(`\n## ${label}\n${text}`);
  };
  // The direction Rigo keeps on the app's page: read it before planning or building.
  const direction = notes.directions?.[app];
  section("direction", "Direction", direction);
  section("arc", "The arc (now, next, later)", direction);
  section("goals", "Goals", direction);
  section("decisions", "Decisions", direction);
  section("questions", "Open questions", direction);
  const portfolio = notes.directions?.["*"];
  section("principles", "Design principles (every application)", portfolio);
  section("loop", "How Rigo steers (every application)", portfolio);
  if (sprint) {
    const goal = notes.sprintGoals?.[sprint.title]?.[app]?.text;
    lines.push(`\n## ${sprint.title} (from ${sprint.startDate}, ${sprint.duration} days)`);
    lines.push(goal ? `Goal: ${goal}` : "Goal: not set.");
    const sprintNotes = notes.sprintNotes?.[sprint.title]?.text;
    if (sprintNotes) lines.push(`Sprint notes:\n${sprintNotes}`);
  }
  if (sprint) {
    const framing = notes.framing?.[sprint.title]?.[app]?.text;
    lines.push(`\n## Rigo's big picture for ${sprint.title}`);
    lines.push(framing || "Not written yet.");
  }
  const decisionsFor = Object.values(notes.decisions ?? {}).filter((entry) => entry.app === app);
  const answered = decisionsFor.filter((entry) => entry.answer).slice(-10);
  const pending = decisionsFor.filter((entry) => !entry.answer);
  if (pending.length || answered.length) {
    lines.push("\n## Decisions");
    for (const entry of pending) lines.push(`- (waiting) ${entry.question}`);
    for (const entry of answered) {
      lines.push(
        `- ${entry.question} → ${entry.answer.choice}${entry.answer.note ? ` (${entry.answer.note})` : ""}`,
      );
    }
  }
  lines.push("\n## Notes for agents");
  lines.push(notes.apps?.[app]?.text || "None yet.");
  const forPlanner = Object.values(notes.inbox ?? {}).filter(
    (entry) => entry.state === "planner" && (entry.proposal?.app ?? entry.app) === app,
  );
  if (forPlanner.length > 0) {
    lines.push("\n## From Rigo's inbox, for this app's planner");
    for (const entry of forPlanner) {
      lines.push(
        `- ${[entry.who, entry.source, entry.createdAt.slice(0, 10)].filter(Boolean).join(" · ")}: ${entry.text.replace(/\s+/g, " ")}`,
      );
    }
  }
  if (features.length > 0) {
    lines.push("\n## Features");
    for (const feature of features) {
      lines.push(
        `- ${feature.title.replace(/^Feature:\s*/, "")} (${feature.stage ?? "no stage"}): ${feature.url}`,
      );
    }
  }
  console.log(lines.join("\n"));
}

async function note(given, text) {
  if (!text?.trim())
    fail('Usage: node desk.mjs note <app or repo> "<what was decided or learned>"');
  const desk = (await call("/fleet/desk")).body;
  const app = resolveApp(desk, given);
  const thread = process.env.T3CODE_THREAD_ID
    ? ` (thread ${process.env.T3CODE_THREAD_ID.slice(0, 8)})`
    : "";
  const line = `- ${new Date().toISOString().slice(0, 10)} ${text.trim()}${thread}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const record = (await call("/fleet/desknotes")).body ?? { version: 0, document: null };
    const doc = record.document ? JSON.parse(record.document) : {};
    const current = doc.apps?.[app]?.text ?? "";
    doc.schemaVersion = 1;
    doc.apps = {
      ...doc.apps,
      [app]: {
        text: current ? `${current}\n${line}` : line,
        updatedAt: new Date().toISOString(),
        by: "agent",
      },
    };
    doc.sprintGoals ??= {};
    doc.sprintNotes ??= {};
    const saved = await call("/fleet/desknotes", {
      method: "PUT",
      body: JSON.stringify({ baseVersion: record.version, document: JSON.stringify(doc) }),
    });
    if (saved.status === 200) {
      console.log(`Added to ${app}'s notes: ${line}`);
      return;
    }
    if (saved.status !== 409) fail(`The hub answered ${saved.status}.`);
  }
  fail("The notes kept changing; try again.");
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
    if (saved.status !== 409) fail(`The hub answered ${saved.status}.`);
  }
  fail("The notes kept changing; try again.");
}

function thisThread() {
  const threadId = process.env.T3CODE_THREAD_ID;
  if (!threadId) fail("This only works inside a T3 chat (T3CODE_THREAD_ID isn't set).");
  return threadId;
}

/**
 * `focus <issue or PR url | owner/repo#n | repo#n> [--thread <id>]`: this chat (or, for a planner,
 * a chat it started) is now on that item.
 */
async function focus(given, options) {
  if (!given)
    fail("Usage: node desk.mjs focus <issue url | owner/repo#n | repo#n> [--thread <thread id>]");
  const flag = options.indexOf("--thread");
  const threadId = flag === -1 ? thisThread() : options[flag + 1];
  if (!threadId || !THREAD_ID.test(threadId)) fail("--thread needs the chat's thread id.");
  const desk = (await call("/fleet/desk")).body;
  const match = given.match(/^(?:([\w.-]+)\/)?([\w.-]+)#(\d+)$/);
  const item = (desk?.items ?? []).find((entry) =>
    match
      ? entry.number === Number(match[3]) &&
        (entry.repo === `${match[1]}/${match[2]}` || entry.repo?.split("/")[1] === match[2])
      : entry.url === given,
  );
  if (!item?.url) fail(`${given} isn't on the Dev Desk.`);
  await changeNotes((doc, at) => {
    for (const [key, work] of Object.entries(doc.work)) {
      const closeAll = key === threadId;
      const items = (work.items ?? []).map((span) =>
        span.until === null && (closeAll || span.url === item.url) ? { ...span, until: at } : span,
      );
      doc.work[key] = { ...work, items, updatedAt: at };
    }
    const mine = doc.work[threadId] ?? { items: [], next: null };
    doc.work[threadId] = {
      ...mine,
      items: [...mine.items, { url: item.url, from: at, until: null }].slice(-50),
      role: mine.role === "helper" ? "helper" : "work",
      ...(item.app ? { app: item.app } : {}),
      updatedAt: at,
    };
  });
  console.log(
    `${flag === -1 ? "This chat" : `Chat ${threadId.slice(0, 8)}`} is now on ${item.repo}#${item.number}: ${item.title}`,
  );
}

/** `next "<text>"`: the one line this chat's panel shows as its next step. */
async function nextStep(text) {
  const threadId = thisThread();
  const value = text?.trim() ? text.trim().slice(0, 500) : null;
  const verb = value?.match(/^Rigo:\s*([A-Za-z-]+)/)?.[1]?.toLowerCase();
  if (verb && !["review", "test", "merge", "do"].includes(verb)) {
    await bounce(
      `"Rigo: ${verb}" isn't one of his verbs. Use review (a mockup), test (a sheet), merge, or do (a step only he can take), e.g. next "Rigo: do pick the rotation evening on the planner's card". Anything he only needs to know goes on a sheet or a decide card.`,
    );
  }
  await changeNotes((doc, at) => {
    const mine = doc.work[threadId] ?? { items: [] };
    doc.work[threadId] = { ...mine, next: value, updatedAt: at };
  });
  console.log(value ? `Next step: ${value}` : "Next step cleared.");
}

/**
 * `decide "<question>" --options "Yes|No|…" [--rec Yes] [--why "<reason>"] [--item <url>] [--app "<app>"]`:
 * a question for Rigo, shown in the planning session's Decisions, on Now and on his phone. His
 * answer comes back to this chat as a message ("Decision: … → Yes").
 */
/** Every value of a repeatable `--name value` flag. */
function many(list, name) {
  const out = [];
  for (let index = 0; index < list.length; index += 1) {
    if (list[index] === `--${name}` && list[index + 1] !== undefined) out.push(list[index + 1]);
  }
  return out;
}

/**
 * Rigo reads a card's background as a manager: headings and short bullets. Returns what's wrong
 * with it, or null. His own words (`> ` lines) are exempt.
 */
function proseProblems(text) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const bullet = /^([-*•]|\d+[.)])\s/;
  const heading = (line) =>
    /^(#+\s|\*\*[^*]+\*\*:?$)/.test(line) || (line.length <= 40 && line.endsWith(":"));
  const prose = lines.filter(
    (line, index) =>
      !line.startsWith(">") &&
      !bullet.test(line) &&
      !heading(line) &&
      !(index === 0 && line.length <= 140),
  );
  const long = lines.filter((line) => !line.startsWith(">") && line.length > 200);
  if (!prose.length && !long.length) return null;
  return [
    'The background must be headings and short bullets for a manager (see SKILL: "Write the background on the card for a manager"):',
    ...prose.slice(0, 3).map((line) => `  not a bullet: "${line.slice(0, 80)}…"`),
    ...long.slice(0, 3).map((line) => `  over 200 characters: "${line.slice(0, 80)}…"`),
    "Rewrite it under **What it is** / **Why now** / **If you approve** / **Risk** / **Done so far**, outcomes not mechanics.",
  ].join("\n");
}

async function decide(question, options) {
  // A flag where the question goes (`decide --help`) would be filed as a question to Rigo.
  if (!question?.trim() || question.trim().startsWith("-")) {
    fail(
      'Usage: node desk.mjs decide "<question>" --options "Yes|No" [--rec Yes] [--why "<reason>"] [--item <url>] [--link <url|repo#n>]… [--effect "<option>=><what happens>"]… [--final "<option>"]… [--context "<background>" | --context-file <file|->] [--id <id to update>] [--app "<app>"] [--goal (the question is a proposed sprint goal)] --fallback "<by when>: <what happens if no answer>"',
    );
  }
  const threadId = thisThread();
  const given = flags(options);
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const appName = given.app
    ? resolveApp((await call("/fleet/desk")).body, given.app)
    : (doc.work?.[threadId]?.app ?? null);
  if (!appName)
    fail('Which app is this for? Add --app "<app>" (or record this chat: role planner --app …).');
  // --goal: the question is a proposed sprint goal; the first option takes it as written.
  const goalFor =
    given.goal !== undefined
      ? currentSprint((await call("/fleet/desk")).body?.sprints)?.title
      : null;
  if (given.goal !== undefined && !goalFor) fail("There's no current sprint to set a goal for.");
  const choices = (given.options ?? (goalFor ? "Use this goal|Not yet" : "Yes|No"))
    .split("|")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 6);
  if (given.rec && !choices.includes(given.rec))
    fail(`--rec must be one of: ${choices.join(", ")}`);
  const deskItems = (await call("/fleet/desk")).body?.items ?? [];
  const links = many(options, "link").map((ref) => linkUrl(ref, deskItems, "--link"));
  const finals = new Set(many(options, "final"));
  const outcomes = many(options, "effect").map((entry) => {
    const [option, ...rest] = entry.split("=>");
    const name = option.trim();
    if (!choices.includes(name) || !rest.join("=>").trim()) {
      fail(`--effect takes "<option>=><what happens>", with an option from: ${choices.join(", ")}`);
    }
    return {
      option: name,
      effect: rest.join("=>").trim().slice(0, 500),
      undoable: !finals.has(name),
    };
  });
  for (const name of finals) {
    if (!outcomes.some((entry) => entry.option === name)) {
      fail(`--final "${name}" needs an --effect for it, saying what can't be undone.`);
    }
  }
  const context = given["context-file"]
    ? NodeFS.readFileSync(given["context-file"] === "-" ? 0 : given["context-file"], "utf8")
    : (given.context ?? null);
  const problems = context?.trim() ? proseProblems(context) : null;
  if (problems) await bounce(problems);
  // The Decide form (Board contract): every option says what happens, the card links what it's
  // about, and says what happens if he doesn't answer by when. New cards only; goals are exempt.
  if (!given.id && !goalFor) {
    const missing = [];
    const unexplained = choices.filter((name) => !outcomes.some((entry) => entry.option === name));
    if (unexplained.length > 0)
      missing.push(
        `--effect for ${unexplained.map((name) => `"${name}"`).join(", ")} (what happens if he picks it)`,
      );
    if (links.length === 0 && !given.item)
      missing.push("--link or --item (what the card is about)");
    if (!given.fallback?.trim())
      missing.push('--fallback "<by when>: <what happens if he doesn\'t answer>"');
    if (missing.length > 0)
      await bounce(`This card isn't on the Decide form. Add:\n- ${missing.join("\n- ")}`);
  }
  const id = given.id ?? Math.random().toString(36).slice(2, 12);
  // Never ask twice: point at a waiting or recently answered decision about the same items.
  if (!given.id) {
    const touched = new Set([...(given.item ? [given.item] : []), ...links]);
    const recent = Date.now() - 14 * 86_400_000;
    const earlier = Object.values(doc.decisions ?? {}).filter(
      (entry) =>
        entry.app === appName &&
        (!entry.answer || Date.parse(entry.answer.at) > recent) &&
        [entry.itemUrl, ...(entry.links ?? [])].some((url) => url && touched.has(url)),
    );
    for (const entry of earlier) {
      console.log(
        `Already ${entry.answer ? `answered: "${entry.question}" → ${entry.answer.choice}${entry.answer.note ? ` (${entry.answer.note})` : ""}` : `waiting: "${entry.question}" (${entry.id})`}. Act on it, or update it with --id ${entry.id}; ask anew only if something changed, and say what in --why.`,
      );
    }
  }
  await changeNotes((next, at) => {
    next.decisions ??= {};
    if (given.id && !next.decisions[given.id]) fail(`No decision ${given.id} to update.`);
    next.decisions[id] = {
      id,
      threadId,
      app: appName,
      question: question.trim().slice(0, 500),
      why: given.why?.trim() ? given.why.trim().slice(0, 1000) : null,
      options: choices,
      links,
      outcomes,
      context: context?.trim() ? context.trim().slice(0, 4000) : null,
      recommended: given.rec ?? null,
      itemUrl: given.item ?? null,
      goalFor: goalFor ?? null,
      ...(given.fallback?.trim() ? { fallback: given.fallback.trim().slice(0, 300) } : {}),
      createdAt: at,
      updatedAt: at,
      answer: null,
    };
  });
  console.log(
    `${given.id ? "Updated" : "Asked Rigo"} (${id}): ${context ? "background, " : "no background, "}${links.length} links, ${outcomes.length} of ${choices.length} options explained. It's in his plan, on Now and on his phone; his answer comes back here as a message.`,
  );
  if (!context?.trim()) {
    console.log(
      "Add --context (or --context-file -): **What it is** / **Why now** / **If you approve** / **Risk** / **Done so far**, short bullets for a manager.",
    );
  }
  if (outcomes.length < choices.length) {
    console.log("Explain every option with --effect so Rigo can decide without asking.");
  }
}

/** `decisions [app]`: questions still waiting, and recent answers. */
/** `retire <decision id> "<what happened>"`: takes a card events overtook off Rigo's queue. */
async function retire(id, words) {
  const why = words.join(" ").trim();
  if (!id || id.startsWith("-") || !why)
    fail(
      'Usage: node desk.mjs retire <decision id> "<what overtook it, e.g. PR #282 merged Nov 24>"',
    );
  let found = null;
  await changeNotes((doc, at) => {
    const decision = doc.decisions?.[id];
    if (!decision) fail(`No decision ${id}. List them with: node desk.mjs decisions "<app>"`);
    found = decision;
    if (decision.answer) return;
    doc.decisions[id] = {
      ...decision,
      answer: { choice: "Overtaken", note: why.slice(0, 1000), at },
      updatedAt: at,
    };
  });
  console.log(
    found?.answer
      ? `Already answered: ${found.question} → ${found.answer.choice}`
      : `Retired: ${found.question} (Overtaken: ${why})`,
  );
}

async function decisions(given) {
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const app = given ? resolveApp((await call("/fleet/desk")).body, given) : null;
  const all = Object.values(doc.decisions ?? {}).filter((entry) => !app || entry.app === app);
  for (const entry of all.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    console.log(
      `- ${entry.id} ${entry.answer ? `answered ${entry.answer.choice}${entry.answer.note ? ` (${entry.answer.note})` : ""}` : "waiting"}: ${entry.question}`,
    );
  }
  if (all.length === 0) console.log("No decisions.");
}

/** A link as given: a URL, or repo#n / owner/repo#n resolved to the Desk item's URL. */
function linkUrl(ref, deskItems, what) {
  if (/^https:\/\//.test(ref)) return ref;
  const match = ref.match(/^(?:([\w.-]+)\/)?([\w.-]+)#(\d+)$/);
  const item = match
    ? deskItems.find(
        (entry) =>
          entry.number === Number(match[3]) &&
          (entry.repo === `${match[1]}/${match[2]}` || entry.repo?.split("/")[1] === match[2]),
      )
    : null;
  if (!item?.url) fail(`${what} ${ref} isn't a URL or an item on the Desk.`);
  return item.url;
}

/**
 * `plan set <file.json | ->`: this planner's checklist, replaced whole, as JSON lines
 * [{ "text", "who": "you|agents|<person>", "done", "item", "why", "how", "links": [] }].
 * Rigo's lines ("you") carry why, how (markdown steps) and links. `plan show` prints it.
 */
async function plan(action, rest) {
  // A to-do's helper (a side chat of the planner) works on its planner's lines: --planner <id>.
  const threadId = flags(rest).planner || thisThread();
  if (action === "show") {
    const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
    const lines = doc.work?.[threadId]?.plan ?? [];
    for (const line of lines) {
      console.log(`${line.done ? "✓" : "☐"} ${line.text} (${line.who})`);
      for (const entry of line.qa ?? []) {
        console.log(`    Rigo asked: ${entry.q}`);
        console.log(
          entry.a ? `    You answered: ${entry.a}` : "    (waiting for your answer: plan answer)",
        );
      }
    }
    if (!lines.length) console.log("No checklist yet.");
    return;
  }
  if (action === "answer") {
    // `plan answer "<the line, or a distinctive part of it>" "<answer>" [--how "<steps>"] [--why "<why>"] [--planner <id>]`
    const [which, answer, ...more] = rest;
    if (!which || !answer?.trim()) {
      fail(
        'Usage: node desk.mjs plan answer "<the line (or part of it)>" "<your answer>" [--how "<steps>"] [--why "<why>"]',
      );
    }
    const extra = flags(more);
    let answered = null;
    await changeNotes((doc, at) => {
      const mine = doc.work[threadId];
      const lines = mine?.plan ?? [];
      const matches = lines.filter((line) => line.text === which || line.text.includes(which));
      if (matches.length !== 1) return;
      const line = matches[0];
      const qa = [...(line.qa ?? [])];
      const open = qa.findLastIndex((entry) => !entry.a);
      // An answer with no question open is still kept, as the planner's note on the line.
      if (open === -1)
        qa.push({ q: "(no question)", at, a: answer.trim().slice(0, 4000), answeredAt: at });
      else qa[open] = { ...qa[open], a: answer.trim().slice(0, 4000), answeredAt: at };
      answered = line.text;
      doc.work[threadId] = {
        ...mine,
        plan: lines.map((entry) =>
          entry === line
            ? {
                ...entry,
                qa,
                ...(extra.how ? { how: extra.how.slice(0, 3000) } : {}),
                ...(extra.why ? { why: extra.why.slice(0, 600) } : {}),
              }
            : entry,
        ),
        updatedAt: at,
      };
    });
    if (!answered)
      fail(
        `No single line of your checklist matches "${which}": use more of its text (plan show lists them).`,
      );
    console.log(`Answered on "${answered}". Rigo sees it in that to-do on the Sprint page.`);
    return;
  }
  if (action !== "set" || !rest[0])
    fail(
      'Usage: node desk.mjs plan set <file.json | -> | plan show | plan answer "<line>" "<answer>"',
    );
  const raw =
    rest[0] === "-" ? NodeFS.readFileSync(0, "utf8") : NodeFS.readFileSync(rest[0], "utf8");
  let lines;
  try {
    lines = JSON.parse(raw);
  } catch (error) {
    fail(`The checklist isn't JSON: ${error.message}`);
  }
  if (!Array.isArray(lines)) fail("The checklist is a JSON array of { text, who, done, item }.");
  const needsDesk = lines.some(
    (line) =>
      (typeof line?.item === "string" && !/^https:/.test(line.item)) ||
      (Array.isArray(line?.links) && line.links.some((link) => !/^https:/.test(link))),
  );
  const deskItems = needsDesk ? ((await call("/fleet/desk")).body?.items ?? []) : [];
  const clean = lines
    .filter((line) => line && typeof line.text === "string" && line.text.trim())
    .slice(0, 40)
    .map((line) => ({
      text: line.text.trim().slice(0, 300),
      who:
        typeof line.who === "string" && line.who.trim() ? line.who.trim().slice(0, 40) : "agents",
      done: line.done === true,
      itemUrl:
        typeof line.item === "string"
          ? linkUrl(line.item, deskItems, '"item"')
          : (line.itemUrl ?? null),
      // Rigo's lines say why, how and where, so he can do them without asking.
      why: typeof line.why === "string" && line.why.trim() ? line.why.trim().slice(0, 600) : null,
      how: typeof line.how === "string" && line.how.trim() ? line.how.trim().slice(0, 3000) : null,
      links: (Array.isArray(line.links) ? line.links : [])
        .filter((link) => typeof link === "string")
        .slice(0, 8)
        .map((link) => linkUrl(link, deskItems, '"links"')),
      // The Do form (Board contract): what it unblocks, why only he can, the steps, the minutes.
      ...(typeof line.unblocks === "string" && line.unblocks.trim()
        ? { unblocks: line.unblocks.trim().slice(0, 300) }
        : {}),
      ...(ONLY_YOU.includes(line.onlyYou) ? { onlyYou: line.onlyYou } : {}),
      ...(Array.isArray(line.steps)
        ? {
            steps: line.steps.slice(0, 12).map((step) => ({
              text: typeof step?.text === "string" ? step.text.trim().slice(0, 300) : "",
              goTo:
                typeof step?.goTo === "string" && step.goTo.trim()
                  ? linkUrl(step.goTo.trim(), deskItems, '"goTo"')
                  : null,
              doneWhen:
                typeof step?.doneWhen === "string" && step.doneWhen.trim()
                  ? step.doneWhen.trim().slice(0, 300)
                  : null,
            })),
          }
        : {}),
      ...(Number.isFinite(line.minutes) && line.minutes > 0
        ? { minutes: Math.min(Math.round(line.minutes), 600) }
        : {}),
    }));
  // New to-dos for Rigo must be on the Do form; lines already on the list keep working as they are.
  const previous = new Set(
    (
      JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}").work?.[threadId]?.plan ??
      []
    ).map((line) => line.text),
  );
  const formProblems = clean
    .filter((line) => line.who === "you" && !line.done && !previous.has(line.text))
    .flatMap((line) => doFormProblems(line).map((problem) => `"${line.text}": ${problem}`));
  if (formProblems.length > 0) {
    await bounce(
      `Rigo's new to-dos aren't on the Do form (dev-desk SKILL, "Rigo's lines are his to-do list"):\n- ${formProblems.join("\n- ")}`,
    );
  }
  // His lines open their links beside the to-do; claude.ai pages refuse to show inside another page.
  const claudePages = clean.filter(
    (line) => line.who === "you" && line.links.some((link) => /claude\.ai\/.*artifact/.test(link)),
  );
  if (claudePages.length > 0) {
    await bounce(
      `Rigo's lines link claude.ai pages: ${claudePages.map((line) => `"${line.text}"`).join(", ")}. They can't open beside his to-do. Publish the page on the hub instead (t3-artifacts; a test sheet hands over as next "Rigo: test …"), then link the hub page.`,
    );
  }
  // Finished lines bury the open ones: keep the latest few (the sprint notes hold the rest).
  const doneLines = clean.filter((line) => line.done);
  if (doneLines.length > DONE_KEPT) {
    const dropped = new Set(doneLines.slice(DONE_KEPT));
    clean.splice(0, clean.length, ...clean.filter((line) => !dropped.has(line)));
    console.log(
      `Kept the first ${DONE_KEPT} done lines and dropped ${dropped.size} older ones; put anything worth keeping in the sprint notes.`,
    );
  }
  const thin = clean.filter(
    (line) => line.who === "you" && !line.done && !line.steps?.length && (!line.why || !line.how),
  );
  if (thin.length > 0) {
    console.log(
      `Rigo's lines not yet on the Do form: ${thin.map((line) => `"${line.text}"`).join(", ")}. Rewrite them on it (SKILL, "Rigo's lines are his to-do list") so he can do each without asking.`,
    );
  }
  await changeNotes((doc, at) => {
    const mine = doc.work[threadId] ?? { items: [], next: null };
    // Rigo's questions and when a line first appeared stay with it across rewrites (by its text).
    const before = new Map((mine.plan ?? []).map((line) => [line.text, line]));
    const plan = clean.map((line) => {
      const old = before.get(line.text);
      return {
        ...line,
        since: old?.since ?? (old ? (mine.planAt ?? at) : at),
        ...(old?.qa?.length ? { qa: old.qa } : {}),
        ...(old?.helper ? { helper: old.helper } : {}),
      };
    });
    doc.work[threadId] = { ...mine, plan, planAt: at, updatedAt: at };
  });
  console.log(
    `Checklist saved: ${clean.length} lines, ${clean.filter((line) => !line.done).length} open.`,
  );
  // What the audit finds on this app, every time: the checks no prompt has to carry.
  const app = (await call("/fleet/desknotes").then((r) => JSON.parse(r.body?.document ?? "{}")))
    .work?.[threadId]?.app;
  if (app) await audit(app, { quiet: true });
}

/**
 * `audit [app]`: what's off on the Desk against these rules (the hub's checks, also on the
 * Board's Health tab): items, planners, Rigo's to-dos, story leads, helpers and decisions.
 */
async function audit(given, { quiet = false } = {}) {
  const result = (await call("/fleet/desk/audit")).body ?? {};
  const desk = given ? (await call("/fleet/desk")).body : null;
  const app = given ? resolveApp(desk, given) : null;
  const findings = (result.findings ?? []).filter((entry) => !app || entry.app === app);
  if (findings.length === 0) {
    if (!quiet) console.log(app ? `Audit: nothing off on ${app}.` : "Audit: nothing off.");
    return;
  }
  console.log(
    `Audit${app ? ` of ${app}` : ""}: ${findings.length} to fix (also on the Board's Health tab).`,
  );
  const byKind = new Map();
  for (const entry of findings) byKind.set(entry.kind, [...(byKind.get(entry.kind) ?? []), entry]);
  for (const [kind, entries] of byKind) {
    console.log(`## ${kind} (${entries.length})`);
    for (const entry of entries.slice(0, quiet ? 8 : 200)) {
      const where = entry.url?.match(/\/([^/]+)\/(?:issues|pull)\/(\d+)/);
      console.log(
        `- ${where ? `${where[1]}#${where[2]} ` : ""}${entry.rule}${entry.detail ? `: ${entry.detail.slice(0, 90)}` : ""} → ${entry.fix}${!app && entry.app ? ` [${entry.app}]` : ""}`,
      );
    }
    if (quiet && entries.length > 8)
      console.log(`- … ${entries.length - 8} more: node desk.mjs audit "${app}"`);
  }
}

/**
 * `option Feature "<App> · <feature>" [--description "<one line>"]`: adds a Feature to the
 * project. The hub keeps every existing option's id, so no item loses its Feature.
 */
async function option(field, rest) {
  const [name, ...more] = rest;
  if (field !== "Feature" || !name?.trim())
    fail('Usage: node desk.mjs option Feature "<App> · <feature>" [--description "<one line>"]');
  if (!name.includes(" · "))
    fail('Name a Feature "<App> · <feature>", e.g. "Precon · Daily reporting".');
  const { status, body } = await call(`/fleet/desk/fields/${encodeURIComponent(field)}/options`, {
    method: "POST",
    body: JSON.stringify({ name: name.trim(), description: flags(more).description ?? "" }),
  });
  if (status !== 200) fail(body?.error ?? `The hub said ${status}.`);
  console.log(
    body.added
      ? `Added Feature "${body.option}". File items under it with: node desk.mjs field <repo#n> Feature "${body.option}"`
      : `Feature "${body.option}" already exists.`,
  );
}

/** `field <issue url | repo#n> <Field> "<value>"`: sets one of an item's project fields. */
async function field(ref, rest) {
  const [name, ...words] = rest;
  const value = words.join(" ").trim();
  if (!ref || !name || !value)
    fail(
      'Usage: node desk.mjs field <issue url | repo#n> <App|Status|Priority|Stage|Work type|Feature|Sprint> "<value>"',
    );
  const items = (await call("/fleet/desk")).body?.items ?? [];
  const url = linkUrl(ref, items, "Item");
  const item = items.find((entry) => entry.url === url);
  if (!item?.itemId) fail(`${ref} isn't on the project.`);
  const { status, body } = await call(`/fleet/desk/items/${item.itemId}/fields`, {
    method: "POST",
    body: JSON.stringify({ field: name, value }),
  });
  if (status !== 200) fail(body?.error ?? `The hub said ${status}.`);
  console.log(`${ref}: ${name} is now "${value}".`);
}

/** Reads `--name value` flags after the positional arguments. */
function flags(list) {
  const out = {};
  for (let index = 0; index < list.length; index += 1) {
    if (list[index]?.startsWith("--")) out[list[index].slice(2)] = list[index + 1] ?? "";
  }
  return out;
}

/** `inbox`: the notes waiting to be sorted (new ones first), with their ids. */
async function inbox() {
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const notes = Object.values(doc.inbox ?? {})
    .filter((note) => note.state === "new" || note.state === "proposed")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (notes.length === 0) {
    console.log("The inbox is empty.");
    return;
  }
  for (const note of notes) {
    console.log(
      `## ${note.id} (${note.state})${note.hot && !note.hot.doneAt ? " HOT" : ""} · ${[note.who, note.source, note.createdAt.slice(0, 10), note.app].filter(Boolean).join(" · ")}`,
    );
    console.log(note.text);
    if (note.proposal)
      console.log(
        `Proposed: ${note.proposal.action} ${note.proposal.itemUrl ?? note.proposal.title ?? ""} (${note.proposal.reason})`,
      );
    console.log("");
  }
}

/**
 * `status [app]`: the open chats on every machine, from the hub: those waiting on Rigo, then those
 * working, then the rest.
 */
async function status(app) {
  const { status: code, body } = await call("/fleet/status");
  if (code !== 200 || !body?.chats) fail(`The hub has no status (${body?.error ?? code}).`);
  const wanted = app?.toLowerCase();
  const chats = body.chats.filter((chat) => !wanted || chat.app?.toLowerCase().includes(wanted));
  const line = (chat) =>
    `- ${chat.title}${chat.app ? ` · ${chat.app}` : ""} · ${chat.machine}${chat.pullRequests.length ? ` · ${chat.pullRequests.join(" ")}` : ""}`;
  const groups = [
    ["Waiting on Rigo", chats.filter((chat) => chat.needsYou)],
    ["Working", chats.filter((chat) => chat.working)],
    ["Idle", chats.filter((chat) => !chat.needsYou && !chat.working)],
  ];
  for (const [label, list] of groups) {
    if (list.length === 0) continue;
    console.log(`${label} (${list.length}):`);
    for (const chat of list) console.log(line(chat));
    console.log("");
  }
  if (chats.length === 0) console.log("No open chats.");
  const machines = body.machines ?? [];
  if (machines.length > 0)
    console.log(
      `\nMachines: ${machines.map((machine) => `${machine.machine} ${machine.online ? "online" : "offline"}, ${machine.chats?.listed ?? 0} of ${machine.chats?.sent ?? 0} chats active${machine.error ? " (report failing)" : ""}`).join(" · ")}`,
    );
  const offline = machines.filter((machine) => !machine.online);
  if (offline.length > 0)
    console.log(
      `\n(Not heard from lately, so their chats are left out: ${offline.map((machine) => machine.machine).join(", ")}.)`,
    );
}

/**
 * `hot`: Rigo's Hot notes not handled yet. `hot <id> done "<what happened>"`: mark one handled,
 * so it leaves the top of his Now.
 */
async function hot(sub, rest) {
  if (sub && sub !== "list") {
    const [action, ...words] = rest;
    const what = words.join(" ").trim();
    if (action !== "done" || !what) fail('Usage: node desk.mjs hot <id> done "<what happened>"');
    await changeNotes((doc, at) => {
      const note = doc.inbox?.[sub];
      if (!note?.hot) fail(`No Hot note ${sub}.`);
      doc.inbox[sub] = {
        ...note,
        state: note.state === "new" || note.state === "proposed" ? "filed" : note.state,
        hot: { ...note.hot, doneAt: at, what: what.slice(0, 300) },
        updatedAt: at,
      };
    });
    console.log(`Handled: ${sub} → ${what}`);
    return;
  }
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const notes = Object.values(doc.inbox ?? {}).filter((note) => note.hot && !note.hot.doneAt);
  if (notes.length === 0) {
    console.log("No Hot notes open.");
    return;
  }
  for (const note of notes) {
    console.log(`## ${note.id} · HOT since ${note.hot.at.slice(0, 16)} · ${note.app ?? "no app"}`);
    console.log(note.text);
    console.log("");
  }
}

/**
 * `feedback`: Rigo's Board feedback still waiting for a fix batch, oldest first.
 * `feedback done <id> "<what changed>"`: record how one was handled, so it leaves the list.
 */
async function feedback(sub, rest) {
  const waiting = (note) =>
    note.source === "Board feedback" && note.result?.label?.startsWith("Kept for");
  if (sub === "done") {
    const [id, ...words] = rest;
    const what = words.join(" ").trim();
    if (!id || !what) fail('Usage: node desk.mjs feedback done <id> "<what changed>"');
    await changeNotes((doc, at) => {
      const note = doc.inbox?.[id];
      if (!note || note.source !== "Board feedback") fail(`No Board feedback ${id}.`);
      doc.inbox[id] = { ...note, result: { url: null, label: what.slice(0, 300) }, updatedAt: at };
    });
    console.log(`Recorded: ${id} → ${what}`);
    return;
  }
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const notes = Object.values(doc.inbox ?? {})
    .filter(waiting)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (notes.length === 0) {
    console.log("No Board feedback waiting.");
    return;
  }
  for (const note of notes) {
    console.log(`## ${note.id} · ${note.createdAt.slice(0, 16)}`);
    console.log(note.text);
    console.log("");
  }
}

/**
 * `propose <id> <comment|new|planner|dismiss> [--item url] [--repo o/r] [--app a] [--type t]
 * [--priority p] [--title t] [--sprint s] [--feature f] [--story "As …"] [--criteria "a|b|c"] --reason r`
 */
async function propose(id, action, options) {
  const actions = ["comment", "new", "planner", "dismiss"];
  if (!id || !actions.includes(action)) {
    fail(
      `Usage: node desk.mjs propose <note id> <${actions.join("|")}> [--item <url>] [--repo <owner/repo>] [--app "<app>"] [--type <type>] [--priority <P0-P3>] [--title "<title>"] [--sprint "<sprint>"] [--feature "<feature>"] [--story "As <who>, I can <what>, so that <why>."] [--criteria "<one>|<two>"] --reason "<why>"`,
    );
  }
  const given = flags(options);
  if (action === "comment" && !/^https:\/\/github\.com\//.test(given.item ?? ""))
    fail("comment needs --item <issue or PR url>.");
  if (action === "new" && (!given.repo || !given.title)) fail("new needs --repo and --title.");
  const criteria = (given.criteria ?? "")
    .split("|")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (action === "new" && given.feature) {
    // Check the feature against the project's options, so filing doesn't drop it.
    const desk = (await call("/fleet/desk")).body ?? {};
    const app = given.app ?? null;
    const known = (desk.options?.Feature ?? []).filter(
      (name) => !app || name.startsWith(`${app} · `),
    );
    const full = given.feature.includes(" · ") ? given.feature : `${app} · ${given.feature}`;
    if (known.length && !known.includes(full)) {
      console.log(
        `"${full}" isn't a Feature on the project yet; the item will be filed without it. Known for ${app ?? "this app"}: ${known.map((name) => name.split(" · ").slice(1).join(" · ")).join(", ")}.`,
      );
    }
  }
  if (action === "new" && given.type === "Story" && criteria.length === 0) {
    console.log("A Story needs --criteria a test sheet can check, so it lands ready to build.");
  }
  let found = false;
  await changeNotes((doc, at) => {
    const note = doc.inbox?.[id];
    if (!note) return;
    found = true;
    doc.inbox[id] = {
      ...note,
      state: "proposed",
      proposal: {
        action,
        itemUrl: given.item ?? null,
        repo: given.repo ?? null,
        app: given.app ?? note.app ?? null,
        type: given.type ?? null,
        priority: given.priority ?? null,
        title: given.title ?? null,
        sprint: given.sprint ?? null,
        feature: given.feature ?? null,
        story: given.story ?? null,
        criteria,
        reason: given.reason ?? "",
      },
      updatedAt: at,
    };
  });
  if (!found) fail(`No inbox note ${id}.`);
  console.log(`Proposed for ${id}: ${action}. Rigo approves it on the Board (Now → Inbox).`);
}

/** `capture "<text>" [--who name] [--source "In person|User session|Email|Teams|Call|Other"] [--app "<app>"]`: a new inbox note. */
async function capture(text, options) {
  if (!text?.trim())
    fail(
      'Usage: node desk.mjs capture "<what was asked or reported>" [--who <name>] [--source Email] [--app "<app>"]',
    );
  const given = flags(options);
  const id = Math.random().toString(36).slice(2, 12);
  await changeNotes((doc, at) => {
    doc.inbox ??= {};
    doc.inbox[id] = {
      id,
      text: text.trim().slice(0, 4000),
      source: ["In person", "User session", "Email", "Teams", "Call", "Other"].includes(
        given.source,
      )
        ? given.source
        : "Other",
      who: given.who ?? null,
      app: given.app ?? null,
      createdAt: at,
      updatedAt: at,
      state: "new",
      proposal: null,
      result: null,
    };
  });
  console.log(`Saved to Rigo's inbox as ${id}.`);
}

const ROLES = ["today", "planner", "work", "helper", "frontend", "developer", "maintenance"];
/** The three agents of a repo page; each needs --app. */
const REPO_ROLES = ["frontend", "developer", "maintenance"];
/** Done lines a checklist keeps; older ones go (the sprint notes hold what matters). */
const DONE_KEPT = 10;

// T3 thread ids: a UUID for chats started from the sidebar, longer ids with ":" and "%" for chats
// another chat started (mcp:launch:…, thread:delegated-task:…). The Board reads the same pattern.
const THREAD_ID = /^[\w:%.-]{8,200}$/;

/** A Board chat key is `<environment id>:<thread id>`; the thread id may itself contain ":". */
const threadOfKey = (key) => key.slice(key.indexOf(":") + 1);

/** `role <today|planner|work|helper> [--app "<app>"] [--parent <thread id>] [--thread <id>]` */
async function role(value, options) {
  if (!ROLES.includes(value)) {
    fail(
      'Usage: node desk.mjs role <frontend|developer|maintenance|planner|work|helper|today> [--app "<app>"] [--parent <thread id>] [--thread <thread id>]',
    );
  }
  const given = flags(options);
  const threadId = given.thread ?? thisThread();
  if (!THREAD_ID.test(threadId)) fail("--thread needs a chat's thread id.");
  if (given.parent && !THREAD_ID.test(given.parent)) fail("--parent needs a chat's thread id.");
  if (value === "planner" && !given.app) fail("A planner needs --app: the application it plans.");
  if (REPO_ROLES.includes(value) && !given.app)
    fail(`A ${value} agent needs --app: its repo page.`);
  if (value === "helper" && !given.parent && !given.thread) {
    fail("A helper names its parent chat: --parent <thread id>.");
  }
  let app = given.app ?? null;
  const desk = app || value === "planner" ? (await call("/fleet/desk")).body : null;
  if (app) app = resolveApp(desk, app);
  // One planner per app per sprint: a new planner takes over the app's earlier one, carrying its
  // open lines over, and the earlier one becomes its helper (it hands over and stops).
  const sprint = value === "planner" ? (currentSprint(desk?.sprints)?.title ?? null) : null;
  const handedOver = [];
  await changeNotes((doc, at) => {
    const current = doc.work[threadId] ?? { items: [], next: null };
    const carried = [];
    if (value === "planner") {
      for (const [other, work] of Object.entries(doc.work)) {
        if (other === threadId || work.role !== "planner" || work.app !== app) continue;
        carried.push(...(work.plan ?? []).filter((line) => !line.done));
        doc.work[other] = { ...work, role: "helper", parent: threadId, updatedAt: at };
        handedOver.push({ threadId: other, sprint: work.sprint ?? null });
      }
    }
    doc.work[threadId] = {
      ...current,
      role: value,
      ...(app ? { app } : {}),
      ...(given.parent ? { parent: given.parent } : {}),
      ...(sprint ? { sprint } : {}),
      ...(carried.length && !current.plan?.length ? { plan: carried.slice(0, 40) } : {}),
      updatedAt: at,
    };
  });
  console.log(
    `${given.thread ? `Chat ${threadId.slice(0, 8)}` : "This chat"} is now a ${value}${app ? ` for ${app}` : ""}${sprint ? ` (${sprint})` : ""}.`,
  );
  for (const old of handedOver) {
    console.log(
      `Took over from the earlier planner ${old.threadId}${old.sprint ? ` (${old.sprint})` : ""}: its open checklist lines are now yours (plan show), and it's now your helper. Send it one queued message (t3_thread_send) asking it to hand over what isn't on the Desk and stop; read its last turns (t3_thread_read) first.`,
    );
  }
}

/**
 * \`agents [app]\`: the chats the Desk has a record of, by app and level, with what's off: no
 * planner or two, work chats on no open item, helpers with no parent. Pair it with t3_thread_list
 * to find the chats that have no record yet.
 */
async function agents(given) {
  const desk = (await call("/fleet/desk")).body;
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const only = given ? resolveApp(desk, given) : null;
  const byUrl = new Map((desk.items ?? []).map((item) => [item.url, item]));
  const rows = Object.entries(doc.work ?? {}).map(([threadId, work]) => {
    const open = (work.items ?? []).findLast((span) => span.until === null);
    const item = open ? byUrl.get(open.url) : undefined;
    return {
      threadId,
      role: work.role ?? null,
      app: work.app ?? item?.app ?? null,
      item,
      parent: work.parent ?? null,
      next: work.next ?? null,
    };
  });
  // Chats the Board knows only from how they were started or pinned: started about an app or a
  // sprint, or pinned as an app's planner, count as planners; started from an item, as work.
  const recorded = new Set(rows.map((row) => row.threadId));
  const inferred = new Map();
  for (const [key, link] of Object.entries(doc.links ?? {})) {
    const threadId = threadOfKey(key);
    if (!threadId || recorded.has(threadId)) continue;
    if (link.kind === "app" || link.kind === "sprint") {
      inferred.set(threadId, { role: "planner", app: link.app ?? null, about: link.about });
    } else if (link.kind === "item" && link.itemUrl) {
      const item = byUrl.get(link.itemUrl);
      inferred.set(threadId, {
        role: "work",
        app: item?.app ?? link.app ?? null,
        about: link.about,
        item,
      });
    }
  }
  for (const [place, pins] of Object.entries(doc.pins ?? {})) {
    if (!place.startsWith("app:")) continue;
    for (const [key, pin] of Object.entries(pins)) {
      const threadId = threadOfKey(key);
      if (!threadId || recorded.has(threadId) || !pin.pinned || pin.role !== "planner") continue;
      inferred.set(threadId, { ...inferred.get(threadId), role: "planner", app: place.slice(4) });
    }
  }
  for (const [threadId, guess] of inferred) {
    rows.push({
      threadId,
      role: guess.role,
      app: guess.app,
      item: guess.item,
      parent: null,
      next: null,
      inferred: true,
      about: guess.about,
    });
  }
  const apps = only ? [only] : [...new Set(rows.map((row) => row.app).filter(Boolean))].sort();
  for (const app of apps) {
    const mine = rows.filter((row) => row.app === app);
    console.log(`## ${app}`);
    const planners = mine.filter((row) => row.role === "planner");
    // Sprint chats and app chats both read as planners until reconciled.
    if (planners.length === 0) console.log("! No planner recorded.");
    if (planners.length > 1)
      console.log(
        `! ${planners.length} planners: keep one; make the others helpers (role helper --parent <planner>) or settle them.`,
      );
    for (const row of mine) {
      const issues = [];
      if (row.role === "work" && !row.item) issues.push("work chat on no open item");
      if (
        row.role === "work" &&
        row.item &&
        (row.item.state !== "open" || row.item.status === "Done")
      )
        issues.push("its item is done: wrap up and settle");
      if (row.role === "helper" && !row.parent) issues.push("helper with no parent");
      if (!row.role) issues.push("no role recorded");
      if (row.inferred) issues.push("record it with role … --thread " + row.threadId);
      console.log(
        `- ${row.threadId.slice(0, 8)} ${row.role ?? "?"}${row.inferred ? " (inferred, not recorded)" : ""}${row.about ? ` "${row.about.slice(0, 60)}"` : ""}${row.item ? ` on ${row.item.repo}#${row.item.number} ${row.item.title}` : ""}${row.parent ? ` (helps ${row.parent.slice(0, 8)})` : ""}${row.next ? ` · next: ${row.next}` : ""}${issues.length ? `  ! ${issues.join("; ")}` : ""}`,
      );
    }
    console.log("");
  }
  console.log(
    "Chats with no record don't show here: list them with t3_thread_list and give each a role.",
  );
}

/** How long a planner gets between automatic updates; reports in between wait and go together. */
const UPDATE_EVERY_MS = 3 * 60_000;

/** The planner a chat reports to: a helper's parent, else its app's planner. */
function plannerOf(doc, desk, threadId) {
  const work = doc.work?.[threadId];
  if (!work) return null;
  if (work.role === "helper" && work.parent) {
    const parent = doc.work?.[work.parent];
    if (parent?.role === "planner") return work.parent;
    return parent ? plannerOf(doc, desk, work.parent) : null;
  }
  const open = (work.items ?? []).findLast((span) => span.until === null);
  const app = work.app ?? desk.items?.find((item) => item.url === open?.url)?.app ?? null;
  if (!app) return null;
  const planners = Object.entries(doc.work ?? {})
    .filter(([, entry]) => entry.role === "planner" && entry.app === app)
    .sort(([, a], [, b]) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  return planners[0]?.[0] ?? null;
}

/** The last thing the chat said, from the hook's input or the end of its transcript. */
function lastMessage(input) {
  if (typeof input.last_assistant_message === "string") return input.last_assistant_message;
  try {
    const raw = NodeFS.readFileSync(input.transcript_path, "utf8").slice(-400_000);
    for (const line of raw.trim().split("\n").reverse()) {
      try {
        const entry = JSON.parse(line);
        const content = entry.message?.content;
        if (entry.type !== "assistant" || !Array.isArray(content)) continue;
        const text = content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n");
        if (text.trim()) return text;
      } catch {}
    }
  } catch {}
  return "";
}

/** One planner's waiting reports as one message. */
function digestFor(doc, desk, plannerId) {
  const byUrl = new Map((desk.items ?? []).map((item) => [item.url, item]));
  const waiting = Object.entries(doc.work ?? {}).filter(
    ([threadId, work]) =>
      work.report && !work.report.sentAt && plannerOf(doc, desk, threadId) === plannerId,
  );
  if (waiting.length === 0) return null;
  const parts = waiting.map(([threadId, work]) => {
    const open = (work.items ?? []).findLast((span) => span.until === null);
    const item = open ? byUrl.get(open.url) : null;
    const name = item
      ? `${item.repo?.split("/").pop()}#${item.number} ${item.title}`
      : `chat ${threadId}`;
    return [
      `### ${name} (${work.role ?? "work"} chat ${threadId}, ${work.report.at.slice(11, 16)} UTC)`,
      `Next: ${work.next ?? "not set"}`,
      `Said: ${work.report.text}`,
    ].join("\n");
  });
  return {
    threadIds: waiting.map(([threadId]) => threadId),
    message: [
      `[Desk update] ${waiting.length === 1 ? "A chat you run" : `${waiting.length} chats you run`} finished a turn:`,
      "",
      parts.join("\n\n"),
      "",
      "Update your checklist (plan set) if the picture changed, and act on anything that needs you. Don't reply to the chat unless it needs something. Reply here in one line, or not at all.",
    ].join("\n"),
  };
}

/**
 * `report --hook`: the Stop hook every Claude chat on a fleet machine runs at the end of a turn
 * (install-client.sh adds it). A work chat or helper's turn is recorded on the Desk for its
 * planner and sent to it, so the planner hears without the chat remembering to tell it. Returns
 * at once; the work happens in a detached process. Never fails the turn.
 */
async function reportHook() {
  if (!process.env.T3CODE_THREAD_ID) return;
  let input = {};
  try {
    input = JSON.parse(NodeFS.readFileSync(0, "utf8") || "{}");
  } catch {}
  if (input.stop_hook_active) return;
  const file = NodePath.join(NodeOS.tmpdir(), `desk-report-${process.pid}-${Date.now()}.json`);
  NodeFS.writeFileSync(file, JSON.stringify({ message: lastMessage(input) }));
  NodeChildProcess.spawn(process.execPath, [process.argv[1], "report", "--from", file], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  }).unref();
}

/** `report --from <file>` (from the hook) or `report deliver`: record this turn, then deliver. */
async function report(options) {
  const given = flags(options);
  const threadId = thisThread();
  let said = "";
  if (given.from) {
    try {
      said = JSON.parse(NodeFS.readFileSync(given.from, "utf8")).message ?? "";
      NodeFS.rmSync(given.from, { force: true });
    } catch {}
  }
  // Only chats on the Desk as work chats or helpers report; everything else stops here, cheaply.
  const before = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const role = before.work?.[threadId]?.role;
  if (role !== "work" && role !== "helper") return;
  const desk = (await call("/fleet/desk")).body ?? {};
  const plannerId = plannerOf(before, desk, threadId);
  if (!plannerId) return;
  const text = said.replace(/\s+/g, " ").trim().slice(0, 700) || "(no message)";
  await changeNotes((doc, at) => {
    // updatedAt moves too: the Board merges each chat's entry by it and would keep a stale copy.
    if (doc.work[threadId])
      doc.work[threadId] = {
        ...doc.work[threadId],
        report: { at, text, sentAt: null },
        updatedAt: at,
      };
  });
  const doc = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
  const last = Date.parse(doc.work?.[plannerId]?.updatesSentAt ?? "") || 0;
  if (Date.now() - last < UPDATE_EVERY_MS) return; // the next turn, or the Board, sends it
  const digest = digestFor(doc, desk, plannerId);
  if (!digest) return;
  const sent = NodeChildProcess.spawnSync("t3", ["thread", "send", plannerId, "-"], {
    input: digest.message,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  });
  // A planner on another machine isn't reachable from here: the Board delivers it instead.
  if (sent.status !== 0) return;
  await changeNotes((next, at) => {
    for (const id of digest.threadIds) {
      if (next.work[id]?.report)
        next.work[id] = {
          ...next.work[id],
          report: { ...next.work[id].report, sentAt: at },
          updatedAt: at,
        };
    }
    if (next.work[plannerId])
      next.work[plannerId] = { ...next.work[plannerId], updatesSentAt: at, updatedAt: at };
  });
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
  if (hook) {
    if (!threadId) return;
    let input = {};
    try {
      input = JSON.parse(NodeFS.readFileSync(0, "utf8") || "{}");
    } catch {}
    if (input.stop_hook_active) return;
    let hub = process.env.T3_FLEET_HUB_URL?.trim();
    if (!hub)
      hub = NodeFS.readFileSync(
        NodePath.join(NodeOS.homedir(), ".config", "t3-fleet", "hub-url"),
        "utf8",
      ).trim();
    const response = await fetch(
      `${new URL(hub).origin}/fleet/asks/${encodeURIComponent(threadId)}`,
      { signal: AbortSignal.timeout(4_000) },
    );
    if (!response.ok) return;
    const { asks: open } = await response.json();
    if (!Array.isArray(open) || open.length === 0) return;
    let transcript = "";
    try {
      transcript = NodeFS.readFileSync(input.transcript_path, "utf8").slice(-400_000);
    } catch {}
    const decision = stopHookDecision({
      input,
      threadId,
      asks: open,
      startedAt: turnStartedAt(transcript),
    });
    if (decision) process.stdout.write(`${JSON.stringify(decision)}\n`);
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

/** The app a repo-page command is about: --app, else this chat's app, else the repo it runs in. */
async function pageApp(given) {
  if (given.app) return resolveApp((await call("/fleet/desk")).body, given.app);
  const threadId = process.env.T3CODE_THREAD_ID;
  if (threadId) {
    const notes = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
    const mine = notes.work?.[threadId]?.app;
    if (mine) return mine;
  }
  return resolveApp((await call("/fleet/desk")).body, null);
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
      const notes = JSON.parse((await call("/fleet/desknotes")).body?.document ?? "{}");
      agent = notes.work?.[thisThread()]?.role;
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
  'Usage: node desk.mjs ticket list [--all] | show <id> | new <hotfix|question|issue|request|reconcile> "<title>" [--who "<name>"] [--channel teams|email|app|phone] [--said "<their words>"] | take <id> | step <id> "<what I did>" | summary <id> [--issue "<what happened>"] [--resolution "<what was done>"] [--procore "<ready to paste into Procore>"] | heard <id> "<more from them>" | waiting <id> you|them "<what for>" | waiting <id> working (no longer on Rigo) | branch <id> <branch> | link <id> <url> | close <id> "<how it ended>"';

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
  const summaryOf = () => {
    const parts = Object.fromEntries(
      ["issue", "resolution", "procore"]
        .filter((field) => typeof given[field] === "string" && given[field].trim())
        .map((field) => [field, given[field]]),
    );
    return Object.keys(parts).length ? { summary: parts } : null;
  };
  const bodies = {
    take: () => ({ agent: thisThread() }),
    step: () => text && { step: text },
    summary: summaryOf,
    heard: () => text && { heard: text },
    branch: () => text && { branch: text },
    link: () => text && { link: text },
    close: () => text && { close: text },
    waiting: () =>
      words[0] === "working"
        ? { state: "working" }
        : ["you", "them"].includes(words[0]) && words[1]
          ? { state: words[0], waitingFor: words.slice(1).join(" ") }
          : null,
  };
  const body = bodies[sub]?.();
  if (!body) fail(TICKET_USAGE);
  const { ticket: after } = await change(body);
  console.log(ticketLine(after));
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
  await changeNotes((doc, at) => {
    const mine = doc.work[threadId] ?? { items: [] };
    const next = { ...mine, updatedAt: at };
    if (field === "waiting") next.waitingOnRigo = value;
    else next[field] = value;
    doc.work[threadId] = next;
  });
  console.log(value ? `${field}: ${value}` : `${field} cleared.`);
}

/**
 * `chatpage show|list|add|move|mark|remove …`: a chat's Page, the markdown Rigo edits in the
 * Review tab (sections of task lines). Defaults to this chat; `--chat <thread id>` reaches another
 * chat's Page, and `move … --to <thread id>` hands a line to another chat.
 */
async function chatpage(sub, allArgs) {
  const top = allArgs.includes("--top");
  const rest = allArgs.filter((value) => value !== "--top");
  const options = flags(rest);
  const positional = rest.filter((value, index) => {
    if (value.startsWith("--")) return false;
    return !rest[index - 1]?.startsWith("--");
  });
  const chat = options.chat || process.env.T3CODE_THREAD_ID;
  const pagePath = (id, tail = "") => `/fleet/workpages/${encodeURIComponent(id)}${tail}`;
  const usage =
    'Usage: node desk.mjs chatpage show [--chat <id>] | list [--app "<app>"] | add <section> "<text>" [--top] [--chat <id>] | move "<line text or number>" <section> [--to <chat id>] [--top] [--chat <id>] | mark "<line>" open|done|failed|doing [--chat <id>] | remove "<line>" [--chat <id>] | dismiss "<line>" (with its sub-items) | comment "<line>" "<text>" | reply <comment id> "<text>" | resolve|reopen <comment id> | upload <image file> <section> ["caption"] | image <id> <file to save to>';
  if (sub === "list") {
    const query = options.app ? `?app=${encodeURIComponent(options.app)}` : "";
    const { pages } = (await call(`/fleet/workpages${query}`)).body;
    if (pages.length === 0) return console.log("No chats with a Page yet.");
    for (const page of pages) {
      const open = page.sections.reduce((sum, section) => sum + section.open, 0);
      console.log(
        `- ${page.threadId}  ${page.title ?? "(chat not open)"}${page.app ? ` · ${page.app}` : ""} · ${open} open${page.updatedAt ? ` · edited ${page.updatedAt.slice(0, 16).replace("T", " ")} by ${page.updatedBy}` : " · no Page yet"}`,
      );
    }
    return;
  }
  if (!chat) fail("Run this inside a T3 chat, or pass --chat <thread id>.");
  if (sub === "image") {
    const [id, outFile] = positional;
    if (!id || !outFile)
      fail("Usage: node desk.mjs chatpage image <image id, e.g. 0a1b…c3.png> <file to save to>");
    const response = await fetch(
      `${hubUrl()}/fleet/workpages/images/${encodeURIComponent(id.replace(/^img:/, ""))}`,
    ).catch(() => null);
    if (!response?.ok) fail("That image isn't on the hub.");
    NodeFS.writeFileSync(outFile, Buffer.from(await response.arrayBuffer()));
    return console.log(`Saved ${outFile}. Look at it with the Read tool.`);
  }
  if (sub === "upload") {
    const [file, section, ...caption] = positional;
    if (!file || !section)
      fail('Usage: node desk.mjs chatpage upload <image file> <section> ["caption"] [--chat <id>]');
    const bytes = NodeFS.readFileSync(file);
    const stored = await call("/fleet/workpages/images", {
      method: "POST",
      body: JSON.stringify({ name: NodePath.basename(file), data: bytes.toString("base64") }),
    });
    if (stored.status !== 200) fail(stored.body?.error ?? `The hub answered ${stored.status}.`);
    const name =
      NodePath.basename(file)
        .replace(/\.[^.]+$/, "")
        .replace(/[[\]()]/g, "")
        .slice(0, 24) || "image";
    const text = `${caption.join(" ")} ![${name}](img:${stored.body.id})`.trim();
    const answer = await call(pagePath(chat, "/ops"), {
      method: "POST",
      body: JSON.stringify({ op: "add", section, text, by: "agent" }),
    });
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    return console.log(`Added to ${section}: ${text}`);
  }
  if (sub === "show" || sub === undefined) {
    // Reading your own Page marks Rigo's edits as read, so the Review tab stops nudging you.
    const own = chat === process.env.T3CODE_THREAD_ID;
    const answer = await call(`${pagePath(chat)}${own ? "?reader=agent" : ""}`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const lines = answer.body.text.split("\n");
    console.log(
      `Page for chat ${chat}${answer.body.app ? ` (${answer.body.app})` : ""}, version ${answer.body.version}:\n${lines.map((line, index) => `${String(index + 1).padStart(3)}  ${line}`).join("\n")}`,
    );
    // Typed comments come first, in the order the hub's type list gives (bugs first).
    const types = answer.body.commentTypes ?? [];
    const rank = (thread) => types.find((type) => type.id === thread.type)?.order ?? 99;
    const open = (answer.body.comments ?? [])
      .filter((thread) => !thread.resolved)
      .sort((a, b) => rank(a) - rank(b));
    if (open.length > 0) {
      console.log(
        `\nOpen comments, most urgent first (answer with chatpage reply <id> "<text>", close with chatpage resolve <id>):`,
      );
      for (const thread of open) {
        const where = thread.lineNumber ? `line ${thread.lineNumber}` : "line removed";
        const type = types.find((entry) => entry.id === thread.type);
        console.log(
          `- [${thread.id}]${type ? ` ${type.label.toUpperCase()}` : ""} on ${where}: "${thread.line ?? thread.anchor}"`,
        );
        // A person's comment is new (starts the thread) or a response to you.
        thread.items.forEach((item, index) =>
          console.log(
            `    ${item.by === "agent" ? "you" : `${item.by} (${item.kind ?? (index === 0 ? "new" : "response")})`}: ${item.text.replace(/\n/g, "\n      ")}`,
          ),
        );
      }
    }
    return;
  }
  if (sub === "comment" || sub === "reply" || sub === "resolve" || sub === "reopen") {
    const [target, ...words] = positional;
    const text = words.join(" ");
    if (!target || ((sub === "comment" || sub === "reply") && !text))
      fail(
        'Usage: node desk.mjs chatpage comment "<line text or number>" "<text>" | reply <comment id> "<text>" | resolve <comment id> | reopen <comment id> [--chat <id>]',
      );
    let body;
    if (sub === "comment") {
      const page = await call(pagePath(chat));
      if (page.status !== 200) fail(page.body?.error ?? `The hub answered ${page.status}.`);
      const pageLines = page.body.text.split("\n");
      const wanted = target.trim().toLowerCase();
      const hits = /^\d+$/.test(wanted)
        ? [pageLines[Number(wanted) - 1]].filter((line) => line?.trim())
        : pageLines.filter((line) => line.toLowerCase().includes(wanted));
      if (hits.length !== 1)
        fail(
          hits.length === 0
            ? `No line matches "${target}".`
            : `${hits.length} lines match; be more specific.`,
        );
      body = { op: "new", anchor: hits[0], text };
    } else if (sub === "reply") body = { op: "reply", thread: target, text };
    else body = { op: "resolve", thread: target, resolved: sub === "resolve" };
    const answer = await call(pagePath(chat, "/comments"), {
      method: "POST",
      body: JSON.stringify({ ...body, by: "agent" }),
    });
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    return console.log(
      sub === "resolve"
        ? `Resolved ${target}.`
        : sub === "reopen"
          ? `Reopened ${target}.`
          : `Comment saved (${answer.body.thread?.id ?? target}).`,
    );
  }
  const bodies = {
    add: () => ({
      op: "add",
      section: positional[0],
      text: positional.slice(1).join(" "),
      top,
    }),
    move: () => ({
      op: "move",
      match: positional[0],
      section: positional[1],
      to: options.to,
      top,
    }),
    mark: () => ({ op: "mark", match: positional[0], state: positional[1] }),
    remove: () => ({ op: "remove", match: positional[0] }),
    dismiss: () => ({ op: "dismiss", match: positional[0] }),
  };
  if (!bodies[sub]) fail(usage);
  const answer = await call(pagePath(chat, "/ops"), {
    method: "POST",
    body: JSON.stringify({ ...bodies[sub](), by: "agent" }),
  });
  if (answer.status !== 200)
    fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}\n${usage}`);
  console.log(
    `${sub} done${answer.body.line ? `: ${answer.body.line.trim()}` : ""}${answer.body.chat !== chat ? ` (now on chat ${answer.body.chat})` : ""}.`,
  );
}

/**
 * `items`: this chat's Work Items (the Items view in Rigo's Review window): bugs, fixes and
 * features, each with comments. Agents read them, add items, move their status, post notes, test
 * cards and questions, and name the code flag the work ships behind; Rigo passes, fails, answers,
 * pins, stashes and approves release stages.
 */
async function items(sub, allArgs) {
  const usage = `Usage: node desk.mjs items [show] [--chat <thread id>]
  items add bug|fix|feature "<title>" [--details "<text>"] [--status added|sorted|agent|test|done] [--area <name>] [--link <url>]
  items status <#n> added|sorted|agent|test|done ["<note>"]
  items status <#n> waiting|parked "<reason>"   # Waiting: on whom/what. Parked: when to pick it up.
  items update <#n> [--title "…"] [--type bug|fix|feature] [--details "…"] [--link <url>]
  items note <#n> "<text>"                      # what you did, with the link to look at
  items test <#n> "<what to check>" [--pass "<what passing looks like>"] [--where phone|computer] [--replace <card id>]
  items withdraw <#n> <card id> ["<why>"]        # take back a card Rigo hasn't tested (ids in items show)
  items ask <#n> "<question>" "<choice>" "<choice>" [...]
  items unask <#n> <question id> ["<why>"]       # take back a question the chat settled (ids in items show)
  items progress <#n> planned|helper|building|merged "<one line: what's happening>"
  items foryou <#n> --next "<one or two plain lines: what Rigo does next>" [--answer "<short answer to his latest note>"]   |   items foryou <#n> --clear
  items block <#n> stuck|approval|question|issue "<what you need from Rigo>" [--options "A|B"] [--where phone|computer]   |   items unblock <#n>
  items brief <#n> [--worktree <path>] [--branch <name>]   # the helper's instructions, with its required check-ins
  items deploy start ["<first step>"] | step "<what just happened>" | done "<what went out>" [--pr <url>] | failed "<why>"
  items deploy wait "<why it's critical>" --item <#n>   # critical change: holds for Rigo's go-ahead (red on his phone)
  items deploy rollback "<what didn't come up; what you put back>"   # app didn't come up: ends the deploy, tells Rigo
  items remove <#n>`;
  const options = flags(allArgs ?? []);
  const positional = [];
  for (let index = 0; index < (allArgs ?? []).length; index += 1) {
    if (allArgs[index].startsWith("--")) index += 1;
    else positional.push(allArgs[index]);
  }
  const chat = options.chat || thisThread();
  if (!THREAD_ID.test(chat)) fail("--chat needs a chat's thread id.");
  const path = `/fleet/workitems/${encodeURIComponent(chat)}`;

  if (!sub || sub === "show") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const list = answer.body.items ?? [];
    if (list.length === 0) return console.log("No Work Items in this chat yet.");
    const modes = {
      handson:
        "Mode: HANDS-ON. Work each item yourself in this chat, one at a time; wait for his answers.",
      realtime:
        "Mode: REALTIME. Rigo keeps giving feedback: plan, hand items to background helpers, stay free for his next message; results come back as test cards. Stop each at test.",
      later:
        "Mode: LATER. Rigo saves feedback for later. Work only items marked HANDED OVER (he pressed Send, or the daily pickup ran): plan them, use background helpers, stop each at test, leave a summary note. Leave saved items alone.",
    };
    console.log(modes[answer.body.mode] ?? modes.handson);
    const deploy = (answer.body.deploys ?? []).at(-1);
    if (deploy?.status === "requested")
      console.log(
        `DEPLOY ASKED FOR (${deploy.urgency === "now" ? "now: pause at a safe point" : "when free"}): run \`items deploy start\`, the release steps with \`items deploy step\`, then \`items deploy done\`.`,
      );
    else if (deploy?.status === "running")
      console.log(`Deploy #${deploy.number} running: ${deploy.steps.at(-1)?.text ?? "started"}`);
    else if (deploy)
      console.log(`Last deploy #${deploy.number}: ${deploy.status} ${deploy.finishedAt ?? ""}`);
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
          item.progress ? `progress ${item.progress.stage} ${item.progress.at.slice(11, 16)}Z` : "",
          item.pinned ? "pinned" : "",
          item.urgent ? "urgent" : "",
          item.flagged === false
            ? "no flag: ship to the dev branch as is"
            : `flag #${item.flag?.name ?? item.id}${item.flag?.approved ? `=${item.flag.approved}` : ""}`,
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
        for (const card of item.comments.filter((c) => c.kind === "test")) {
          const result = item.comments.findLast((c) => c.kind === "result" && c.testId === card.id);
          const state = card.withdrawnAt ? "withdrawn" : (result?.outcome ?? "not tested");
          console.log(`      test card ${card.id.slice(0, 8)} (${state}): ${card.text}`);
        }
        for (const card of item.comments.filter(
          (c) => c.kind === "question" && !c.answer && !c.withdrawnAt,
        ))
          console.log(`      open question ${card.id.slice(0, 8)}: ${card.text}`);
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
    const prs = (allArgs ?? []).flatMap((arg, index) =>
      allArgs[index - 1] === "--pr" ? [arg] : [],
    );
    const item = options.item ? Number(options.item.replace(/^#/, "")) : undefined;
    const answer = await call(path, {
      method: "POST",
      body: JSON.stringify({ op: ops[action], text, prs, item, by: "agent" }),
    });
    if (answer.status !== 200)
      fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}\n${usage}`);
    return console.log(`deploy ${action} recorded.`);
  }
  if (sub === "brief") {
    const answer = await call(`${path}?reader=agent`);
    if (answer.status !== 200) fail(answer.body?.error ?? `The hub answered ${answer.status}.`);
    const item = (answer.body.items ?? []).find(
      (entry) => entry.id === ref || `#${entry.number}` === ref || String(entry.number) === ref,
    );
    if (!item) fail(`No item ${ref} in this chat.\n${usage}`);
    const desk = `node ~/.claude/skills/dev-desk/desk.mjs items`;
    const at = `--chat ${chat}`;
    const n = `#${item.number}`;
    // Commands take the bare number: an unquoted "#9" starts a shell comment.
    const num = item.number;
    const rigo = item.comments.filter((c) => c.by !== "agent").slice(-6);
    const images = [...item.images, ...rigo.flatMap((c) => c.images ?? [])];
    console.log(
      [
        `You are a helper on Work Item ${n} (${item.type}): ${item.title}`,
        "",
        item.details ? `Details:\n${item.details}` : "",
        item.right ? `Right looks like: ${item.right}` : "",
        item.link ? `Where: ${item.link}` : "",
        rigo.length
          ? `Rigo's latest feedback:\n${rigo.map((c) => `- ${c.kind === "result" ? `${c.outcome}: ` : ""}${c.text}`).join("\n")}`
          : "",
        images.length
          ? `Screenshots (save one with: node ~/.claude/skills/dev-desk/desk.mjs chatpage image <id> <file>, then read it): ${images.join(", ")}`
          : "",
        item.flagged === false
          ? "Release flag: OFF. Ship the change as is."
          : `Release flag: ON. Gate the visible change with useReleaseFlag("${item.flag?.name ?? item.id}") and add "${item.flag?.name ?? item.id}" to release-flags.json at stage "${item.flag?.approved ?? "dev"}".`,
        options.worktree ? `Work only in: ${options.worktree}` : "Work in your own worktree.",
        options.branch
          ? `Commit on branch: ${options.branch}. Don't merge, push to main, or deploy.`
          : "Commit on your own branch. Don't merge, push to main, or deploy.",
        "",
        "REQUIRED CHECK-INS (the item's page shows these to Rigo; skipping one makes the item look stalled):",
        `1. Now, before anything else: ${desk} progress ${num} building "<what you're about to do>" ${at}`,
        `2. If you can't go on (stuck, need an approval, or a question only Rigo can answer): ${desk} block ${num} stuck|approval|question "<what you need>" ${at}`,
        `   Then stop and report back; don't guess.`,
        `3. Every 15 minutes of work, or at each milestone: ${desk} progress ${num} building "<where you are>" ${at}`,
        `4. When done and the project's checks pass: ${desk} note ${num} "Done on <branch> at <sha>: <what changed, what to look at>" ${at}`,
        `   and the card's For you box: ${desk} foryou ${num} --next "<what Rigo does once it's merged, one or two plain lines>" ${at}`,
        "   Then end with: branch, commit, checks run and their result, and what passing looks like for Rigo.",
        "",
        "Never mark the item done, never post test cards (the lead does after merging), never answer for Rigo.",
      ]
        .filter((line) => line !== "")
        .join("\n"),
    );
    return;
  }
  const bodies = {
    add: () => ({
      op: "create",
      type: positional[0],
      title: positional.slice(1).join(" "),
      details: options.details,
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
    note: () => ({ op: "comment", item: ref, kind: "note", text: positional.slice(1).join(" ") }),
    test: () =>
      options.replace
        ? {
            op: "replace-test",
            item: ref,
            test: options.replace,
            text: positional[1],
            pass: options.pass,
          }
        : {
            op: "comment",
            item: ref,
            kind: "test",
            text: positional[1],
            pass: options.pass,
            ...(options.where ? { where: options.where } : {}),
          },
    withdraw: () => ({
      op: "withdraw-test",
      item: ref,
      test: positional[1],
      reason: positional.slice(2).join(" ") || undefined,
    }),
    ask: () => ({
      op: "comment",
      item: ref,
      kind: "question",
      text: positional[1],
      options: positional.slice(2),
    }),
    unask: () => ({
      op: "withdraw-question",
      item: ref,
      question: positional[1],
      reason: positional.slice(2).join(" ") || undefined,
    }),
    flag: () => ({ op: "flag", item: ref, name: positional[1] ?? null }),
    progress: () => ({
      op: "progress",
      item: ref,
      stage: positional[1],
      text: positional.slice(2).join(" "),
    }),
    block: () => ({
      op: "block",
      item: ref,
      kind: positional[1],
      text: positional.slice(2).join(" "),
      options: options.options ? options.options.split("|").map((o) => o.trim()) : undefined,
      where: options.where || undefined,
    }),
    unblock: () => ({ op: "block", item: ref, clear: true }),
    foryou: () =>
      "clear" in options
        ? { op: "foryou", item: ref, clear: true }
        : { op: "foryou", item: ref, next: options.next, answer: options.answer },
    remove: () => ({ op: "remove", item: ref }),
  };
  if (!bodies[sub]) fail(usage);
  if (sub === "add" && !["bug", "fix", "feature"].includes(positional[0])) fail(usage);
  const post = (body) =>
    call(path, { method: "POST", body: JSON.stringify({ ...body, by: "agent" }) });
  const answer = await post(bodies[sub]());
  if (answer.status !== 200)
    fail(`${answer.body?.error ?? `The hub answered ${answer.status}.`}\n${usage}`);
  const item = answer.body.item;
  if (sub === "add" && options.status && options.status !== "added") {
    const moved = await post({ op: "status", item: item.id, status: options.status });
    if (moved.status !== 200) fail(moved.body?.error ?? `The hub answered ${moved.status}.`);
  }
  console.log(
    `${sub} done: #${item.number} ${item.title}${sub === "add" && options.status ? ` (${options.status})` : ""}.`,
  );
}

const [command, first, ...rest] = process.argv.slice(2);
if (command === "context") await context(first);
else if (command === "page") await page(first, rest);
else if (command === "backlog") await backlog(first, rest);
else if (command === "records") await records(first, rest);
else if (command === "chatpage") await chatpage(first, rest);
else if (command === "items") await items(first, rest);
else if (command === "ticket") await ticket(first, rest);
else if (command === "chats") await olderChats(first, rest);
else if (command === "on" || command === "ask" || command === "waiting")
  await rosterField(command, [first, ...rest].join(" "));
else if (command === "note") await note(first, rest.join(" "));
else if (command === "focus") await focus(first, rest);
else if (command === "next") await nextStep([first, ...rest].join(" "));
else if (command === "inbox") await inbox();
else if (command === "status") await status(first);
else if (command === "feedback") await feedback(first, rest);
else if (command === "hot") await hot(first, rest);
else if (command === "role") await role(first, rest);
else if (command === "decide") await decide(first, rest);
else if (command === "decisions") await decisions(first);
else if (command === "retire") await retire(first, rest);
else if (command === "plan") await plan(first, rest);
else if (command === "option") await option(first, rest);
else if (command === "field") await field(first, rest);
else if (command === "agents") await agents(first);
else if (command === "audit") await audit(first);
else if (command === "propose") await propose(first, rest[0], rest.slice(1));
else if (command === "capture") await capture(first, rest);
else if (command === "report" && first === "--hook") await reportHook().catch(() => {});
else if (command === "asks")
  await asks([first, ...rest].filter(Boolean)).catch((error) => {
    // The hook never fails a turn; a person running it sees why.
    if (first !== "--hook") fail(String(error?.message ?? error));
  });
else if (command === "report") await report([first, ...rest]);
else
  fail(
    'Usage: node desk.mjs context [app or repo] | page [show|set …] | records [show|set <mode> …] | chatpage [show|list|add|move|mark|remove …] | items [show|add|status|update|note|test|ask|flag|remove …] | backlog [list|add|move|take|drop …] | ticket [list|show|new|take|step|summary|heard|waiting|close …] | asks [--hook] | chats [done <thread> "<where>"] | on "<text>" | ask "<prompt>" | waiting "<what>"|off | note <app or repo> "<text>" | focus <item> [--thread <id>] | next "<text>" | inbox | status [app] | hot [<id> done "<what>"] | feedback [done <id> "<what>"] | propose <id> <action> … | capture "<text>" | role <level> … | agents [app] | audit [app] | decide "<question>" … | decisions [app] | retire <id> "<why>" | plan set|show',
  );
