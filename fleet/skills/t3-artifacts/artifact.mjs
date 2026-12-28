#!/usr/bin/env node
// Publish and read fleet hub artifacts: `publish <spec.json | ->`, `read <id>`, `list`, and for
// living docs `tab`, `versions`, `restore`.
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

async function read(id) {
  if (!/^[a-z0-9]{12}$/.test(id ?? "")) fail("Usage: node artifact.mjs read <id>");
  const { hub, body: artifact } = await call(`/fleet/artifacts/${id}?read=lead`);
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
        url: `${hub}/a/${id}`,
      },
      null,
      2,
    ),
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
else if (command === "read") await read(arg);
else if (command === "list") await list();
else if (command === "tab") await tab([arg, ...rest]);
else if (command === "versions") await versions(arg);
else if (command === "restore") await restore([arg, ...rest]);
else
  fail(
    "Usage: node artifact.mjs publish <spec.json | -> | read <id> | list | tab <id> <tab> <file> | versions <id> | restore <id> <version>",
  );
