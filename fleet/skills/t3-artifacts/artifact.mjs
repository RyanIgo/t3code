#!/usr/bin/env node
// Publish and read fleet hub artifacts: `publish <spec.json | ->`, `read <id>`, `list`, and for
// living docs `tab`, `versions`, `restore`, `comments`, `comment`, `suggest`.
// Specs and usage are in SKILL.md. The hub address comes from T3_FLEET_HUB_URL or
// ~/.config/t3-fleet/hub-url; Tailscale identifies this machine to the hub. Node 18+.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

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
  if (!configured) {
    fail(
      "No fleet hub address. Ask the user for it, then save it with:\n" +
        "  mkdir -p ~/.config/t3-fleet && echo https://<hub>.<tailnet>.ts.net > ~/.config/t3-fleet/hub-url",
    );
  }
  try {
    return new URL(configured).origin;
  } catch {
    fail(`The fleet hub address "${configured}" isn't a URL.`);
  }
}

async function call(path, init = {}) {
  const hub = hubUrl();
  let response;
  try {
    response = await fetch(`${hub}${path}`, {
      ...init,
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    fail(`Couldn't reach the fleet hub at ${hub} (${error.cause?.code ?? error.message}).`);
  }
  const text = await response.text();
  if (!response.ok) fail(`The fleet hub answered ${response.status}: ${text.slice(0, 400)}`);
  return { hub, body: JSON.parse(text) };
}

function readSpec(arg) {
  if (!arg) fail("Usage: node artifact.mjs publish <spec.json | ->");
  const raw = arg === "-" ? NodeFS.readFileSync(0, "utf8") : NodeFS.readFileSync(arg, "utf8");
  let spec;
  try {
    spec = JSON.parse(raw);
  } catch (error) {
    fail(`The spec isn't JSON: ${error.message}`);
  }
  if (typeof spec.htmlFile === "string") {
    const base = arg === "-" ? process.cwd() : NodePath.dirname(NodePath.resolve(arg));
    spec.html = NodeFS.readFileSync(NodePath.resolve(base, spec.htmlFile), "utf8");
  }
  if (typeof spec.title !== "string" || !spec.title.trim()) fail("The spec needs a title.");
  if (Array.isArray(spec.rows)) {
    fail(
      'Test sheets are retired: post each check as a test card on the Work Item instead (dev-desk: items test <#n> "<what to do>" --build <sha> --preview <url> --pass "<what passing looks like>").',
    );
  }
  if (Array.isArray(spec.tabs)) {
    const base = arg === "-" ? process.cwd() : NodePath.dirname(NodePath.resolve(arg));
    spec.tabs = spec.tabs.map((tab) =>
      typeof tab.htmlFile === "string"
        ? {
            key: tab.key,
            title: tab.title,
            html: NodeFS.readFileSync(NodePath.resolve(base, tab.htmlFile), "utf8"),
          }
        : tab,
    );
    return spec;
  }
  if (typeof spec.html !== "string")
    fail('Give "html" or "htmlFile" (the page), or "tabs" (a living doc).');
  return spec;
}

async function publish(arg) {
  const spec = readSpec(arg);
  const threadId = process.env.T3CODE_THREAD_ID;
  const body = JSON.stringify(
    Array.isArray(spec.tabs)
      ? {
          kind: "doc",
          title: spec.title,
          tabs: spec.tabs,
          ...(spec.author ? { author: spec.author } : {}),
          ...(threadId ? { thread: { environmentId: "", threadId } } : {}),
        }
      : {
          kind: "html",
          title: spec.title,
          ...(spec.intro ? { intro: spec.intro } : {}),
          ...(spec.app ? { app: spec.app } : {}),
          ...(spec.where ? { where: spec.where } : {}),
          html: spec.html,
          ...(threadId ? { thread: { environmentId: "", threadId } } : {}),
        },
  );
  const { hub, body: saved } = spec.id
    ? await call(`/fleet/artifacts/${spec.id}`, { method: "PUT", body })
    : await call("/fleet/artifacts", { method: "POST", body });
  const url = `${hub}/a/${saved.id}`;
  console.log(
    JSON.stringify(
      {
        id: saved.id,
        version: saved.version,
        url,
        markdown: `[${spec.title}](${url})`,
      },
      null,
      2,
    ),
  );
  console.error(
    `Put the markdown link in your reply on its own line: the chat shows the page there. Keep the id to update it or read what people saved.`,
  );
}

const unescapeHtml = (value) =>
  value
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

async function read(id, args = []) {
  if (!/^[a-z0-9]{12}$/.test(id ?? "")) fail("Usage: node artifact.mjs read <id> [--tab <tab>]");
  const { hub, body: artifact } = await call(`/fleet/artifacts/${id}?read=lead`);
  const only = option(args, "--tab");
  if (only) {
    // One tab's contents: a diagram tab prints its Mermaid text, any other tab its HTML.
    const found = (artifact.tabs ?? []).find((entry) => entry.key === only);
    if (!found) fail(`No tab "${only}" in that doc.`);
    const diagram = /^\s*<pre class="mermaid"[^>]*>([\s\S]*)<\/pre>\s*$/.exec(found.html);
    console.error(
      `${found.title}: ${diagram ? "a diagram (Mermaid text)" : "HTML"}, changed in version ${found.version}; doc version ${artifact.version}.`,
    );
    console.log(diagram ? unescapeHtml(diagram[1]) : found.html);
    return;
  }
  console.log(
    JSON.stringify(
      {
        id: artifact.id,
        url: `${hub}/a/${artifact.id}`,
        title: artifact.title,
        kind: artifact.kind,
        version: artifact.version,
        ...(artifact.app ? { app: artifact.app } : {}),
        ...(artifact.kind === "doc"
          ? {
              tabs: artifact.tabs.map((tab) => ({
                key: tab.key,
                title: tab.title,
                version: tab.version,
              })),
              versions: (artifact.versions ?? []).slice(-10),
            }
          : {}),
        data: artifact.state?.data ?? null,
        submissions: (artifact.submissions ?? []).slice(-5),
        recentChanges: (artifact.history ?? []).slice(-20),
      },
      null,
      2,
    ),
  );
}

async function list() {
  const { hub, body } = await call("/fleet/artifacts");
  for (const artifact of body.artifacts) {
    console.log(`${artifact.id}  ${artifact.title}  ${hub}/a/${artifact.id}`);
  }
}

function option(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

/** One tab of a living doc replaced; --base refuses it if that tab changed since that version. */
async function tab(args) {
  const [id, key, file] = args;
  if (!/^[a-z0-9]{12}$/.test(id ?? "") || !key || !file)
    fail(
      'Usage: node artifact.mjs tab <id> <tab> <file.html | -> [--title "<tab title>"] [--author "<who you are>"] [--base <version you read>]',
    );
  const html = file === "-" ? NodeFS.readFileSync(0, "utf8") : NodeFS.readFileSync(file, "utf8");
  const base = option(args, "--base");
  const { hub, body } = await call(`/fleet/artifacts/${id}/tabs/${key}`, {
    method: "POST",
    body: JSON.stringify({
      html,
      ...(option(args, "--title") ? { title: option(args, "--title") } : {}),
      ...(option(args, "--author") ? { author: option(args, "--author") } : {}),
      ...(base ? { baseVersion: Number(base) } : {}),
    }),
  });
  console.log(
    JSON.stringify(
      {
        id,
        tab: key,
        version: body.version,
        unchanged: body.unchanged === true,
        ...(body.suggested ? { suggested: body.suggested } : {}),
        url: `${hub}/a/${id}`,
      },
      null,
      2,
    ),
  );
  if (body.suggested)
    console.error(
      "That tab has words Rigo or someone wrote, so your write went in as a suggestion he accepts or turns down; the text is unchanged until he does. Smaller changes read better: suggest <id> <tab> --find … --replace ….",
    );
}

/** A diagram tab written from Mermaid text; over Rigo's words it goes in as a suggestion. */
async function diagram(args) {
  const [id, key, file] = args;
  if (!/^[a-z0-9]{12}$/.test(id ?? "") || !key || !file)
    fail(
      'Usage: node artifact.mjs diagram <id> <tab> <file.mmd | -> [--title "<tab title>"] [--author "<who you are>"] [--base <version you read>]',
    );
  const text = file === "-" ? NodeFS.readFileSync(0, "utf8") : NodeFS.readFileSync(file, "utf8");
  if (
    !/^\s*(?:%%.*\n\s*)*(flowchart|graph|sequenceDiagram|stateDiagram|erDiagram|classDiagram)\b/.test(
      text,
    )
  )
    fail("That isn't Mermaid text: start it with flowchart LR (or graph, sequenceDiagram, …).");
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const piped = NodeOS.tmpdir() + `/artifact-diagram-${process.pid}.html`;
  NodeFS.writeFileSync(piped, `<pre class="mermaid">${escaped}</pre>`);
  try {
    await tab([id, key, piped, ...args.slice(3)]);
  } finally {
    NodeFS.rmSync(piped, { force: true });
  }
}

/** The doc's comment threads and open suggestions, newest last. */
async function comments(args) {
  const [id] = args;
  if (!/^[a-z0-9]{12}$/.test(id ?? "")) fail("Usage: node artifact.mjs comments <id> [--all]");
  const all = args.includes("--all");
  const { body } = await call(`/fleet/artifacts/${id}/comments`);
  const threads = body.comments.filter((c) => !c.parent_id && (all || !c.resolved_at));
  for (const thread of threads) {
    console.log(
      `thread ${thread.comment_id}  [${thread.tab}]${thread.resolved_at ? " (resolved)" : ""}  on "${thread.quote}"`,
    );
    for (const c of [thread, ...body.comments.filter((r) => r.parent_id === thread.comment_id)])
      console.log(`  ${c.at}  ${c.author ?? c.by}: ${c.body}`);
  }
  const open = body.suggestions.filter((s) => all || s.status === "open");
  for (const s of open)
    console.log(
      `suggestion ${s.suggestion_id}  [${s.tab}] ${s.status}  by ${s.author ?? s.by}: ${s.channel === "tab" ? "the whole tab" : `"${s.quote}" -> "${s.replacement}"`}`,
    );
  if (threads.length + open.length === 0)
    console.log(all ? "No comments or suggestions." : "No open comments or suggestions.");
}

/** A reply on a thread, or a new comment on words in a tab. */
async function comment(args) {
  const [id, maybeTab] = args;
  const reply = option(args, "--reply");
  const on = option(args, "--on");
  const named = new Set(["--reply", "--on", "--author"]);
  const free = args.slice(1).filter((arg, at, list) => !named.has(arg) && !named.has(list[at - 1]));
  const text = reply ? free[0] : free[1];
  if (!/^[a-z0-9]{12}$/.test(id ?? "") || !text || (!reply && (!maybeTab || !on)))
    fail(
      'Usage: node artifact.mjs comment <id> --reply <thread id> "<text>" [--author "<who you are>"]\n   or: node artifact.mjs comment <id> <tab> --on "<exact words>" "<text>" [--author "<who you are>"]',
    );
  const { body } = await call(`/fleet/artifacts/${id}/comments`, {
    method: "POST",
    body: JSON.stringify({
      body: text,
      ...(reply ? { parent: reply } : { tab: maybeTab, quote: on }),
      ...(option(args, "--author") ? { author: option(args, "--author") } : {}),
    }),
  });
  console.log(
    JSON.stringify(
      {
        comment: body.comment.comment_id,
        thread: body.comment.parent_id ?? body.comment.comment_id,
      },
      null,
      2,
    ),
  );
}

/** An edit Rigo accepts or turns down: these exact words in the tab replaced by new ones. */
async function suggest(args) {
  const [id, key] = args;
  const find = option(args, "--find");
  const replace = option(args, "--replace");
  if (!/^[a-z0-9]{12}$/.test(id ?? "") || !key || !find || replace === undefined)
    fail(
      'Usage: node artifact.mjs suggest <id> <tab> --find "<exact words>" --replace "<new words>" [--note "<why, a line>"] [--reply <thread id>] [--author "<who you are>"]',
    );
  const author = option(args, "--author");
  const { body } = await call(`/fleet/artifacts/${id}/suggestions`, {
    method: "POST",
    body: JSON.stringify({
      tab: key,
      find,
      replace,
      ...(option(args, "--note") ? { note: option(args, "--note") } : {}),
      ...(author ? { author } : {}),
    }),
  });
  const thread = option(args, "--reply");
  if (thread)
    await call(`/fleet/artifacts/${id}/comments`, {
      method: "POST",
      body: JSON.stringify({
        parent: thread,
        body: `Suggested an edit: "${find}" -> "${replace}"${option(args, "--note") ? ` (${option(args, "--note")})` : ""}. Accept or turn it down beside the text.`,
        ...(author ? { author } : {}),
      }),
    });
  console.log(
    JSON.stringify({ suggestion: body.suggestion.suggestion_id, status: "open" }, null, 2),
  );
}

async function versions(id) {
  if (!/^[a-z0-9]{12}$/.test(id ?? "")) fail("Usage: node artifact.mjs versions <id>");
  const { body } = await call(`/fleet/artifacts/${id}/versions`);
  for (const v of body.versions)
    console.log(
      `v${v.version}  ${v.at}  ${v.author ?? v.by}  ${v.change}${v.tab ? ` ${v.tab}` : ""}${v.restoredFrom ? ` from v${v.restoredFrom}` : ""}`,
    );
}

async function restore(args) {
  const [id, version] = args;
  if (!/^[a-z0-9]{12}$/.test(id ?? "") || !/^\d+$/.test(version ?? ""))
    fail('Usage: node artifact.mjs restore <id> <version> [--author "<who you are>"]');
  const { body } = await call(`/fleet/artifacts/${id}/restore`, {
    method: "POST",
    body: JSON.stringify({
      version: Number(version),
      ...(option(args, "--author") ? { author: option(args, "--author") } : {}),
    }),
  });
  console.log(JSON.stringify(body, null, 2));
}

const [command, arg, ...rest] = process.argv.slice(2);
if (command === "publish") await publish(arg);
else if (command === "read") await read(arg, rest);
else if (command === "list") await list();
else if (command === "tab") await tab([arg, ...rest]);
else if (command === "diagram") await diagram([arg, ...rest]);
else if (command === "versions") await versions(arg);
else if (command === "restore") await restore([arg, ...rest]);
else if (command === "comments") await comments([arg, ...rest]);
else if (command === "comment") await comment([arg, ...rest]);
else if (command === "suggest") await suggest([arg, ...rest]);
else
  fail(
    "Usage: node artifact.mjs publish <spec.json | -> | read <id> [--tab <tab>] | list | tab <id> <tab> <file> | diagram <id> <tab> <file.mmd> | versions <id> | restore <id> <version> | comments <id> | comment <id> … | suggest <id> <tab> …",
  );
