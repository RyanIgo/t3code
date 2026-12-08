#!/usr/bin/env node
// Fleet hub: serves the hosted fleet UI, the shared documents (connection catalog, board) and
// artifacts (test sheets and pages agents publish, at /a/<id>). Listens on loopback behind
// `tailscale serve`, which adds the caller's `Tailscale-User-Login`. HUB_OWNERS may use all of it;
// HUB_GUESTS may only open and fill in artifacts. Node 20+, no dependencies. See fleet/README.md.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { auditDesk, tidyChanges } from "./audit.mjs";
import { chatPresence, chatSummary, rosterWithPresence } from "./chatSummary.mjs";
import { sidebarView } from "./sidebarView.mjs";
import { isTailnetUrl, pingApp } from "./appPing.mjs";
import {
  addLine,
  defaultPage,
  MAX_PAGE_CHARS,
  IMAGE_ID,
  IMAGE_MIME,
  MAX_IMAGE_BYTES,
  markLine,
  mergeText,
  moveLine,
  removeLine,
  sectionCounts,
  sniffImage,
  changeComments,
  COMMENT_TYPES,
  dismissLine,
  placeComments,
} from "./workPage.mjs";
import { itemsHome } from "./itemsHome.mjs";
import { needsList } from "./needs.mjs";
import { phoneNow, snoozeRow } from "./phoneNow.mjs";
import { activeReminders, changeReminder } from "./reminders.mjs";
import { chatAsks, planSettleWake, tagMaybeSettled } from "./staleAsks.mjs";
import { handoversDue, planHandovers } from "./backlogQueue.mjs";
import {
  changeItems,
  itemsView,
  markAgentRead,
  planWake,
  resettleAll,
  wakeDue,
} from "./workItems.mjs";
import { DEFAULT_LIVE_APPS, liveCheck } from "./liveCheck.mjs";
import {
  AGENT_MODES,
  applySeeds,
  currentChat,
  getRecord,
  migrateRecords,
  RECORD_SEEDS,
  recordList,
  recordOfChat,
  updateRecord,
} from "./records.mjs";
import { createConnector } from "./connector.mjs";
import { createDesk } from "./desk.mjs";
import { openNotesDb } from "./notesDb.mjs";
import {
  addBacklogItem,
  addTicket,
  homeView,
  machineCheck,
  olderChats,
  otherChats,
  projectList,
  projectView,
  reconcileChat,
  setAgentRole,
  ticketList,
  liveAgentChat,
  updateBacklogItem,
  orderBacklog,
  updateProject,
  updateTicket,
} from "./projects.mjs";

const PORT = Number(process.env.HUB_PORT ?? 3790);
// The Dev Desk connector's own port, published by `tailscale funnel`; only connector paths answer.
const CONNECTOR_PORT = Number(process.env.HUB_CONNECTOR_PORT ?? 3791);
const WEB_ROOT = NodePath.resolve(process.env.HUB_WEB ?? "./web");
const DATA_ROOT = NodePath.resolve(process.env.HUB_DATA ?? "./data");
const OWNERS = new Set(
  (process.env.HUB_OWNERS ?? "")
    .split(",")
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean),
);
const GUESTS = new Set(
  (process.env.HUB_GUESTS ?? "")
    .split(",")
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean),
);
const HISTORY_DIR = NodePath.join(DATA_ROOT, "history");
const ARTIFACT_DIR = NodePath.join(DATA_ROOT, "artifacts");
const ARTIFACT_HISTORY_KEEP = 200;
// Each shared document: its file, and the check a saved document must pass.
const DOCUMENTS = {
  catalog: (parsed) => Array.isArray(parsed?.targets),
  board: (parsed) => Array.isArray(parsed?.cards),
  // Dev Desk notes: per-app agent notes, sprint goals and notes (see apps/web …/deskNotes.logic.ts).
  desknotes: (parsed) => typeof parsed?.apps === "object" && parsed.apps !== null,
};
const HISTORY_KEEP = 20;
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function log(message, extra = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...extra }));
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

// Open Boards listen here (Server-Sent Events) and refetch what changed instead of polling.
const listeners = new Set();
/** Every artifact as the Board lists it: what each sheet tests, its counts and whose turn. */
async function artifactSummaries() {
  await NodeFSP.mkdir(ARTIFACT_DIR, { recursive: true, mode: 0o700 });
  const files = (await NodeFSP.readdir(ARTIFACT_DIR)).filter((f) => f.endsWith(".json"));
  const list = [];
  for (const file of files) {
    const artifact = await readArtifact(file.slice(0, -5));
    if (!artifact) continue;
    list.push({
      id: artifact.id,
      title: artifact.title,
      kind: artifact.kind,
      thread: artifact.thread,
      version: artifact.version,
      updatedAt: artifact.updatedAt,
      ...(artifact.kind === "sheet"
        ? {
            counts: sheetCounts(artifact),
            submittedAt: artifact.submissions?.at(-1)?.at ?? null,
            // For Now: a Live sheet on production waits until its change is deployed.
            env: artifact.where?.env ?? null,
            closedAt: artifact.closedAt ?? null,
            // Older sheets came before the start command was required.
            runnable: Boolean(artifact.app?.start) || artifact.checklist === true,
            appUrl: typeof artifact.app?.url === "string" ? artifact.app.url : null,
          }
        : {}),
    });
  }
  return list;
}

function broadcast(topic, data = {}) {
  const line = `event: ${topic}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) res.write(line);
}
function handleEvents(req, res) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    // no-transform: a compressing proxy (the dev server's, #7) would hold events back to fill
    // its buffer; this tells it, and any other, to pass the stream through untouched.
    "cache-control": "no-store, no-transform",
    // Proxies must pass each event on as it's written.
    "x-accel-buffering": "no",
  });
  res.write(`retry: 5000\nevent: hello\ndata: {}\n\n`);
  listeners.add(res);
  const beat = setInterval(() => res.write(": beat\n\n"), 25_000);
  req.on("close", () => {
    clearInterval(beat);
    listeners.delete(res);
  });
}

// The Dev Desk notes live in SQLite (notesDb.mjs); opened at start-up, after the data folder.
let notes = null;

/** The caller's Tailscale login, or null. Only `tailscale serve` on this machine sets it. */
function callerLogin(req) {
  const login = req.headers["tailscale-user-login"];
  return typeof login === "string" && login.trim() !== "" ? login.trim().toLowerCase() : null;
}

const documentFile = (name) => NodePath.join(DATA_ROOT, `${name}.json`);

async function readDocument(name) {
  try {
    return JSON.parse(await NodeFSP.readFile(documentFile(name), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT")
      return { version: 0, updatedAt: null, updatedBy: null, document: null };
    throw error;
  }
}

async function writeDocument(name, record) {
  await NodeFSP.mkdir(HISTORY_DIR, { recursive: true, mode: 0o700 });
  const file = documentFile(name);
  const tmp = `${file}.${process.pid}.tmp`;
  await NodeFSP.writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
  await NodeFSP.rename(tmp, file);
  await NodeFSP.writeFile(
    NodePath.join(HISTORY_DIR, `${name}-${String(record.version).padStart(6, "0")}.json`),
    JSON.stringify(record),
    { mode: 0o600 },
  );
  const kept = (await NodeFSP.readdir(HISTORY_DIR))
    .filter((entry) => entry.startsWith(`${name}-`))
    .sort();
  for (const entry of kept.slice(0, Math.max(0, kept.length - HISTORY_KEEP))) {
    await NodeFSP.rm(NodePath.join(HISTORY_DIR, entry), { force: true });
  }
}

function readBody(req, max = MAX_CATALOG_BYTES) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// Writes are serialized so two devices saving at once cannot both pass the version check.
let writeQueue = Promise.resolve();

async function handleDocument(name, req, res, login) {
  if (req.method === "GET") {
    const record = name === "desknotes" ? notes.read() : await readDocument(name);
    send(res, 200, record);
    return;
  }
  if (req.method !== "PUT") {
    send(res, 405, { error: "method-not-allowed" }, { allow: "GET, PUT" });
    return;
  }
  const body = JSON.parse(await readBody(req));
  if (typeof body?.document !== "string" || !Number.isInteger(body?.baseVersion)) {
    send(res, 400, { error: "expected { baseVersion: number, document: string }" });
    return;
  }
  const parsed = JSON.parse(body.document);
  if (!DOCUMENTS[name](parsed)) {
    send(res, 400, { error: `not a ${name} document` });
    return;
  }
  if (name === "desknotes") {
    const outcome = notes.save({ baseVersion: body.baseVersion, document: parsed, by: login });
    if (outcome.conflict) {
      send(res, 409, { error: "version-conflict", ...outcome.conflict });
      return;
    }
    send(res, 200, outcome.saved);
    return;
  }
  const result = (writeQueue = writeQueue.then(async () => {
    const current = await readDocument(name);
    if (current.version !== body.baseVersion) return { conflict: current };
    const next = {
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: login,
      document: body.document,
    };
    await writeDocument(name, next);
    return { saved: next };
  }));
  const outcome = await result;
  if (outcome.conflict) {
    send(res, 409, { error: "version-conflict", ...outcome.conflict });
    return;
  }
  log(`${name} saved`, { version: outcome.saved.version, by: login });
  send(res, 200, { version: outcome.saved.version, updatedAt: outcome.saved.updatedAt });
}

// Pictures attached to inbox notes: images only, kept in the data folder, served to owners.
const FILES_DIR = NodePath.join(DATA_ROOT, "files");
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
};

async function handleFiles(pathname, req, res) {
  if (pathname === "/fleet/files" && req.method === "POST") {
    const type = String(req.headers["content-type"] ?? "")
      .split(";")[0]
      .trim();
    const ext = IMAGE_TYPES[type];
    if (!ext) {
      send(res, 415, { error: "Only images (PNG, JPEG, GIF, WebP, HEIC) can be attached." });
      return true;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_FILE_BYTES) {
        send(res, 413, { error: "Pictures can be up to 8 MB." });
        return true;
      }
      chunks.push(chunk);
    }
    const name = `${NodeCrypto.randomBytes(9).toString("hex")}.${ext}`;
    await NodeFSP.mkdir(FILES_DIR, { recursive: true, mode: 0o700 });
    await NodeFSP.writeFile(NodePath.join(FILES_DIR, name), Buffer.concat(chunks), { mode: 0o600 });
    send(res, 200, { path: `/fleet/files/${name}` });
    return true;
  }
  const file = pathname.match(/^\/fleet\/files\/([a-f0-9]{18}\.(png|jpg|gif|webp|heic))$/);
  if (file && req.method === "GET") {
    try {
      const data = await NodeFSP.readFile(NodePath.join(FILES_DIR, file[1]));
      const type = Object.entries(IMAGE_TYPES).find(([, ext]) => ext === file[2])?.[0];
      res.writeHead(200, {
        "content-type": type ?? "application/octet-stream",
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      });
      res.end(data);
    } catch {
      send(res, 404, { error: "not-found" });
    }
    return true;
  }
  return false;
}

async function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Method not allowed");
    return;
  }
  const path = decodeURIComponent(new URL(req.url, "http://hub").pathname);
  const candidate = NodePath.normalize(NodePath.join(WEB_ROOT, path));
  const inside = candidate === WEB_ROOT || candidate.startsWith(WEB_ROOT + NodePath.sep);
  let file = inside ? candidate : null;
  if (file) {
    const info = await NodeFSP.stat(file).catch(() => null);
    if (info?.isDirectory()) file = NodePath.join(file, "index.html");
    else if (!info) file = null;
  }
  // Client-side routes (/pair, /<environment>/<thread>, …) all load the app shell.
  const isAsset = file !== null && !file.endsWith("index.html");
  if (!file) file = NodePath.join(WEB_ROOT, "index.html");
  const info = await NodeFSP.stat(file).catch(() => null);
  if (!info) {
    send(res, 503, "The hub has no UI deployed yet.");
    return;
  }
  res.writeHead(200, {
    "content-type": MIME[NodePath.extname(file)] ?? "application/octet-stream",
    "content-length": info.size,
    "cache-control":
      isAsset && file.includes(`${NodePath.sep}assets${NodePath.sep}`)
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  NodeFS.createReadStream(file).pipe(res);
}

// An artifact is a page an agent publishes (a test sheet or its own HTML) plus what people did on
// it: row results or saved page state, submissions, and who changed what. Agents publish through
// their T3 server; people open /a/<id> inline in a chat, in the Review window, or on their own.

const ARTIFACT_ID = /^[a-z0-9]{12}$/;
// The sheet page and T3's page theme, built from packages/shared by fleet/deploy-hub.sh.
const ARTIFACT_ASSETS = (() => {
  try {
    return JSON.parse(
      NodeFS.readFileSync(new URL("./artifact-assets.json", import.meta.url), "utf8"),
    );
  } catch {
    return { sheetHtml: null, themeHead: "" };
  }
})();
const MAX_ARTIFACT_BYTES = 1024 * 1024;
const MAX_NOTE = 4000;

const isGuestPath = (pathname) =>
  /^\/a\/[a-z0-9]{12}$/.test(pathname) ||
  /^\/fleet\/artifacts\/[a-z0-9]{12}(?:\/(?:state|submit|files))?$/.test(pathname) ||
  /^\/fleet\/artifacts\/[a-z0-9]{12}\/files\/[a-f0-9]{18}\.(?:png|jpg|gif|webp|heic)$/.test(
    pathname,
  ) ||
  pathname === "/fleet/whoami";

const artifactFile = (id) => NodePath.join(ARTIFACT_DIR, `${id}.json`);

async function readArtifact(id) {
  try {
    return JSON.parse(await NodeFSP.readFile(artifactFile(id), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeArtifact(artifact) {
  await NodeFSP.mkdir(ARTIFACT_DIR, { recursive: true, mode: 0o700 });
  const file = artifactFile(artifact.id);
  const tmp = `${file}.${process.pid}.tmp`;
  await NodeFSP.writeFile(tmp, JSON.stringify(artifact), { mode: 0o600 });
  await NodeFSP.rename(tmp, file);
  broadcast("sheets", { id: artifact.id });
  statusChanged();
}

// Pages may be opened from a chat on another origin, so the artifact API answers any origin.
// It carries no credentials: tailscale serve identifies the caller by machine.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "600",
};

const isWebUrl = (value) => {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

/** Links for review: `url` and/or `links: [{ url, label? }]`, web URLs only, at most 10. */
function cleanLinks(source) {
  const links = [];
  if (isWebUrl(source?.url)) links.push({ url: source.url });
  for (const link of Array.isArray(source?.links) ? source.links : []) {
    if (!isWebUrl(link?.url)) continue;
    links.push({
      url: link.url,
      ...(typeof link.label === "string" && link.label.trim()
        ? { label: link.label.trim().slice(0, 120) }
        : {}),
    });
  }
  return links.slice(0, 10);
}

/** The app under review: its URL and the one-line command that starts it again. */
function cleanApp(app) {
  if (!isWebUrl(app?.url)) return null;
  return {
    url: app.url,
    ...(typeof app.start === "string" && app.start.trim()
      ? { start: app.start.trim().slice(0, 1000) }
      : {}),
    ...(typeof app.machine === "string" && app.machine.trim()
      ? { machine: app.machine.trim().slice(0, 120) }
      : {}),
  };
}

const CHECK_TYPES = new Set(["verify", "workflow", "data", "reconcile"]);

/** Where a test runs: Dev (a machine or staging) or Live (production data), and why. */
function cleanWhere(where) {
  if (where?.env !== "dev" && where?.env !== "live") return null;
  return {
    env: where.env,
    ...(typeof where.why === "string" && where.why.trim()
      ? { why: where.why.trim().slice(0, 300) }
      : {}),
  };
}

function cleanRows(rows) {
  if (!Array.isArray(rows)) return null;
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (typeof row?.id !== "string" || typeof row?.title !== "string" || seen.has(row.id)) {
      return null;
    }
    seen.add(row.id);
    const links = cleanLinks(row);
    out.push({
      id: row.id.slice(0, 80),
      title: row.title.slice(0, 500),
      ...(links.length > 0 ? { links } : {}),
      ...(typeof row.detail === "string" ? { detail: row.detail.slice(0, 4000) } : {}),
      ...(typeof row.group === "string" ? { group: row.group.slice(0, 120) } : {}),
      // Check cards (Board contract, 2026-11-28): what kind of check, where to go, the steps, and
      // what passing looks like. Older sheets without them render as before.
      ...(CHECK_TYPES.has(row.type) ? { type: row.type } : {}),
      ...(typeof row.goTo === "string" && /^https?:\/\/\S+$/.test(row.goTo)
        ? { goTo: row.goTo.slice(0, 2000) }
        : {}),
      ...(Array.isArray(row.steps)
        ? {
            steps: row.steps
              .filter((step) => typeof step === "string" && step.trim())
              .slice(0, 10)
              .map((step) => step.trim().slice(0, 300)),
          }
        : {}),
      ...(typeof row.pass === "string" && row.pass.trim()
        ? { pass: row.pass.trim().slice(0, 500) }
        : {}),
      // Set by the chat when it fixed this check: what changed, so Rigo knows what to re-test.
      ...(typeof row.retest === "string" && row.retest.trim()
        ? { retest: row.retest.trim().slice(0, 1000) }
        : {}),
    });
  }
  return out;
}

const SHEET_STATUSES = new Set(["pass", "fail", "skip", "blocked"]);

/** What an artifact looks like to a reader: no page HTML, state and history included. */
function artifactSummary(artifact) {
  const { html: _html, ...rest } = artifact;
  return rest;
}

function sheetCounts(artifact) {
  const counts = {
    total: artifact.rows?.length ?? 0,
    pass: 0,
    fail: 0,
    skip: 0,
    blocked: 0,
    retest: 0,
    // Rows Rigo answered with a note instead of pass/fail: feedback, not a check still to do.
    noted: 0,
  };
  for (const row of artifact.rows ?? []) {
    const result = artifact.state?.rows?.[row.id];
    const status = result?.status;
    if (status && counts[status] !== undefined) counts[status] += 1;
    else if (!status && result?.note?.trim()) counts.noted += 1;
    // A fixed check Rigo hasn't looked at again yet.
    if (row.retest && !status) counts.retest += 1;
  }
  return counts;
}

function pushHistory(artifact, entry) {
  artifact.history = [...(artifact.history ?? []), entry].slice(-ARTIFACT_HISTORY_KEEP);
}

/** The artifact's page with what it needs to talk back to the hub. Served sandboxed (see below). */
function artifactPage(artifact) {
  const boot = JSON.stringify({
    id: artifact.id,
    kind: artifact.kind,
    title: artifact.title,
    version: artifact.version,
    intro: artifact.intro ?? null,
    app: artifact.app ?? null,
    where: artifact.where ?? null,
    rows: artifact.rows ?? null,
    state: artifact.state ?? null,
    submittedAt: artifact.submissions?.at(-1)?.at ?? null,
  }).replace(/</g, "\\u003c");
  const script = `<script>window.__T3_ARTIFACT__=${boot};</script><script>${ARTIFACT_BRIDGE}</script>`;
  let html =
    artifact.kind === "sheet"
      ? (ARTIFACT_ASSETS.sheetHtml ?? "<!doctype html><p>Redeploy the hub to show test sheets.</p>")
      : artifact.html;
  if (artifact.kind === "html" && !html.includes('id="t3-theme"')) {
    const at = /<head(?:\s[^>]*)?>/i.exec(html);
    html = at
      ? html.slice(0, at.index + at[0].length) +
        ARTIFACT_ASSETS.themeHead +
        html.slice(at.index + at[0].length)
      : `<!doctype html><head>${ARTIFACT_ASSETS.themeHead}</head>${html}`;
  }
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + script + html.slice(at);
  }
  return script + html;
}

// `t3.state`, `t3.save(state)`, `t3.submit(text, data)` and `t3.onChange(fn)` for artifact pages.
// Saves go to the hub; a submit also reaches the chat the page is shown in, as a page message.
const ARTIFACT_BRIDGE = `(function(){var A=window.__T3_ARTIFACT__,base=new URL(location.href).origin+"/fleet/artifacts/"+A.id,fns=[],n=0;
function call(path,method,body){return fetch(base+path,{method:method,headers:{"content-type":"text/plain"},body:body===undefined?undefined:JSON.stringify(body)}).then(function(r){if(!r.ok)throw new Error("hub "+r.status);return r.json();});}
function toChat(text,data){if(window.parent===window)return Promise.resolve(false);return new Promise(function(done){var id="t3a-"+(++n);function on(e){var m=e.data;if(m&&m.type==="t3-page:result"&&m.id===id){removeEventListener("message",on);done(m.ok===true);}}addEventListener("message",on);parent.postMessage({type:"t3-page:send",id:id,text:text,data:data},"*");setTimeout(function(){removeEventListener("message",on);done(false);},8000);});}
function refresh(){return call("","GET").then(function(a){if(a.version!==A.version){location.reload();return;}if(JSON.stringify(a.state)!==JSON.stringify(A.state)){A.state=a.state;fns.forEach(function(f){f(A.state);});}}).catch(function(){});}
setInterval(function(){if(document.visibilityState==="visible")refresh();},15000);document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")refresh();});
window.t3artifact={get state(){return A.state;},id:A.id,rows:A.rows,title:A.title,intro:A.intro,app:A.app,where:A.where,submittedAt:A.submittedAt,
save:function(value){return call("/state","POST",A.kind==="sheet"?value:{data:value}).then(function(a){A.state=a.state;return a.state;});},
submit:function(text,data){return call("/submit","POST",{text:text}).then(function(){return toChat(text,data);}).then(function(chat){return{saved:true,chat:chat};});},
onChange:function(f){fns.push(f);},
upload:function(file){return fetch(base+"/files?type="+encodeURIComponent(file.type),{method:"POST",headers:{"content-type":"text/plain"},body:file}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||("hub "+r.status));return new URL(location.href).origin+j.path;});});}};})();`;

async function readJsonBody(req) {
  const raw = await readBody(req);
  if (Buffer.byteLength(raw) > MAX_ARTIFACT_BYTES) {
    throw Object.assign(new Error("too large"), { status: 413 });
  }
  return JSON.parse(raw);
}

let artifactQueue = Promise.resolve();
const serialized = (task) => (artifactQueue = artifactQueue.then(task, task));

async function handleArtifacts(pathname, req, res, login, owner) {
  const page = pathname.match(/^\/a\/([a-z0-9]{12})$/);
  if (page) {
    const artifact = await readArtifact(page[1]);
    if (!artifact) {
      send(res, 404, "No artifact here. It may have been removed.");
      return true;
    }
    // An owner opening a sheet in its own tab lands on the Board's Test page (the sheet with its
    // chat, terminal and the app beside it). Embedded copies and ?plain still get the bare sheet.
    if (
      owner &&
      artifact.kind === "sheet" &&
      req.headers["sec-fetch-dest"] === "document" &&
      !new URL(req.url, "http://hub").searchParams.has("plain")
    ) {
      res.writeHead(302, {
        location: `/board#desk=test&sheet=${artifact.id}`,
        "cache-control": "no-store",
      });
      res.end();
      return true;
    }
    const body = artifactPage(artifact);
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // Agent-written HTML on the hub's origin: the sandbox gives it an opaque origin, so it can
      // never read the catalog (machine sign-ins) or anything else owners can reach.
      // allow-popups-to-escape-sandbox: a tab the page opens (the Board's Test page, the app,
      // a PR) is a normal page, not one stuck with this page's opaque origin.
      "content-security-policy":
        "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
    return true;
  }
  if (!pathname.startsWith("/fleet/artifacts")) return false;
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return true;
  }
  const reply = (status, body) => send(res, status, body, CORS);
  if (pathname === "/fleet/artifacts") {
    if (!owner) return (reply(403, { error: "owners only" }), true);
    if (req.method === "GET") {
      const list = await artifactSummaries();
      reply(200, {
        artifacts: list.sort((a, b) => String(b.updatedAt).localeCompare(a.updatedAt)),
      });
      return true;
    }
    if (req.method !== "POST") return (reply(405, { error: "method-not-allowed" }), true);
    const id = NodeCrypto.randomBytes(6).toString("hex");
    return publishArtifact(id, true, req, reply, login);
  }
  // Pictures pasted into a sheet's notes: kept beside the artifact, readable by anyone who can
  // open the sheet. Sent as text/plain so the sandboxed page needs no preflight.
  const fileUpload = pathname.match(/^\/fleet\/artifacts\/([a-z0-9]{12})\/files$/);
  if (fileUpload && req.method === "POST") {
    const ext = IMAGE_TYPES[new URL(req.url, "http://hub").searchParams.get("type") ?? ""];
    if (!ext) return (reply(415, { error: "Only images can be attached." }), true);
    if (!(await readArtifact(fileUpload[1]))) return (reply(404, { error: "not-found" }), true);
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_FILE_BYTES)
        return (reply(413, { error: "Pictures can be up to 8 MB." }), true);
      chunks.push(chunk);
    }
    const name = `${NodeCrypto.randomBytes(9).toString("hex")}.${ext}`;
    const dir = NodePath.join(ARTIFACT_DIR, `${fileUpload[1]}-files`);
    await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
    await NodeFSP.writeFile(NodePath.join(dir, name), Buffer.concat(chunks), { mode: 0o600 });
    reply(200, { path: `/fleet/artifacts/${fileUpload[1]}/files/${name}` });
    return true;
  }
  const fileRead = pathname.match(
    /^\/fleet\/artifacts\/([a-z0-9]{12})\/files\/([a-f0-9]{18}\.(png|jpg|gif|webp|heic))$/,
  );
  if (fileRead && req.method === "GET") {
    try {
      const data = await NodeFSP.readFile(
        NodePath.join(ARTIFACT_DIR, `${fileRead[1]}-files`, fileRead[2]),
      );
      const type = Object.entries(IMAGE_TYPES).find(([, value]) => value === fileRead[3])?.[0];
      res.writeHead(200, {
        ...CORS,
        "content-type": type ?? "application/octet-stream",
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      });
      res.end(data);
    } catch {
      reply(404, { error: "not-found" });
    }
    return true;
  }
  const match = pathname.match(/^\/fleet\/artifacts\/([a-z0-9]{12})(?:\/(state|submit|close))?$/);
  if (!match || !ARTIFACT_ID.test(match[1])) return (reply(404, { error: "not-found" }), true);
  const [, id, action] = match;
  if (!action) {
    if (req.method === "GET") {
      const artifact = await readArtifact(id);
      if (!artifact) return (reply(404, { error: "not-found" }), true);
      reply(200, {
        ...artifactSummary(artifact),
        ...(artifact.kind === "sheet" ? { counts: sheetCounts(artifact) } : {}),
      });
      return true;
    }
    if (req.method !== "PUT") return (reply(405, { error: "method-not-allowed" }), true);
    if (!owner) return (reply(403, { error: "owners only" }), true);
    return publishArtifact(id, false, req, reply, login);
  }
  if (req.method !== "POST") return (reply(405, { error: "method-not-allowed" }), true);
  if (action === "close" && !owner) return (reply(403, { error: "owners only" }), true);
  const body = await readJsonBody(req);
  const outcome = await serialized(async () => {
    const artifact = await readArtifact(id);
    if (!artifact) return { status: 404, body: { error: "not-found" } };
    const at = new Date().toISOString();
    // Closed: off the Board for good (the link still opens it); { closed: false } reopens it.
    if (action === "close") {
      artifact.closedAt = body?.closed === false ? null : at;
      pushHistory(artifact, { at, by: login, change: artifact.closedAt ? "closed" : "reopened" });
      await writeArtifact(artifact);
      return { status: 200, body: { closedAt: artifact.closedAt } };
    }
    if (action === "submit") {
      const text = typeof body?.text === "string" ? body.text.slice(0, MAX_NOTE) : "";
      artifact.submissions = [...(artifact.submissions ?? []), { at, by: login, text }].slice(-50);
      pushHistory(artifact, { at, by: login, change: "submitted" });
    } else if (artifact.kind === "sheet") {
      const rows = body?.rows;
      if (typeof rows !== "object" || rows === null) {
        return {
          status: 400,
          body: { error: "expected { rows: { <rowId>: { status?, note? } } }" },
        };
      }
      const known = new Set((artifact.rows ?? []).map((row) => row.id));
      const current = { ...artifact.state?.rows };
      for (const [rowId, change] of Object.entries(rows)) {
        if (!known.has(rowId) || typeof change !== "object" || change === null) continue;
        const next = { ...current[rowId] };
        if ("status" in change) {
          if (change.status === null) delete next.status;
          else if (SHEET_STATUSES.has(change.status)) next.status = change.status;
        }
        if (typeof change.note === "string") next.note = change.note.slice(0, MAX_NOTE);
        current[rowId] = { ...next, by: login, at };
        pushHistory(artifact, {
          at,
          by: login,
          change: `${rowId}: ${[next.status, change.note !== undefined ? "note" : null].filter(Boolean).join(", ") || "cleared"}`,
        });
      }
      artifact.state = { rows: current };
    } else {
      if (!("data" in (body ?? {}))) return { status: 400, body: { error: "expected { data }" } };
      const data = JSON.stringify(body.data);
      if (data.length > 256 * 1024) return { status: 413, body: { error: "state too large" } };
      artifact.state = { data: body.data, by: login, at };
      pushHistory(artifact, { at, by: login, change: "saved" });
    }
    artifact.stateUpdatedAt = at;
    await writeArtifact(artifact);
    return { status: 200, body: { state: artifact.state, version: artifact.version } };
  });
  reply(outcome.status, outcome.body);
  return true;
}

async function publishArtifact(id, create, req, reply, login) {
  const body = await readJsonBody(req);
  const kind = body?.kind;
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
  if ((kind !== "sheet" && kind !== "html") || !title) {
    reply(400, { error: "expected { kind: 'sheet'|'html', title, rows? | html? }" });
    return true;
  }
  if (kind === "html" && (typeof body.html !== "string" || body.html.trim() === "")) {
    reply(400, { error: "an html artifact needs html" });
    return true;
  }
  const rows = kind === "sheet" ? cleanRows(body.rows) : null;
  if (kind === "sheet" && rows === null) {
    reply(400, { error: "a sheet needs rows: [{ id, title, detail?, group? }] with unique ids" });
    return true;
  }
  // A sheet that reviews something running must say where it runs and how to start it again;
  // a plain checklist (decisions, acceptance criteria) says so with `checklist: true`.
  if (kind === "sheet" && body.checklist !== true && !cleanApp(body.app)?.start) {
    reply(400, {
      error:
        'a test sheet needs "app": { "url": "<the Tailscale URL to open>", "start": "<one-line start command>", "machine": "<machine>" } and a url or links on each check. For a checklist with nothing running, send "checklist": true.',
    });
    return true;
  }
  // The Board ties a test sheet to its work by the numbers in its title; without one it never
  // reaches the Merge gate and the PR waits on a sheet nobody can find.
  if (kind === "sheet" && body.checklist !== true && !/#\d+/.test(title)) {
    reply(400, {
      error:
        'a test sheet\'s title names the work it tests: the item and the PR, e.g. "#187 Every live source has an owner (PR #198)".',
    });
    return true;
  }
  const thread =
    typeof body.thread?.environmentId === "string" && typeof body.thread?.threadId === "string"
      ? { environmentId: body.thread.environmentId, threadId: body.thread.threadId }
      : null;
  const outcome = await serialized(async () => {
    const existing = create ? null : await readArtifact(id);
    if (!create && !existing) return { status: 404, body: { error: "not-found" } };
    if (existing && existing.kind !== kind) {
      return { status: 400, body: { error: `this artifact is a ${existing.kind}` } };
    }
    // One sheet per story: a sheet named for one item can't be reused for another.
    const refsOf = (text) => new Set(String(text ?? "").match(/#\d+/g) ?? []);
    const before = refsOf(existing?.title);
    const after = refsOf(title);
    if (
      kind === "sheet" &&
      before.size > 0 &&
      after.size > 0 &&
      ![...after].some((ref) => before.has(ref))
    ) {
      return {
        status: 409,
        body: {
          error: `this sheet is for ${[...before].join(", ")}; publish a new sheet (no "id") for ${[...after].join(", ")}`,
        },
      };
    }
    const at = new Date().toISOString();
    const keep = new Set((rows ?? []).map((row) => row.id));
    const artifact = {
      id,
      kind,
      title,
      thread: thread ?? existing?.thread ?? null,
      ...(kind === "html" ? { html: body.html } : {}),
      ...(cleanApp(body.app) ? { app: cleanApp(body.app) } : {}),
      ...(cleanWhere(body.where) ? { where: cleanWhere(body.where) } : {}),
      // A plain checklist runs nothing, so it needs no start command.
      ...(kind === "sheet" && body.checklist === true ? { checklist: true } : {}),
      ...(typeof body.intro === "string" && body.intro.trim()
        ? { intro: body.intro.trim().slice(0, 2000) }
        : {}),
      ...(rows ? { rows } : {}),
      // Results for rows that are still there survive an update, except a check the chat marks
      // fixed (a new `retest`): its result moves to `previous` and it opens again for a re-test.
      state:
        kind === "sheet"
          ? {
              rows: Object.fromEntries(
                Object.entries(existing?.state?.rows ?? {})
                  .filter(([rowId]) => keep.has(rowId))
                  .map(([rowId, result]) => {
                    const row = rows?.find((entry) => entry.id === rowId);
                    const before = existing?.rows?.find((entry) => entry.id === rowId);
                    if (!row?.retest || row.retest === before?.retest || !result?.status) {
                      return [rowId, result];
                    }
                    return [
                      rowId,
                      {
                        previous: {
                          status: result.status,
                          note: result.note ?? "",
                          by: result.by ?? null,
                          at: result.at ?? null,
                        },
                      },
                    ];
                  }),
              ),
            }
          : (existing?.state ?? null),
      submissions: existing?.submissions ?? [],
      history: existing?.history ?? [],
      version: (existing?.version ?? 0) + 1,
      createdAt: existing?.createdAt ?? at,
      createdBy: existing?.createdBy ?? login,
      updatedAt: at,
    };
    pushHistory(artifact, { at, by: login, change: create ? "published" : "updated" });
    await writeArtifact(artifact);
    return { status: create ? 201 : 200, body: { id, version: artifact.version } };
  });
  reply(outcome.status, outcome.body);
  return true;
}

// The Dev Desk reads the GitHub project named in data/desk-project ("owner/number") with the
// token in data/github-token (or HUB_DESK_PROJECT / HUB_GITHUB_TOKEN). Never logged or served.
const readSetting = (name, env) => {
  if (process.env[env]?.trim()) return process.env[env].trim();
  try {
    return NodeFS.readFileSync(NodePath.join(DATA_ROOT, name), "utf8").trim();
  } catch {
    return "";
  }
};
const desk = createDesk({
  dataRoot: DATA_ROOT,
  project: readSetting("desk-project", "HUB_DESK_PROJECT"),
  token: readSetting("github-token", "HUB_GITHUB_TOKEN"),
  log,
  onSynced: () => {
    broadcast("desk");
    statusChanged();
    void tidyDesk();
  },
});

// Whether a PR a Live test sheet checks is running in production (liveCheck.mjs), a minute's cache.
const liveChecks = new Map();
const liveApps = () => {
  try {
    return {
      ...DEFAULT_LIVE_APPS,
      ...JSON.parse(NodeFS.readFileSync(NodePath.join(DATA_ROOT, "live-apps.json"), "utf8")),
    };
  } catch {
    return DEFAULT_LIVE_APPS;
  }
};

async function readNotesDocument() {
  const record = notes.read();
  try {
    return record.document ? JSON.parse(record.document) : {};
  } catch {
    return {};
  }
}

// The Board contract's measures (2026-11-28): Laters pressed, to-dos sent back, handoffs the desk
// tool bounced. Counted per day, 30 days kept; shown on the Health tab.
const MEASURE_KINDS = new Set(["later", "sentBack", "bounced"]);
const measuresFile = NodePath.join(DATA_ROOT, "measures.json");
let measuresWrite = Promise.resolve();
async function readMeasures() {
  try {
    return JSON.parse(await NodeFSP.readFile(measuresFile, "utf8"));
  } catch {
    return { days: {} };
  }
}
function countMeasure(kind) {
  measuresWrite = measuresWrite
    .then(async () => {
      const measures = await readMeasures();
      const day = new Date().toISOString().slice(0, 10);
      const counts = measures.days[day] ?? {};
      counts[kind] = (counts[kind] ?? 0) + 1;
      measures.days[day] = counts;
      const keep = Object.keys(measures.days).toSorted().slice(-30);
      measures.days = Object.fromEntries(keep.map((key) => [key, measures.days[key]]));
      await NodeFSP.writeFile(measuresFile, JSON.stringify(measures), { mode: 0o600 });
    })
    .catch((error) => log("measure failed", { error: String(error) }));
  return measuresWrite;
}

// The fields no agent should have to remember: an item's app from its repo, and In Progress
// once a chat leads it. Runs after every sync; each change is a GitHub field write.
let lastTidy = { at: null, changes: [], errors: [] };
let tidying = false;
async function tidyDesk() {
  if (tidying || !desk.configured) return;
  tidying = true;
  try {
    const changes = tidyChanges(desk.view(), await readNotesDocument());
    const done = [];
    const errors = [];
    for (const change of changes.slice(0, 100)) {
      try {
        await desk.setField(change.itemId, change.field, change.value);
        done.push(change);
      } catch (error) {
        errors.push({ ...change, error: String(error.message ?? error) });
      }
    }
    if (changes.length > 0) {
      lastTidy = { at: new Date().toISOString(), changes: done, errors };
      log("desk tidied", { changed: done.length, failed: errors.length });
    }
  } finally {
    tidying = false;
  }
}

// Each machine's chats, as its T3 last reported them (background/FleetHubReporter.ts), summed up
// for phones and agents. Kept a minute; any change to its inputs clears it.
let statusCache = null;
const chatReports = new Map();
function statusChanged() {
  statusCache = null;
  broadcast("status");
}
function workStatus() {
  if (statusCache && Date.now() - statusCache.at < 60_000) return statusCache.value;
  const summary = chatSummary({
    reports: [...chatReports.values()],
    items: desk.view().items,
    pages: sidebarView(notesDocument(), []).repos,
    nowMs: Date.now(),
  });
  // `rows` were the Board's; kept empty so older readers of /fleet/status still parse it.
  const value = {
    at: summary.at,
    rows: [],
    chats: summary.chats,
    machines: summary.machines,
    places: summary.places,
  };
  statusCache = { at: Date.now(), value };
  return value;
}

// Hub wakes (#23): each machine's T3 (background/FleetHubWake.ts) collects its chats' pending
// wakes; the hub only plans wakes for chats whose machine collects, so older machines keep the
// browser's way of telling the agent.
const wakeCollectors = new Map();
const WAKE_COLLECTOR_MS = 60_000;
const WAKE_KEEP_MS = 24 * 60 * 60_000;
function machineOfThread(threadId) {
  for (const report of chatReports.values())
    if (report.threads.some((thread) => thread?.id === threadId)) return report.environmentId;
  return null;
}
function hubWakes(threadId) {
  const environmentId = machineOfThread(threadId);
  return (
    environmentId !== null &&
    Date.now() - (wakeCollectors.get(environmentId) ?? 0) < WAKE_COLLECTOR_MS
  );
}
function planWakes() {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const threads = reportedThreads();
  const due = Object.entries(notesDocument().workItems ?? {}).filter(
    ([threadId, state]) =>
      hubWakes(threadId) &&
      (wakeDue(state, now) !== null ||
        // #6: an ask whose chat moved on since; its agent is asked once to confirm or clear it.
        planSettleWake(state, threadId, threads.get(threadId), nowIso) !== null),
  );
  // #15: a backlog item queued on an agent chat is handed over once that chat goes idle.
  const handovers = handoversDue(notesDocument(), threads, now, hubWakes).length > 0;
  if (due.length === 0 && !handovers) return;
  notes.change((doc, at) => {
    if (handovers) {
      const handed = planHandovers(
        doc,
        threads,
        at,
        () => NodeCrypto.randomBytes(6).toString("hex"),
        hubWakes,
      );
      if (handed.length > 0) log("handed over queued backlog items", { handed });
    }
    for (const [threadId] of due) {
      const next = planWake(doc.workItems?.[threadId], threadId, at);
      if (next) doc.workItems[threadId] = next;
      const settle = planSettleWake(doc.workItems?.[threadId], threadId, threads.get(threadId), at);
      if (settle) doc.workItems[threadId] = settle;
    }
  }, "hub");
}
setInterval(() => {
  try {
    planWakes();
  } catch (error) {
    log("wake planning failed", { error: String(error) });
  }
}, 5000);

async function handleDesk(pathname, req, res) {
  if (pathname === "/fleet/wake" && req.method === "GET") {
    const environmentId = text(
      new URL(req.url, "http://hub").searchParams.get("environmentId"),
      120,
    );
    if (!environmentId) return (send(res, 400, { error: "environmentId" }), true);
    wakeCollectors.set(environmentId, Date.now());
    const threads = new Set(
      (chatReports.get(environmentId)?.threads ?? []).map((thread) => thread?.id),
    );
    // The hub's change wake and the phone's messages (#8), oldest first.
    const jobs = Object.entries(notesDocument().workItems ?? {})
      .filter(([threadId]) => threads.has(threadId))
      .flatMap(([threadId, state]) =>
        [...(state?.phoneWakes ?? []), ...(state?.wake ? [state.wake] : [])]
          .filter((wake) => Date.now() - Date.parse(wake.at) < WAKE_KEEP_MS)
          .toSorted((a, b) => String(a.at).localeCompare(String(b.at)))
          .map((wake) => ({
            id: wake.id,
            threadId,
            text: wake.text,
            mode: wake.mode === "steer" ? "steer" : "queue",
          })),
      );
    send(res, 200, { jobs });
    return true;
  }
  if (pathname === "/fleet/wake/ack" && req.method === "POST") {
    const body = await readJsonBody(req);
    const ids = new Set(
      Array.isArray(body?.ids) ? body.ids.filter((id) => typeof id === "string") : [],
    );
    notes.change((doc) => {
      for (const state of Object.values(doc.workItems ?? {})) {
        if (state?.wake && ids.has(state.wake.id)) delete state.wake;
        if (state?.phoneWakes?.some((wake) => ids.has(wake.id)))
          state.phoneWakes = state.phoneWakes.filter((wake) => !ids.has(wake.id));
      }
    }, "hub");
    send(res, 200, { ok: true });
    return true;
  }
  if (pathname === "/fleet/chats" && req.method === "POST") {
    // A busy machine's two weeks of chats can pass the artifact cap; titles and states only.
    const body = JSON.parse(await readBody(req, 8 * 1024 * 1024));
    const environmentId = text(body?.environmentId, 120);
    if (!environmentId || !Array.isArray(body.threads) || !Array.isArray(body.projects)) {
      send(res, 400, { error: "expected { environmentId, machine, projects, threads }" });
      return true;
    }
    const previous = chatReports.get(environmentId);
    const threads = JSON.stringify(body.threads);
    chatReports.set(environmentId, {
      environmentId,
      machine: text(body.machine, 80) ?? environmentId,
      at: new Date().toISOString(),
      projects: body.projects,
      threads: body.threads,
      signature: threads,
      error: text(body.error, 2000),
    });
    if (body.error)
      log("chats report failed", { machine: body.machine, error: text(body.error, 500) });
    // A heartbeat with nothing new keeps the machine online without redoing the status.
    if (previous?.signature !== threads) statusChanged();
    send(res, 200, { ok: true });
    return true;
  }
  if (pathname === "/fleet/status" && req.method === "GET") {
    send(res, 200, workStatus());
    return true;
  }
  if (pathname === "/fleet/desk" && req.method === "GET") {
    send(res, 200, desk.view());
    return true;
  }
  if (pathname === "/fleet/desk/live-check" && req.method === "GET") {
    const params = new URL(req.url, "http://hub").searchParams;
    const repo = params.get("repo") ?? "";
    const pr = params.get("pr") ?? "";
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d{1,7}$/.test(pr)) {
      send(res, 400, { error: "repo (owner/name) and pr (number) required" });
      return true;
    }
    const key = `${repo}#${pr}`;
    const cached = liveChecks.get(key);
    // Short: after a merge the Board polls this to show merged, then live, within seconds.
    if (cached && Date.now() - cached.at < 10_000) {
      send(res, 200, cached.body);
      return true;
    }
    try {
      const body = await liveCheck({
        repo,
        pr,
        token: readSetting("github-token", "HUB_GITHUB_TOKEN"),
        health: liveApps()[repo] ?? null,
      });
      liveChecks.set(key, { at: Date.now(), body });
      send(res, 200, body);
    } catch (error) {
      send(res, 502, { error: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }
  if (pathname === "/fleet/desk/audit" && req.method === "GET") {
    const view = desk.view();
    send(res, 200, {
      syncedAt: view.syncedAt,
      findings: auditDesk(view, await readNotesDocument()),
      tidy: lastTidy,
      measures: (await readMeasures()).days,
    });
    return true;
  }
  if (pathname === "/fleet/desk/measure" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    if (!MEASURE_KINDS.has(body?.kind)) {
      send(res, 400, { error: `Unknown measure "${body?.kind}".` });
      return true;
    }
    await countMeasure(body.kind);
    send(res, 200, { ok: true });
    return true;
  }
  if (pathname === "/fleet/desk/refresh" && req.method === "POST") {
    await desk.refresh();
    send(res, 200, desk.view());
    return true;
  }
  const detail = pathname.match(/^\/fleet\/desk\/items\/([\w-]+)\/detail$/);
  if (detail && req.method === "GET") {
    try {
      send(res, 200, await desk.detail(detail[1]));
    } catch (error) {
      send(res, 400, { error: String(error.message ?? error) });
    }
    return true;
  }
  // Filing from the inbox: a new issue on the project, or a comment on an existing one.
  if (pathname === "/fleet/desk/items" && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    try {
      const repos = new Set(
        desk
          .view()
          .items.map((entry) => entry.repo)
          .filter(Boolean),
      );
      if (!repos.has(body?.repo)) throw new Error(`Not a project repo: ${body?.repo}`);
      if (typeof body?.title !== "string" || !body.title.trim())
        throw new Error("A title is needed.");
      const fields = Object.fromEntries(
        Object.entries(body?.fields ?? {}).filter(
          ([name, value]) =>
            ["App", "Work type", "Priority", "Status", "Sprint", "Feature"].includes(name) &&
            typeof value === "string",
        ),
      );
      send(res, 200, {
        item: await desk.createItem({
          repo: body.repo,
          title: body.title.trim().slice(0, 200),
          body: typeof body.body === "string" ? body.body.slice(0, 60_000) : "",
          fields,
        }),
      });
    } catch (error) {
      send(res, 400, { error: String(error.message ?? error) });
    }
    return true;
  }
  if (pathname === "/fleet/desk/comment" && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    try {
      send(res, 200, await desk.addComment(body?.url, body?.body));
    } catch (error) {
      send(res, 400, { error: String(error.message ?? error) });
    }
    return true;
  }
  // A new option on a single-select field (a Feature), keeping every item's current value.
  const optionAdd = pathname.match(/^\/fleet\/desk\/fields\/([^/]+)\/options$/);
  if (optionAdd && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    try {
      const name = decodeURIComponent(optionAdd[1]);
      if (!["Feature"].includes(name)) throw new Error(`Options can be added to Feature only.`);
      send(res, 200, await desk.addOption(name, body?.name, body?.description ?? ""));
    } catch (error) {
      send(res, 400, { error: String(error.message ?? error) });
    }
    return true;
  }
  const fieldEdit = pathname.match(/^\/fleet\/desk\/items\/([\w-]+)\/fields$/);
  if (fieldEdit && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    try {
      send(res, 200, {
        item: await desk.setField(fieldEdit[1], String(body?.field), body?.value ?? null),
      });
    } catch (error) {
      send(res, 400, { error: String(error.message ?? error) });
    }
    return true;
  }
  const item = pathname.match(/^\/fleet\/desk\/items\/([\w-]+)$/);
  if (item && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    try {
      send(res, 200, { item: await desk.setLane(item[1], body?.lane ?? null) });
    } catch (error) {
      send(res, 400, { error: String(error.message ?? error) });
    }
    return true;
  }
  return false;
}

// Machine updates: Rigo (or an agent) asks every machine to pull the fleet's latest; each
// machine's updater (fleet/updater.mjs, on a timer) sees the request, pulls, refreshes its
// skills without restarting T3, and reports what it runs. Nothing here restarts anything.
const UPDATES_FILE = NodePath.join(DATA_ROOT, "fleet-updates.json");
let updatesQueue = Promise.resolve();

async function readUpdates() {
  try {
    return JSON.parse(await NodeFSP.readFile(UPDATES_FILE, "utf8"));
  } catch {
    return { request: null, machines: {} };
  }
}

function changeUpdates(change) {
  const run = async () => {
    const state = await readUpdates();
    change(state, new Date().toISOString());
    await NodeFSP.writeFile(UPDATES_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
    return state;
  };
  return (updatesQueue = updatesQueue.then(run, run));
}

const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);

async function handleUpdates(pathname, req, res, login) {
  if (pathname === "/fleet/updates" && req.method === "GET") {
    send(res, 200, await readUpdates());
    return true;
  }
  if (pathname === "/fleet/updates/request" && req.method === "POST") {
    const state = await changeUpdates((next, at) => {
      next.request = { id: NodeCrypto.randomBytes(4).toString("hex"), at, by: login };
    });
    send(res, 200, state);
    return true;
  }
  // Rigo asks named machines (ones the Board saw idle) to install the new T3 app: it restarts T3.
  if (pathname === "/fleet/updates/install" && req.method === "POST") {
    const body = await readJsonBody(req);
    const machines = (Array.isArray(body?.machines) ? body.machines : [])
      .map((machine) => text(machine, 80))
      .filter(Boolean)
      .slice(0, 20);
    if (machines.length === 0) return (send(res, 400, { error: "machines required" }), true);
    const state = await changeUpdates((next, at) => {
      // Machines read one shared install id, so a new ask joins the machines still waiting
      // instead of replacing them. A machine that already finished this id needs a fresh one.
      const old = next.install ?? null;
      const doneWith = (machine) => old && next.machines[machine]?.installDone === old.id;
      const waiting = old ? old.machines.filter((machine) => !doneWith(machine)) : [];
      const fresh = !old || machines.some(doneWith);
      next.install = {
        id: fresh ? NodeCrypto.randomBytes(4).toString("hex") : old.id,
        at: fresh ? at : old.at,
        by: login,
        machines: [...new Set([...waiting, ...machines])],
        askedAt: {
          ...Object.fromEntries(
            waiting.map((machine) => [machine, old?.askedAt?.[machine] ?? old?.at ?? at]),
          ),
          ...Object.fromEntries(machines.map((machine) => [machine, at])),
        },
      };
    });
    send(res, 200, state);
    return true;
  }
  if (pathname === "/fleet/updates/report" && req.method === "POST") {
    const body = await readJsonBody(req);
    const machine = text(body?.machine, 80);
    if (!machine) return (send(res, 400, { error: "machine required" }), true);
    const state = await changeUpdates((next, at) => {
      next.machines[machine] = {
        machine,
        environmentId: text(body.environmentId, 120),
        os: text(body.os, 40),
        commit: text(body.commit, 40),
        subject: text(body.subject, 200),
        branch: text(body.branch, 120),
        requestDone: text(body.requestDone, 40),
        installDone: text(body.installDone, 40),
        result: text(body.result, 600),
        ok: body.ok === true,
        clientBehind: body.clientBehind === true,
        behind: Number.isInteger(body.behind) && body.behind >= 0 ? body.behind : null,
        seenAt: at,
        updatedAt: text(body.updatedAt, 40),
        // "installing" or "updating" while the machine works on a request, else null.
        phase: body.phase === "installing" || body.phase === "updating" ? body.phase : null,
        phaseAt: text(body.phaseAt, 40),
        // When the machine's Claude login runs out (a date only), or null when it can't tell.
        claudeLoginEndsAt: text(body.claudeLoginEndsAt, 40),
      };
    });
    send(res, 200, { request: state.request, install: state.install ?? null });
    return true;
  }
  return false;
}

const HUB_DIR = NodePath.dirname(new URL(import.meta.url).pathname);
// The hub's own pages. A page with `nav` is listed in T3's sidebar (GET /fleet/nav), so a new
// admin page needs only its entry here; T3 itself doesn't change. Icons are the names T3 knows
// (apps/web/src/fleet/FleetNav.tsx), with a generic one for any other. `pinned` also puts it in
// the sidebar's top bar.
const HUB_PAGES = [
  // The web home screen (#16), drawn by T3 itself: where Rigo stands across every chat's items.
  { path: "/fleet/overview", nav: { label: "Home", icon: "home", pinned: true } },
  {
    path: "/fleet/repos",
    file: "repos.html",
    nav: { label: "Your repos", icon: "repos", pinned: true },
  },
  { path: "/fleet/machines", file: "machines.html", nav: { label: "Machines", icon: "machines" } },
  // Drawn by T3 itself (apps/web/src/fleet/FleetHubPage.tsx): no hub file, only the nav entry.
  { path: "/fleet/scheduled", nav: { label: "Scheduled tasks", icon: "scheduled" } },
  { path: "/fleet/project", file: "project.html" },
  { path: "/fleet/workpage", file: "workpage.html" },
];
const PAGES = Object.fromEntries(
  HUB_PAGES.filter((page) => page.file).map((page) => [
    page.path,
    NodePath.join(HUB_DIR, page.file),
  ]),
);
const NAV = HUB_PAGES.filter((page) => page.nav).map((page) => ({
  id: page.path.split("/").at(-1),
  path: page.path,
  ...page.nav,
}));

function notesDocument() {
  const record = notes.read();
  try {
    return record.document ? JSON.parse(record.document) : {};
  } catch {
    return {};
  }
}

/** Runs a pure change from projects.mjs on the notes; saves only when it succeeded. */
function changeProjects(login, change) {
  const preview = change(notesDocument(), new Date().toISOString());
  if (preview?.error) return preview;
  let result = preview;
  notes.change((current, at) => {
    current.schemaVersion ??= 1;
    result = change(current, at);
  }, login);
  return result;
}

/** The app's GitHub repo (the one most of its items live in), for T3's new-chat links. */
function appRepo(app) {
  const counts = new Map();
  for (const item of desk.view().items ?? []) {
    if (item.app === app && item.repo) counts.set(item.repo, (counts.get(item.repo) ?? 0) + 1);
  }
  return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
/**
 * #15: an agent type's live chat for a repo, from the machines' last reports (the same choice the
 * repo page makes): what a backlog item moved into Now is queued on.
 */
function liveChatNow() {
  const presence = chatPresence(chatReports.values());
  const nowMs = Date.now();
  return (doc, app, role) => liveAgentChat(doc, app, role, presence, nowMs);
}

/** The repo page, with its GitHub repo; a page without one takes the Desk's once and keeps it. */
function pageOf(app) {
  const view = withMachines(projectView(notesDocument(), app));
  if (view.repo) return view;
  const repo = appRepo(app);
  if (repo) changeProjects("hub", (doc, at) => updateProject(doc, app, { repo }, at));
  return { ...view, repo };
}
/** Where the repo lives (its home machine against the machines reporting it), and the choices. */
function withMachines(view) {
  const status = workStatus();
  // Each agent chat's title, machine and whether it is still live, from its machine's last report.
  const presence = chatPresence(chatReports.values());
  const roster = rosterWithPresence(view.roster, presence);
  // A ticket names its agent chat and the machine it runs on (#13).
  const tickets = view.tickets.map((ticket) => {
    const chat = ticket.agent ? presence.get(ticket.agent) : null;
    return chat
      ? {
          ...ticket,
          agentChat: {
            title: chat.title,
            machine: chat.machine,
            environmentId: chat.environmentId,
          },
        }
      : ticket;
  });
  return {
    ...view,
    roster,
    tickets,
    machines: machineCheck(view.app, view.machine, status.places, status.chats),
    // #16: open chats on this repo that aren't one of its agents, each with a type to give it.
    otherChats: otherChats(notesDocument(), view.app, status.chats),
    knownMachines: [...new Set(status.machines.map((m) => m.machine))].sort(),
  };
}

// A chat's Page (workPage.mjs): GET|PUT /fleet/workpages/<thread id> (the editor), POST
// /fleet/workpages/<thread id>/ops (agents: add, move, mark, remove, also across chats) and
// GET /fleet/workpages[?app=] (every chat's Page for a repo, so agents can rescope).
const WORK_PAGES = /^\/fleet\/workpages(?:\/([\w:.%-]{1,300})(?:\/(ops|comments))?)?$/;

function chatAppFor(doc, threadId) {
  return (
    doc.work?.[threadId]?.app ??
    workStatus().chats.find((c) => c.threadId === threadId)?.app ??
    null
  );
}

function savePageText(doc, threadId, text, at, by) {
  doc.pages ??= {};
  const previous = doc.pages[threadId];
  const version = (previous?.version ?? 0) + 1;
  doc.pages[threadId] = {
    text,
    app: previous?.app ?? chatAppFor(doc, threadId),
    version,
    updatedAt: at,
    updatedBy: by,
    // The last version someone other than an agent wrote, and the version the chat's own agent
    // has read: the editor tells the agent when the first is ahead of the second.
    humanVersion: by === "agent" ? (previous?.humanVersion ?? 0) : version,
    agentSeen: previous?.agentSeen ?? 0,
  };
}

// A comment from Rigo counts as an edit the chat's agent has not read yet, so the Review tab
// tells the agent; the text is unchanged.
function touchPageForAgent(doc, threadId, at, by) {
  const page = doc.pages?.[threadId];
  if (!page) return savePageText(doc, threadId, pageTextOf(doc, threadId), at, by);
  page.version = (page.version ?? 0) + 1;
  page.humanVersion = page.version;
  page.updatedAt = at;
  page.updatedBy = by;
}

const pageTextOf = (doc, threadId) => doc.pages?.[threadId]?.text ?? defaultPage();
const cleanBy = (by, login) => String(by ?? login ?? "hub").slice(0, 40);

const PAGE_IMAGE_DIR = NodePath.join(DATA_ROOT, "pageimages");

// Pictures pasted into a Page: POST { name, data: <base64> } stores one by content hash and
// answers { id, url }; GET <id> serves it. Pictures only (sniffed), never run as a page.
async function handlePageImages(pathname, req, res) {
  const match = /^\/fleet\/workpages\/images(?:\/([\w.]+))?$/.exec(pathname);
  if (!match) return false;
  const [, id] = match;
  if (req.method === "POST" && !id) {
    const body = JSON.parse(await readBody(req, Math.ceil(MAX_IMAGE_BYTES * 1.4)));
    const bytes = Buffer.from(String(body?.data ?? ""), "base64");
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES)
      return (send(res, 413, { error: "Images up to 8 MB." }), true);
    const kind = sniffImage(bytes);
    if (!kind) return (send(res, 415, { error: "PNG, JPEG, GIF or WebP only." }), true);
    const name = `${NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${kind.ext}`;
    await NodeFSP.mkdir(PAGE_IMAGE_DIR, { recursive: true, mode: 0o700 });
    await NodeFSP.writeFile(NodePath.join(PAGE_IMAGE_DIR, name), bytes, { mode: 0o600 });
    send(res, 200, { id: name, url: `/fleet/workpages/images/${name}` });
    return true;
  }
  if (req.method === "GET" && id) {
    if (!IMAGE_ID.test(id)) return (send(res, 404, { error: "not-found" }), true);
    const bytes = await NodeFSP.readFile(NodePath.join(PAGE_IMAGE_DIR, id)).catch(() => null);
    if (!bytes) return (send(res, 404, { error: "not-found" }), true);
    res.writeHead(200, {
      "content-type": IMAGE_MIME[id.split(".").pop()],
      "content-length": bytes.length,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    res.end(bytes);
    return true;
  }
  return (send(res, 405, { error: "method-not-allowed" }), true);
}

async function handleWorkPages(pathname, req, res, login) {
  if (await handlePageImages(pathname, req, res)) return true;
  const match = WORK_PAGES.exec(pathname);
  if (!match) return false;
  const [, rawId, action] = match;
  const url = new URL(req.url, "http://hub");
  if (!rawId) {
    if (req.method !== "GET") return (send(res, 405, { error: "method-not-allowed" }), true);
    const doc = notesDocument();
    const app = url.searchParams.get("app");
    const chats = workStatus().chats;
    const pages = Object.entries(doc.pages ?? {}).map(([threadId, page]) => {
      const chat = chats.find((c) => c.threadId === threadId);
      return {
        threadId,
        title: chat?.title ?? null,
        app: page.app ?? chat?.app ?? null,
        open: chat !== undefined,
        updatedAt: page.updatedAt ?? null,
        updatedBy: page.updatedBy ?? null,
        unread: (page.humanVersion ?? 0) > (page.agentSeen ?? 0),
        sections: sectionCounts(page.text),
      };
    });
    const without = chats
      .filter((chat) => !(chat.threadId in (doc.pages ?? {})))
      .map((chat) => ({
        threadId: chat.threadId,
        title: chat.title,
        app: chat.app ?? null,
        open: true,
        updatedAt: null,
        updatedBy: null,
        unread: false,
        sections: [],
      }));
    send(res, 200, {
      pages: [...pages, ...without].filter((page) => app === null || page.app === app),
    });
    return true;
  }
  const threadId = decodeURIComponent(rawId);
  if (!action && req.method === "GET") {
    const doc = notesDocument();
    const stored = doc.pages?.[threadId];
    send(res, 200, {
      threadId,
      app: stored?.app ?? chatAppFor(doc, threadId),
      text: pageTextOf(doc, threadId),
      version: stored?.version ?? 0,
      updatedAt: stored?.updatedAt ?? null,
      updatedBy: stored?.updatedBy ?? null,
      humanVersion: stored?.humanVersion ?? 0,
      agentSeen: stored?.agentSeen ?? 0,
      comments: placeComments(pageTextOf(doc, threadId), doc.pageComments?.[threadId]),
      commentTypes: COMMENT_TYPES,
    });
    // The chat's own agent reading its Page (desk.mjs chatpage show) marks it read.
    if (url.searchParams.get("reader") === "agent" && stored) {
      notes.change((current) => {
        const page = current.pages?.[threadId];
        if (page && (page.humanVersion ?? 0) > (page.agentSeen ?? 0)) page.agentSeen = page.version;
      }, login);
    }
    return true;
  }
  if (req.method !== (action ? "POST" : "PUT"))
    return (send(res, 405, { error: "method-not-allowed" }), true);
  const body = await readJsonBody(req);
  const by = cleanBy(body?.by, login);
  if (action === "comments") {
    const id = NodeCrypto.randomBytes(6).toString("hex");
    const apply = (doc, at) => {
      const result = changeComments(doc.pageComments?.[threadId], body, { at, by, id });
      if (result.error) return result;
      doc.pageComments ??= {};
      doc.pageComments[threadId] = result.threads;
      // "Looks good" (a ticking type) ticks the line it's on.
      const type = COMMENT_TYPES.find((t) => t.id === result.thread?.type);
      if (type?.ticks && (body?.op === "new" || body?.op === "type" || body?.type)) {
        const text = pageTextOf(doc, threadId);
        const [placed] = placeComments(text, [result.thread]);
        const ticked = placed?.lineNumber
          ? markLine(text, String(placed.lineNumber), "done")
          : null;
        if (ticked && !ticked.error) savePageText(doc, threadId, ticked.text, at, by);
      }
      if (by !== "agent") touchPageForAgent(doc, threadId, at, by);
      return { ok: true, thread: result.thread };
    };
    const preview = apply(notesDocument(), new Date().toISOString());
    if (preview.error) return (send(res, 400, preview), true);
    let outcome = preview;
    notes.change((doc, at) => {
      outcome = apply(doc, at);
    }, login);
    send(res, outcome.error ? 400 : 200, outcome);
    return true;
  }
  if (!action) {
    if (typeof body?.text !== "string" || body.text.length > MAX_PAGE_CHARS)
      return (send(res, 400, { error: "expected { text, base? } under 200,000 characters" }), true);
    let merged = body.text;
    let version = 0;
    notes.change((doc, at) => {
      const current = pageTextOf(doc, threadId);
      merged = mergeText(typeof body.base === "string" ? body.base : current, body.text, current);
      version = doc.pages?.[threadId]?.version ?? 0;
      if (merged === current && doc.pages?.[threadId]) return;
      savePageText(doc, threadId, merged, at, by);
      version = doc.pages[threadId].version;
    }, login);
    send(res, 200, { text: merged, version, merged: merged !== body.text });
    return true;
  }
  const edit = (doc, at) => {
    const section = String(body?.section ?? "").trim();
    const current = pageTextOf(doc, threadId);
    let result;
    if (body?.op === "add") {
      if (!section || typeof body.text !== "string" || body.text.trim() === "")
        return { error: "add needs { section, text }" };
      const text = addLine(current, section, body.text, { top: body.top === true });
      savePageText(doc, threadId, text, at, by);
      return { ok: true, chat: threadId };
    }
    if (body?.op === "mark") {
      result = markLine(current, String(body.match ?? ""), String(body.state ?? ""));
    } else if (body?.op === "remove") {
      result = removeLine(current, String(body.match ?? ""));
    } else if (body?.op === "dismiss") {
      // A line and its sub-items go, and their comment threads are resolved.
      result = dismissLine(current, String(body.match ?? ""));
      if (!result.error) {
        let threads = doc.pageComments?.[threadId];
        for (const line of result.removed)
          threads = changeComments(
            threads,
            { op: "resolveLine", anchor: line },
            { at, by },
          ).threads;
        if (threads) (doc.pageComments ??= {})[threadId] = threads;
      }
    } else if (body?.op === "move") {
      if (!section) return { error: "move needs { match, section }, and to for another chat" };
      const to = typeof body.to === "string" && body.to !== threadId ? body.to : null;
      if (to === null) {
        result = moveLine(current, String(body.match ?? ""), section, { top: body.top === true });
      } else {
        const removed = removeLine(current, String(body.match ?? ""));
        if (removed.error) return removed;
        savePageText(doc, threadId, removed.text, at, by);
        savePageText(
          doc,
          to,
          addLine(pageTextOf(doc, to), section, removed.line, { top: body.top === true }),
          at,
          by,
        );
        return { ok: true, line: removed.line, chat: to };
      }
    } else {
      return { error: "op must be add, move, mark, remove or dismiss" };
    }
    if (result.error) return result;
    savePageText(doc, threadId, result.text, at, by);
    return { ok: true, line: result.line, chat: threadId };
  };
  const preview = edit(notesDocument(), new Date().toISOString());
  if (preview.error) return (send(res, 400, preview), true);
  let outcome = preview;
  notes.change((doc, at) => {
    outcome = edit(doc, at);
  }, login);
  send(res, outcome.error ? 400 : 200, outcome);
  return true;
}

// A chat's Work Items (workItems.mjs): GET /fleet/workitems/<thread id> lists them (an agent
// reading with ?reader=agent marks them read); POST applies one op (create, update, status,
// comment, result, answer, remove). Pictures go through /fleet/workpages/images.
const WORK_ITEMS = /^\/fleet\/workitems\/([\w:.%-]{1,300})$/;

async function handleWorkItems(pathname, req, res, login) {
  const match = WORK_ITEMS.exec(pathname);
  if (!match) return false;
  const asked = decodeURIComponent(match[1]);
  // A chat its record moved away from reads and writes the record's current chat (contract step 2).
  const threadId = currentChat(notesDocument(), asked);
  const url = new URL(req.url, "http://hub");
  if (req.method === "GET") {
    const doc = notesDocument();
    send(res, 200, {
      threadId,
      ...(threadId !== asked ? { movedFrom: asked } : {}),
      record: recordOfChat(doc, threadId)?.record.id ?? null,
      // The repo the chat's Work Items were saved with, when no machine reports the chat (#16).
      app: chatAppFor(doc, threadId) ?? doc.workItems?.[threadId]?.app ?? null,
      ...itemsView(doc.workItems?.[threadId]),
      hubWakes: hubWakes(threadId),
    });
    if (url.searchParams.get("reader") === "agent" && doc.workItems?.[threadId]) {
      notes.change((current) => {
        markAgentRead(current.workItems?.[threadId]);
      }, login);
    }
    return true;
  }
  if (req.method !== "POST") return (send(res, 405, { error: "method-not-allowed" }), true);
  const body = await readJsonBody(req);
  const by = cleanBy(body?.by, login);
  const id = NodeCrypto.randomBytes(6).toString("hex");
  const apply = (doc, at) => {
    const result = changeItems(doc.workItems?.[threadId], body, { at, by, id });
    if (result.error) return result;
    doc.workItems ??= {};
    result.state.app ??= chatAppFor(doc, threadId);
    const owner = recordOfChat(doc, threadId);
    if (owner?.current) result.state.record = owner.record.id;
    doc.workItems[threadId] = result.state;
    return {
      ok: true,
      item: result.item,
      comment: result.comment ?? null,
      handed: result.handed ?? null,
      // Deploy asked for: the message, for a window whose chat's machine doesn't collect wakes.
      message: result.message ?? null,
    };
  };
  const preview = apply(notesDocument(), new Date().toISOString());
  if (preview.error) return (send(res, 400, preview), true);
  let outcome = preview;
  notes.change((doc, at) => {
    outcome = apply(doc, at);
  }, login);
  send(res, outcome.error ? 400 : 200, outcome);
  return true;
}

/** A record with its chat's title and machine as last reported, and whether it is still live. */
function recordWithChat(record) {
  const seen = record.chat ? chatPresence(chatReports.values()).get(record.chat.threadId) : null;
  return {
    ...record,
    chat: record.chat && {
      ...record.chat,
      environmentId: record.chat.environmentId ?? seen?.environmentId ?? null,
      title: seen?.title ?? null,
      machine: seen?.machine ?? null,
      archived: seen?.archived === true,
    },
  };
}

/** Thread id → the thread as its machine last reported it (online or not). */
function reportedThreads() {
  const threads = new Map();
  for (const report of chatReports.values())
    for (const thread of report.threads) if (thread?.id) threads.set(thread.id, thread);
  return threads;
}

/** Thread id → { environmentId, title, machine }, from what the machines last reported. */
function reportedChats() {
  const chats = new Map();
  for (const report of chatReports.values())
    for (const thread of report.threads)
      if (thread?.id)
        chats.set(thread.id, {
          environmentId: report.environmentId,
          title: thread.title ?? null,
          machine: report.machine ?? null,
        });
  return chats;
}

// Repo pages and tickets: pages /fleet/repos and /fleet/project?app=<app>; data GET /fleet/home,
// /fleet/projects, /fleet/tickets; GET|POST /fleet/projects/<app>[/backlog|/tickets|/chats[/<id>]].
async function handleProjects(pathname, req, res, login) {
  if (pathname.startsWith("/fleet/workpages")) return handleWorkPages(pathname, req, res, login);
  if (pathname.startsWith("/fleet/workitems/")) return handleWorkItems(pathname, req, res, login);
  if (pathname === "/fleet/needs" && req.method === "GET") {
    const doc = notesDocument();
    const chats = reportedChats();
    const list = needsList(doc.workItems, chats, Date.now());
    // #6: "may be settled" when the chat moved on since the ask. #8: "At your computer" reminders.
    send(res, 200, {
      ...list,
      needs: tagMaybeSettled(list.needs, reportedThreads()),
      reminders: activeReminders(doc, chats),
    });
    return true;
  }
  if (pathname === "/fleet/phone-now" && req.method === "GET") {
    const doc = notesDocument();
    const now = phoneNow(
      doc.workItems,
      reportedChats(),
      ticketList(doc),
      Date.now(),
      doc.phoneSnoozes,
    );
    const threads = reportedThreads();
    send(res, 200, {
      ...now,
      needs: tagMaybeSettled(now.needs, threads),
      asks: tagMaybeSettled(now.asks, threads),
      reminders: activeReminders(doc),
    });
    return true;
  }
  // #8: "Remind me at my computer": save or clear one reminder ({ key, clear: true }).
  if (pathname === "/fleet/reminders" && req.method === "POST") {
    const body = JSON.parse((await readBody(req, 8 * 1024)) || "{}");
    const result = changeProjects(login, (doc, at) => changeReminder(doc, body, at));
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  // Snooze or un-snooze one Urgent row the hub keeps no record of (#2): a chat's approval or
  // questions, a failed deploy. Tickets and Work Item blocks snooze on their own records.
  if (pathname === "/fleet/phone-now" && req.method === "POST") {
    const body = JSON.parse((await readBody(req, 8 * 1024)) || "{}");
    const result = changeProjects(login, (doc, at) => snoozeRow(doc, body, at));
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  const asksMatch = /^\/fleet\/asks\/([\w:.%-]{1,300})$/.exec(pathname);
  if (asksMatch && req.method === "GET") {
    // #6: what this chat has in Rigo's court, for its agent's end-of-turn hook.
    const doc = notesDocument();
    const threadId = currentChat(doc, decodeURIComponent(asksMatch[1]));
    send(res, 200, { threadId, asks: chatAsks(doc, ticketList(doc), threadId) });
    return true;
  }
  if (pathname === "/fleet/items-home" && req.method === "GET") {
    send(res, 200, itemsHome(notesDocument().workItems, reportedChats(), Date.now()));
    return true;
  }
  if (pathname === "/fleet/sidebar" && req.method === "GET") {
    send(res, 200, sidebarView(notesDocument(), workStatus().chats));
    return true;
  }
  if (pathname === "/fleet/ping" && req.method === "GET") {
    const url = new URL(req.url ?? "", "http://hub").searchParams.get("url") ?? "";
    if (!isTailnetUrl(url)) send(res, 400, { error: "Only tailnet app addresses." });
    else send(res, 200, await pingApp(url));
    return true;
  }
  if (pathname === "/fleet/nav" && req.method === "GET") {
    send(res, 200, { items: NAV });
    return true;
  }
  if (PAGES[pathname] && req.method === "GET") {
    const file = PAGES[pathname];
    const html = await NodeFSP.readFile(file, "utf8").catch(() => null);
    if (!html) send(res, 503, "This page isn't deployed.");
    else send(res, 200, html, { "content-type": "text/html; charset=utf-8" });
    return true;
  }
  if (pathname === "/fleet/projects" && req.method === "GET") {
    send(res, 200, { projects: projectList(notesDocument()) });
    return true;
  }
  if (pathname === "/fleet/home" && req.method === "GET") {
    const status = workStatus();
    const home = homeView(notesDocument(), Date.now(), status.chats);
    const presence = chatPresence(chatReports.values());
    // Each repo's machine check, so the list can flag a repo that needs cleanup.
    for (const repo of home.repos) {
      const check = machineCheck(repo.app, repo.machine, status.places, status.chats);
      repo.foundOn = check.foundOn.map((row) => row.machine);
      repo.machineWarnings = check.warnings;
      repo.roster = rosterWithPresence(repo.roster, presence);
    }
    send(res, 200, home);
    return true;
  }
  // Agent records (records.mjs): GET /fleet/records[?app=]; GET|POST /fleet/records/<app>/<mode>.
  if (pathname === "/fleet/records" && req.method === "GET") {
    const app = new URL(req.url ?? "", "http://hub").searchParams.get("app");
    send(res, 200, { records: recordList(notesDocument(), app).map(recordWithChat) });
    return true;
  }
  const recordMatch = pathname.match(/^\/fleet\/records\/([^/]+)\/([a-z]+)$/);
  if (recordMatch) {
    const app = decodeURIComponent(recordMatch[1]);
    const mode = recordMatch[2];
    if (!AGENT_MODES.includes(mode))
      return (send(res, 404, { error: `mode is one of ${AGENT_MODES.join(", ")}` }), true);
    if (req.method === "GET") {
      const record = getRecord(notesDocument(), app, mode);
      if (!record) send(res, 404, { error: `${app} has no ${mode} record` });
      else send(res, 200, { record: recordWithChat(record) });
      return true;
    }
    if (req.method !== "POST")
      return (send(res, 405, { error: "method-not-allowed" }, { allow: "GET, POST" }), true);
    const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}");
    // The chat's machine, when the caller named only the thread.
    if (body?.chat && typeof body.chat === "object" && !body.chat.environmentId)
      body.chat.environmentId = reportedChats().get(body.chat.threadId)?.environmentId ?? null;
    const result = changeProjects(login, (doc, at) => updateRecord(doc, app, mode, body, at));
    if (result?.error) return (send(res, 400, result), true);
    if (result.moved) log("record moved its chat", { record: result.record.id, ...result.moved });
    statusChanged();
    send(res, 200, { ...result, record: recordWithChat(result.record) });
    return true;
  }
  // A chat's agent type on this repo: POST { role: frontend|developer|maintenance|null }.
  const agentMatch = pathname.match(/^\/fleet\/projects\/([^/]+)\/agents\/([^/]{1,300})$/);
  if (agentMatch) {
    if (req.method !== "POST") {
      send(res, 405, { error: "method-not-allowed" }, { allow: "POST" });
      return true;
    }
    const app = decodeURIComponent(agentMatch[1]);
    const threadId = decodeURIComponent(agentMatch[2]);
    const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}");
    const role = body?.role ?? null;
    const result = changeProjects(login, (doc, at) => setAgentRole(doc, app, threadId, role, at));
    if (result?.error) return (send(res, /^no such/.test(result.error) ? 404 : 400, result), true);
    statusChanged();
    send(res, 200, { ...result, page: pageOf(app) });
    return true;
  }
  const chatsMatch = pathname.match(/^\/fleet\/projects\/([^/]+)\/chats(?:\/([^/]{1,300}))?$/);
  if (chatsMatch) {
    const app = decodeURIComponent(chatsMatch[1]);
    if (req.method === "GET" && !chatsMatch[2]) {
      send(res, 200, { chats: olderChats(notesDocument(), app, workStatus().chats) });
      return true;
    }
    if (req.method !== "POST" || !chatsMatch[2]) {
      send(res, 405, { error: "method-not-allowed" }, { allow: "GET, POST" });
      return true;
    }
    const threadId = decodeURIComponent(chatsMatch[2]);
    const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}");
    const result = changeProjects(login, (doc, at) => reconcileChat(doc, threadId, body?.note, at));
    if (result?.error) return (send(res, 400, result), true);
    statusChanged();
    send(res, 200, result);
    return true;
  }
  if (pathname === "/fleet/tickets" && req.method === "GET") {
    send(res, 200, { tickets: ticketList(notesDocument()) });
    return true;
  }
  const match = pathname.match(
    /^\/fleet\/projects\/([^/]+)(?:\/(backlog|tickets)(?:\/([\w-]{1,40}))?)?$/,
  );
  if (!match) return false;
  const app = decodeURIComponent(match[1]);
  const [, , list, itemId] = match;
  if (req.method === "GET" && !list) {
    send(res, 200, pageOf(app));
    return true;
  }
  // The ticket archive: every ticket of this repo, closed ones included.
  if (req.method === "GET" && list === "tickets" && !itemId) {
    send(res, 200, {
      tickets: ticketList(notesDocument(), app, { closedDays: Number.POSITIVE_INFINITY }),
    });
    return true;
  }
  if (req.method !== "POST") {
    send(res, 405, { error: "method-not-allowed" }, { allow: "GET, POST" });
    return true;
  }
  const body = JSON.parse((await readBody(req, 64 * 1024)) || "{}");
  // Ids are made once, outside the change, so its preview and its save agree.
  const newId = NodeCrypto.randomUUID().slice(0, 8);
  const liveChat = liveChatNow();
  const changes = {
    page: (doc, at) => updateProject(doc, app, body, at),
    backlog: itemId
      ? (doc, at) => updateBacklogItem(doc, itemId, body, at, liveChat)
      : Array.isArray(body?.order)
        ? (doc, at) => orderBacklog(doc, app, body.lane, body.order, at)
        : (doc, at) => addBacklogItem(doc, { ...body, app }, at, newId),
    tickets: itemId
      ? (doc, at) => updateTicket(doc, itemId, body, at, newId)
      : (doc, at) => addTicket(doc, { ...body, app }, at, newId),
  };
  const result = changeProjects(login, changes[list ?? "page"]);
  if (result?.error) {
    send(res, /^no such/.test(result.error) ? 404 : 400, result);
    return true;
  }
  send(res, 200, { ...result, page: pageOf(app) });
  return true;
}

const server = NodeHttp.createServer(async (req, res) => {
  try {
    const login = callerLogin(req);
    const { pathname } = new URL(req.url, "http://hub");
    const owner = login !== null && OWNERS.has(login);
    const guest = login !== null && GUESTS.has(login);
    if (!owner && !(guest && isGuestPath(pathname))) {
      log("refused", { login, path: req.url });
      send(res, 403, "This hub only answers its owner's Tailscale login.");
      return;
    }
    if (await handleArtifacts(pathname, req, res, login, owner)) return;
    if (
      (pathname.startsWith("/fleet/desk") ||
        pathname === "/fleet/status" ||
        pathname === "/fleet/chats" ||
        pathname.startsWith("/fleet/wake")) &&
      (await handleDesk(pathname, req, res))
    )
      return;
    if (
      (PAGES[pathname] ||
        pathname === "/fleet/nav" ||
        pathname === "/fleet/sidebar" ||
        pathname === "/fleet/needs" ||
        pathname === "/fleet/phone-now" ||
        pathname === "/fleet/reminders" ||
        pathname === "/fleet/items-home" ||
        pathname.startsWith("/fleet/asks/") ||
        pathname === "/fleet/ping" ||
        pathname.startsWith("/fleet/workpages") ||
        pathname.startsWith("/fleet/workitems/") ||
        pathname === "/fleet/home" ||
        pathname === "/fleet/tickets" ||
        pathname.startsWith("/fleet/projects") ||
        pathname.startsWith("/fleet/records")) &&
      (await handleProjects(pathname, req, res, login))
    )
      return;
    if (pathname.startsWith("/fleet/files") && (await handleFiles(pathname, req, res))) return;
    if (pathname.startsWith("/fleet/updates") && (await handleUpdates(pathname, req, res, login)))
      return;
    if (pathname === "/fleet/events" && owner) {
      handleEvents(req, res);
      return;
    }
    // The fleet's T3 server program (fleet/build-server.sh puts it here); each Install fetches it.
    // A branch's own build sits under /fleet/server/<channel>/, so a pilot never moves the others.
    const serverFile = pathname.match(
      /^\/fleet\/server\/(?:([a-z0-9-]{1,32})\/)?(meta\.json|t3-(?:linux|darwin)-(?:x64|arm64))$/,
    );
    if (serverFile && req.method === "GET") {
      const dir = serverFile[1] ? `server-${serverFile[1]}` : "server";
      const file = NodePath.join(DATA_ROOT, dir, serverFile[2]);
      const stat = await NodeFSP.stat(file).catch(() => null);
      if (!stat) return send(res, 404, { error: "no fleet server build" });
      res.writeHead(200, {
        "content-type":
          serverFile[2] === "meta.json" ? "application/json" : "application/octet-stream",
        "content-length": stat.size,
        "cache-control": "no-store",
      });
      NodeFS.createReadStream(file).pipe(res);
      return;
    }
    if (pathname === "/fleet/whoami") {
      // owner: the app's "Me" release stage turns a flag on for the hub's owners only.
      send(res, 200, { login, owner });
      return;
    }
    const documentName = pathname.match(/^\/fleet\/(\w+)$/)?.[1];
    if (documentName && Object.hasOwn(DOCUMENTS, documentName)) {
      await handleDocument(documentName, req, res, login);
      return;
    }
    await serveStatic(req, res);
  } catch (error) {
    const status = error?.status ?? (error instanceof SyntaxError ? 400 : 500);
    log("error", { status, error: String(error?.message ?? error) });
    if (!res.headersSent)
      send(res, status, { error: status === 500 ? "internal" : String(error.message) });
    else res.destroy();
  }
});

if (OWNERS.size === 0) {
  console.error("Set HUB_OWNERS to your Tailscale login (for example you@example.com).");
  process.exit(1);
}
await NodeFSP.mkdir(DATA_ROOT, { recursive: true, mode: 0o700 });
notes = openNotesDb(NodePath.join(DATA_ROOT, "hub.sqlite"));
if (notes.importOnce(await readDocument("desknotes"))) log("desknotes imported into hub.sqlite");
// Items whose checks were settled under an older status rule get the current one at start, so an
// item whose newest checks all passed reads Done instead of sitting at Agent working.
if (resettleAll(structuredClone(notesDocument().workItems ?? {})) > 0) {
  let resettled = 0;
  notes.change((doc) => {
    resettled = resettleAll(doc.workItems);
  }, "hub");
  log("work items resettled", { resettled });
}
// Agent records (contract step 1): existing role assignments become records once, then Rigo's
// decided records apply once each. Previewed on a copy, so a bad seed never half-saves.
{
  const preview = structuredClone(notesDocument());
  const made = migrateRecords(preview, new Date().toISOString());
  const seeded = applySeeds(preview, RECORD_SEEDS, new Date().toISOString());
  if (seeded.error) log("record seed refused", { error: seeded.error });
  else if (made > 0 || seeded.applied.length > 0) {
    notes.change((doc, at) => {
      migrateRecords(doc, at);
      applySeeds(doc, RECORD_SEEDS, at);
    }, "hub");
    log("agent records ready", { made, seeded: seeded.applied });
  }
}
// desknotes.json stays a copy of the latest notes (a few seconds behind), so an older hub release
// still starts with today's notes if this one is rolled back.
let mirror = null;
notes.onChange((saved) => {
  log("desknotes saved", saved);
  broadcast("desknotes", { version: saved.version });
  statusChanged();
  clearTimeout(mirror);
  mirror = setTimeout(() => {
    const file = documentFile("desknotes");
    const tmp = `${file}.${process.pid}.tmp`;
    NodeFSP.writeFile(tmp, JSON.stringify(notes.read()), { mode: 0o600 })
      .then(() => NodeFSP.rename(tmp, file))
      .catch((error) => log("desknotes mirror failed", { error: String(error) }));
  }, 5_000);
});
// Nightly: drop old superseded changes and keep 14 days of database copies in data/backups.
const BACKUP_DIR = NodePath.join(DATA_ROOT, "backups");
async function nightly() {
  try {
    notes.prune();
    await NodeFSP.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
    await notes.backup(
      NodePath.join(BACKUP_DIR, `hub-${new Date().toISOString().slice(0, 10)}.sqlite`),
    );
    const kept = (await NodeFSP.readdir(BACKUP_DIR))
      .filter((name) => name.startsWith("hub-"))
      .sort();
    for (const name of kept.slice(0, Math.max(0, kept.length - 14))) {
      await NodeFSP.rm(NodePath.join(BACKUP_DIR, name), { force: true });
    }
  } catch (error) {
    log("nightly backup failed", { error: String(error) });
  }
}
setTimeout(() => void nightly(), 60_000);
setInterval(() => void nightly(), 24 * 60 * 60 * 1000);
await desk.start();
const connector = createConnector({
  dataRoot: DATA_ROOT,
  owners: OWNERS,
  readSetting,
  // The connector's writes (inbox notes) go through the same queue and version as the Board's.
  changeNotes: async (change) => {
    notes.change((doc, at) => {
      doc.schemaVersion ??= 1;
      change(doc, at);
    }, "connector");
  },
  liveChat: (...args) => liveChatNow()(...args),
  readNotes: async () => {
    const record = notes.read();
    try {
      return record.document ? JSON.parse(record.document) : null;
    } catch {
      return null;
    }
  },
  log,
});
NodeHttp.createServer((req, res) => void connector(req, res)).listen(
  CONNECTOR_PORT,
  "127.0.0.1",
  () => {
    log("connector listening", { port: CONNECTOR_PORT });
  },
);
server.listen(PORT, "127.0.0.1", () => {
  log("hub listening", { port: PORT, web: WEB_ROOT, data: DATA_ROOT, owners: [...OWNERS] });
});
