#!/usr/bin/env node
// Fleet hub: serves the hosted fleet UI, the shared documents (connection catalog, desk notes) and
// artifacts (pages agents publish, at /a/<id>). Listens on loopback behind
// `tailscale serve`, which adds the caller's `Tailscale-User-Login`. HUB_OWNERS may use all of it;
// HUB_GUESTS may only open and fill in artifacts. Node 20+, no dependencies. See fleet/README.md.

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodePerfHooks from "node:perf_hooks";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import * as NodeV8 from "node:v8";
import * as NodeZlib from "node:zlib";

import { tidyChanges } from "./audit.mjs";
import {
  auditContext,
  auditorStamp,
  auditTarget,
  closeFinding,
  fileFinding,
  findingsSummary,
  findingsView,
} from "./accountability.mjs";
import {
  findingsDue,
  findingsOf,
  findingState,
  findingChat,
  planFindings,
  recheckFinding,
  replyFinding,
  stillOpen,
} from "./findingRoutes.mjs";
import { buildsMilestone, charterSpans, checkinChats, planCheckin } from "./charters.mjs";
import { earlyFinishes, planCheckInAlerts, withCheckIns } from "./checkIns.mjs";
import { agentLog, agentLogThreads } from "./agentLog.mjs";
import { fridaySummary } from "./fridaySummary.mjs";
import { idleItemsChats, planIdleItems } from "./idleItems.mjs";
import {
  activityEntry,
  activityView,
  actorOf,
  hubBuild,
  hubEnvironment,
  recordActivity,
  writeStamp,
} from "./activity.mjs";
import {
  clearedCookie,
  createLimiter,
  createSetupCode,
  endSession,
  sessionCookie,
  sessionToken,
  sessionValid,
  setPassword,
  startSession,
  verifyPassword,
} from "./rigoSignIn.mjs";
import {
  chatPlaces,
  chatPresence,
  chatSummary,
  projectApp,
  needsYou as needsYouInChat,
  rosterWithPresence,
} from "./chatSummary.mjs";
import { sidebarView } from "./sidebarView.mjs";
import { changePins, pinsOf } from "./pins.mjs";
import { repoCompare, savedRepoOrder, setRepoOrder } from "./repoOrder.mjs";
import { isTailnetUrl, pingApp } from "./appPing.mjs";
import { IMAGE_ID, IMAGE_MIME, MAX_IMAGE_BYTES, sniffImage } from "./pageImages.mjs";
import { artifactResponse } from "./artifactRoute.mjs";
import { docPage } from "./docPage.mjs";
import {
  cleanAuthor,
  cleanTabs,
  editTab,
  restoredTabs,
  versionRecord,
  versionSummary,
  wordDiff,
} from "./livingDocs.mjs";
import {
  acceptedHtml,
  anchorOn,
  cleanComment,
  commentNotice,
  displayName,
  editNotice,
  htmlText,
  MAX_COMMENT,
  suggestionMeta,
} from "./docNotes.mjs";
import { diagramTools } from "./diagramTools.mjs";
import {
  deliveryJobs,
  deliveryTarget,
  hasQueued,
  markDelivered,
  recordSubmission,
  dropActedOn,
  MAX_SKETCH_SCREENS,
  pageRound,
  pageScreens,
} from "./pageDelivery.mjs";
import { historyRange, readHistoryReport } from "./history.mjs";
import { modelPrices } from "./modelPrices.mjs";
import { historyCollector, historyStore, postgresHistory, sqliteHistory } from "./historyStore.mjs";
import { retiredPageForward } from "./retiredPages.mjs";
import { parentChat } from "./chatCrew.mjs";
import { itemRuns } from "./itemRuns.mjs";
import { itemsHome } from "./itemsHome.mjs";
import { helpersOf, howItWorks, howItWorksIndex, threadIndex } from "./howItWorks.mjs";
import {
  cleanSubscription,
  loadVapid,
  planAlert,
  readSubscriptions,
  sendAlerts,
  writeSubscriptions,
} from "./push.mjs";
import {
  agentName,
  isSnoozeWrite,
  itemsApp,
  needSnoozeBody,
  twinAnswers,
  twinSettles,
} from "./needs.mjs";
import { needsView, rowSnoozesOf, snoozeRow } from "./phoneNow.mjs";
import { closeReviewsForPage } from "./reviewQueue.mjs";
import { activeReminders, changeReminder } from "./reminders.mjs";
import {
  chatAsks,
  waitingItemNumbers,
  untestedCardItems,
  helperParent,
  planSettleWake,
  filedForRigo,
  tagMaybeSettled,
  idle as threadIdle,
  rigoSpokeAt,
  stampReminded,
  nextBacked,
  wakeMode,
} from "./staleAsks.mjs";
import { handoversDue, planHandovers } from "./backlogQueue.mjs";
import {
  auditCheck,
  changeItems,
  itemsView,
  markAgentRead,
  planWake,
  resettleAll,
  setStatusRule,
  chatMode,
  setDoneWhenLive,
  doneAllLive,
  closeAllAnswered,
  wakeDue,
  MODE_ASK,
  WAKE_KEEP_MS,
} from "./workItems.mjs";
import { DEFAULT_LIVE_APPS, DEFAULT_TEST_SITES } from "./liveCheck.mjs";
import {
  followUpInstallOk,
  markInstalled,
  setAutoRelease,
  setDeployNext,
  setRollingSince,
  waitsForInstall,
} from "./deployPick.mjs";
import { batchClearance, handedBatch, releaseHandoffs } from "./releaseBatches.mjs";
import { notesWriteError, roleOf, rulesOn } from "./whoMay.mjs";
import { moveRetiredAsks, retiredAskError } from "./oneAsk.mjs";
import {
  lastMoveTo,
  movedAway,
  movedMeanwhile,
  movedNotice,
  movedWriteError,
  moveItems,
  moveSenderError,
  undoMove,
  withMovedParents,
} from "./itemsMove.mjs";
import { handoffsOn } from "./handoffs.mjs";
import { checkFlagProof, githubReader, needsProof } from "./flagProof.mjs";
import {
  mergeWakesNow,
  planFailedCardWake,
  planHelperWake,
  planNudgeWake,
  planStallWake,
  stallWakeDue,
} from "./stalls.mjs";
import {
  AGENT_MODES,
  applySeeds,
  currentChat,
  getRecord,
  migrateRecords,
  RECORD_SEEDS,
  recordList,
  appSetup,
  recordOfChat,
  agentModeOf,
  setRecordTitle,
  updateRecord,
} from "./records.mjs";
import { createConnector } from "./connector.mjs";
import {
  keepWorkingLogins,
  LOGIN_EXPIRY_THREAD,
  loginExpiryNeeds,
  servedCatalog,
} from "./catalogGuard.mjs";
import { createDesk } from "./desk.mjs";
import { chatSlice, copyError, isThreadId, putCopy } from "./previewCopy.mjs";
import { hubFlags } from "./hubFlags.mjs";
import { applyWorkAction, parseWorkAction, workActionError } from "./workActions.mjs";
import { workReadError, workReadView } from "./workReads.mjs";
import { createReadMemory, pageRead } from "./itemsDelta.mjs";
import { backupsToDrop } from "./dbCopy.mjs";
import { knownHelpers, senderError, senderOf, withSender } from "./sender.mjs";
import {
  allowMachine,
  chatTokenError,
  chatTokenOf,
  chatTokensOn,
  declineMachine,
  emptyKeys,
  enrollMachine,
  loadKeys,
  MACHINE_KEY_THREAD,
  machineChatError,
  machineKeyError,
  machineKeyNeeds,
  machineKeyOf,
  pinChats,
  POLICIES,
  saveKeys,
  waitingMachines,
} from "./chatTokens.mjs";
import {
  chatDeleted,
  popupAnswered,
  readSpoke,
  typedPress,
  typedRecorded,
  typedRefused,
} from "./chatSettles.mjs";
import { openNotesDb } from "./notesDb.mjs";
import {
  STORE_THREAD,
  changesBody,
  etagRead,
  feedEvent,
  openHubStore,
  storeMode,
  storeNeeds,
  viewEtag,
} from "./hubStore.mjs";
import {
  HUB_LOAD_THREAD,
  loadMonitor,
  memoryMonitor,
  notesCache,
  restartGate,
  routeName,
} from "./hubLoad.mjs";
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
  repoPages,
  setAgentRole,
  ticketList,
  liveAgentChat,
  updateBacklogItem,
  orderBacklog,
  updateProject,
  updateTicket,
  ROLE_NAMES,
  ensure as ensureSections,
} from "./projects.mjs";
import { settleTickets, ticketOnYou } from "./ticketAsk.mjs";
import { feedbackCounts } from "./entryHistory.mjs";
import { chatArtifacts, chatDoc, setArtifactStatus } from "./chatArtifacts.mjs";
import { deleteNote, notesAccessError, notesOf, openNotesStore, saveNote } from "./myNotes.mjs";

const PORT = Number(process.env.HUB_PORT ?? 3790);
// The Dev Desk connector's own port, published by `tailscale funnel`; only connector paths answer.
const CONNECTOR_PORT = Number(process.env.HUB_CONNECTOR_PORT ?? 3791);
const WEB_ROOT = NodePath.resolve(process.env.HUB_WEB ?? "./web");
const DATA_ROOT = NodePath.resolve(process.env.HUB_DATA ?? "./data");
// #70: preview or live and the commit this hub runs, set here and stamped on every Work Items write.
const HUB_ENVIRONMENT = hubEnvironment(process.env);
const HUB_BUILD = hubBuild(
  process.env,
  (() => {
    try {
      return NodeFS.readFileSync(new URL("./hub-commit", import.meta.url), "utf8");
    } catch {
      return null;
    }
  })(),
);
// #93: who may do what (whoMay.mjs), shipped in batch #4. HUB_WHO_MAY=off turns it off (tests).
const RULES_ON = rulesOn({ override: process.env.HUB_WHO_MAY });
// The hub's own release flags (hubFlags.mjs): release-flags.json shipped beside the hub.
const RELEASE_FLAGS = (() => {
  for (const where of ["./release-flags.json", "../../release-flags.json"])
    try {
      return JSON.parse(NodeFS.readFileSync(new URL(where, import.meta.url), "utf8"));
    } catch {
      // Next place.
    }
  return null;
})();
const HUB_FLAGS = hubFlags({
  environment: HUB_ENVIRONMENT,
  flags: RELEASE_FLAGS,
  env: process.env,
});
// marks waiting on Rigo count as his move on every screen, with the flag on.
setStatusRule({
  marks: HUB_FLAGS.oneStatus,
  testGuard: true,
  waitGuard: true,
});
// passed, live items go to Done by the hub, with the flag on.
setDoneWhenLive(true);
// Rigo's closing answers close items, with the flag on.
// A Deploy press while one runs queues, with the flag on (deployPick.mjs).
setDeployNext(HUB_FLAGS.deployNext);
// Typed chats still stored as Hands-on work as Realtime, with the flag on.
setAutoRelease(true);
// Per-machine keys and per-chat tokens; HUB_CHAT_TOKENS=off turns them off.
const CHAT_TOKENS_ON = chatTokensOn({
  environment: HUB_ENVIRONMENT,
  override: process.env.HUB_CHAT_TOKENS,
});
// How a machine's new or changed key is accepted (chatTokens.mjs enrollMachine).
const KEY_POLICY = POLICIES.includes(process.env.HUB_KEY_POLICY)
  ? process.env.HUB_KEY_POLICY
  : "first";
// #98: agents own their hand-offs (handoffs.mjs); HUB_HANDOFFS=off turns them off (tests only).
const HANDOFFS_ON = handoffsOn({ override: process.env.HUB_HANDOFFS });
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
  // Per-screen reads: an ETag of the rev and the body, and 304 when it matches.
  if (res.etagOn && status === 200 && typeof body !== "string") {
    const etag = viewEtag(notes.read().version, payload, (text) =>
      NodeCrypto.createHash("sha1").update(text).digest("base64url").slice(0, 22),
    );
    const extra = { etag, "cache-control": "no-cache", "x-hub-rev": String(notes.read().version) };
    if (res.etagMatch === etag) {
      res.writeHead(304, extra);
      res.end();
      return;
    }
    res.writeHead(status, { "content-type": "application/json", ...extra, ...headers });
    res.end(payload);
    return;
  }
  res.writeHead(status, {
    "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

// Open Boards listen here (Server-Sent Events) and refetch what changed instead of polling.
const listeners = new Set();
/** Every artifact (hub pages: reports, mockups, alignment pages). */
// Artifact summaries kept in memory after the first read, updated on every write, so a chat's
// Artifacts pop-up doesn't read every page's HTML.
let artifactIndex = null;
// Living docs in Postgres (docStore.mjs) with the flag on and a database there; null = files.
let docs = null;
/** What the index keeps beyond id, title and kind; a living doc adds its tabs (no contents). */
const artifactSummaryExtras = (artifact) => ({
  thread: artifact.thread,
  version: artifact.version,
  createdAt: artifact.createdAt,
  updatedAt: artifact.updatedAt,
  ...(artifact.kind === "doc"
    ? {
        tabs: (artifact.tabs ?? []).map(({ key, title, version }) => ({ key, title, version })),
      }
    : {}),
});

async function artifactSummaries() {
  if (artifactIndex) return [...artifactIndex.values()];
  await NodeFSP.mkdir(ARTIFACT_DIR, { recursive: true, mode: 0o700 });
  const files = (await NodeFSP.readdir(ARTIFACT_DIR)).filter((f) => f.endsWith(".json"));
  const list = [];
  for (const file of files) {
    const artifact = await readArtifact(file.slice(0, -5));
    // Test sheets are retired (#53): checks are test cards on Work Items.
    if (!artifact || artifact.kind === "sheet") continue;
    list.push({
      id: artifact.id,
      title: artifact.title,
      kind: artifact.kind,
      ...artifactSummaryExtras(artifact),
    });
  }
  for (const id of docs?.ids ?? []) {
    if (list.some((summary) => summary.id === id)) continue;
    const doc = await docs.read(id);
    if (doc) list.push({ id, title: doc.title, kind: doc.kind, ...artifactSummaryExtras(doc) });
  }
  artifactIndex = new Map(list.map((summary) => [summary.id, summary]));
  return list;
}

function broadcast(topic, data = {}) {
  const line = `event: ${topic}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) res.write(line);
}
/** How often the event stream beats; pages time out a stream silent for two beats and a margin. */
const BEAT_MS = 25_000;
function handleEvents(req, res) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    // no-transform: a compressing proxy (the dev server's, #7) would hold events back to fill
    // its buffer; this tells it, and any other, to pass the stream through untouched.
    "cache-control": "no-store, no-transform",
    // Proxies must pass each event on as it's written.
    "x-accel-buffering": "no",
  });
  // The notes version now, so a screen whose reads are at least this new needn't re-read, and the
  // beat interval, from which the page times out a silent stream (hubEvents.ts silentMs).
  const hello = { version: notes.read().version, beatMs: BEAT_MS };
  res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify(hello)}\n\n`);
  listeners.add(res);
  // Every beat keeps proxies from closing an idle stream. It is a named event (older pages ignore
  // the name), so a page can tell a silent dead stream from a quiet one.
  const beatLine = "event: beat\ndata: {}\n\n";
  const beat = setInterval(() => res.write(beatLine), BEAT_MS);
  req.on("close", () => {
    clearInterval(beat);
    listeners.delete(res);
  });
}

// The Dev Desk notes live in SQLite (notesDb.mjs); opened at start-up, after the data folder.
let notes = null;
// The permanent history (historyStore.mjs); opened at start-up, after the notes.
let history = null;
const prices = modelPrices({ file: NodePath.join(DATA_ROOT, "model-prices.json"), log });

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

// The saved catalog, kept for the shared logins' expiry warning on Needs you.
let catalogText = null;
readDocument("catalog").then(
  (record) => {
    catalogText ??= record.document ?? null;
  },
  (error) => log("catalog read failed", { error: String(error) }),
);
/** Needs you entries raised outside a chat's Work Items: the hub's own health and the logins' expiry. */
const hubNeeds = () => [
  ...hubLoad.needs(),
  ...hubMemory.needs(),
  ...storeNeeds(notes.status(), new Date().toISOString()),
  ...loginExpiryNeeds(catalogText, Date.now()),
  ...(CHAT_TOKENS_ON ? machineKeyNeeds(machineKeys) : []),
];

/** What a client gets of a stored record: the catalog never carries device-bound logins. */
const served = (name, record) =>
  name === "catalog" && typeof record?.document === "string"
    ? { ...record, document: servedCatalog(record.document) }
    : record;

async function handleDocument(name, req, res, login) {
  if (req.method === "GET") {
    const record = name === "desknotes" ? notes.read() : await readDocument(name);
    send(res, 200, served(name, record));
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
  let parsed;
  try {
    parsed = JSON.parse(body.document);
  } catch {
    send(res, 400, { error: `${name} not valid JSON` });
    return;
  }
  if (!DOCUMENTS[name](parsed)) {
    send(res, 400, { error: `not a ${name} document` });
    return;
  }
  if (name === "desknotes") {
    // whole-notes PUTs retire once no desk.mjs copy sends them; log who still does.
    log("desknotes put", {
      sender: senderOf(req.headers),
      agent: String(req.headers["user-agent"] ?? "").slice(0, 120),
    });
    // #93: an agent's raw notes write never changes Work Items, records, hub settings or another
    // chat's role, and never makes a chat the auditor.
    const sender = senderOf(req.headers);
    // #88: a chat's notes write needs its token; Rigo's page (signed in or not) is unchanged.
    const untrusted =
      CHAT_TOKENS_ON || sender || !fromHubPage(req) ? chatTrustError(req, "desknotes") : null;
    if (untrusted) {
      send(res, 403, { error: untrusted });
      return;
    }
    // #95: nor files a "decide" card or sets the chat's "waiting on you" line.
    const agent = !rigoFrom(req);
    const check = agent
      ? (changes) =>
          (RULES_ON ? notesWriteError(changes, { sender }) : null) ?? retiredAskError(changes)
      : null;
    const outcome = await notes.save({
      baseVersion: body.baseVersion,
      document: parsed,
      by: login,
      check,
    });
    if (outcome.refused) {
      log("refused notes write", { sender, error: outcome.refused });
      send(res, 403, { error: outcome.refused });
      return;
    }
    if (outcome.conflict) {
      send(res, 409, { error: "version-conflict", ...outcome.conflict });
      return;
    }
    send(res, 200, outcome.saved);
    return;
  }
  const result = writeQueue.then(async () => {
    const current = await readDocument(name);
    if (current.version !== body.baseVersion) return { conflict: served(name, current) };
    let document = body.document;
    if (name === "catalog") {
      // An old copy on another device must not put back expired machine logins.
      const guarded = keepWorkingLogins(document, current.document);
      if (guarded.error) return { invalid: guarded.error };
      if (guarded.kept.length) log("catalog kept newer logins", { kept: guarded.kept, by: login });
      document = guarded.text;
    }
    const next = {
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: login,
      document,
    };
    await writeDocument(name, next);
    if (name === "catalog") catalogText = document;
    return { saved: next };
  });
  // A failed save must not stop the ones queued after it.
  writeQueue = result.catch(() => {});
  const outcome = await result;
  if (outcome.invalid) {
    send(res, 400, { error: outcome.invalid });
    return;
  }
  if (outcome.conflict) {
    send(res, 409, { error: "version-conflict", ...outcome.conflict });
    return;
  }
  log(`${name} saved`, { version: outcome.saved.version, by: login });
  send(res, 200, { version: outcome.saved.version, updatedAt: outcome.saved.updatedAt });
}

// Pictures attached to inbox notes: images only, kept in the data folder, served to owners.
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
};

// #99: old inbox-note pictures (uploads retired) still show where the notes link them.
const FILES_DIR = NodePath.join(DATA_ROOT, "files");
async function handleOldFiles(pathname, req, res) {
  const file = pathname.match(/^\/fleet\/files\/([a-f0-9]{18}\.(png|jpg|gif|webp|heic))$/);
  if (!file || req.method !== "GET") return false;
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

// An artifact is a page an agent publishes (its own HTML) plus what people did on
// it: saved page state, submissions, and who changed what. Agents publish through
// their T3 server; people open /a/<id> inline in a chat, in the Review window, or on their own.

const ARTIFACT_ID = /^[a-z0-9]{12}$/;
// T3's page theme, built from packages/shared by fleet/deploy-hub.sh.
const ARTIFACT_ASSETS = (() => {
  try {
    return JSON.parse(
      NodeFS.readFileSync(new URL("./artifact-assets.json", import.meta.url), "utf8"),
    );
  } catch {
    return { themeHead: "" };
  }
})();
const MAX_ARTIFACT_BYTES = 1024 * 1024;
const MAX_NOTE = 4000;

const isGuestPath = (pathname) =>
  /^\/a\/[a-z0-9]{12}$/.test(pathname) ||
  pathname === "/fleet/artifacts/mermaid.js" ||
  /^\/fleet\/artifacts\/[a-z0-9]{12}(?:\/(?:state|submit|files|events|versions|restore))?$/.test(
    pathname,
  ) ||
  /^\/fleet\/artifacts\/[a-z0-9]{12}\/versions\/\d{1,9}$/.test(pathname) ||
  /^\/fleet\/artifacts\/[a-z0-9]{12}\/files\/[a-f0-9]{18}\.(?:png|jpg|gif|webp|heic)$/.test(
    pathname,
  ) ||
  pathname === "/fleet/whoami";

// Diagram tabs are drawn by Mermaid served from the hub itself, never a CDN: the hub's npm
// install puts it here (a preview hub gets a copy from fleet/dev-review.sh).
const MERMAID_FILE = new URL("./node_modules/mermaid/dist/mermaid.min.js", import.meta.url);
async function serveMermaid(res) {
  const info = await NodeFSP.stat(MERMAID_FILE).catch(() => null);
  if (!info) return send(res, 404, "Mermaid isn't installed on this hub (npm ci in its folder).");
  res.writeHead(200, {
    "content-type": MIME[".js"],
    "content-length": info.size,
    "cache-control": "public, max-age=86400",
    "x-content-type-options": "nosniff",
  });
  NodeFS.createReadStream(MERMAID_FILE).pipe(res);
}

const artifactFile = (id) => NodePath.join(ARTIFACT_DIR, `${id}.json`);

async function readArtifact(id) {
  if (docs?.has(id)) return docs.read(id);
  try {
    return JSON.parse(await NodeFSP.readFile(artifactFile(id), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeArtifact(artifact) {
  if (docs && artifact.kind === "doc") await docs.saveHead(artifact);
  else {
    await NodeFSP.mkdir(ARTIFACT_DIR, { recursive: true, mode: 0o700 });
    const file = artifactFile(artifact.id);
    const tmp = `${file}.${process.pid}.tmp`;
    await NodeFSP.writeFile(tmp, JSON.stringify(artifact), { mode: 0o600 });
    await NodeFSP.rename(tmp, file);
  }
  artifactWritten(artifact);
}

/** What every saved artifact tells the index, open Boards and open doc pages. */
function artifactWritten(artifact) {
  artifactIndex?.set(artifact.id, {
    id: artifact.id,
    title: artifact.title,
    kind: artifact.kind,
    ...artifactSummaryExtras(artifact),
  });
  broadcast("sheets", { id: artifact.id });
  if (artifact.kind === "doc") docChanged(artifact);
  statusChanged();
}

// Living docs: each open doc page listens on its own stream and re-reads on "version".
const docListeners = new Map();
function docChanged(doc) {
  const last = doc.versions?.at(-1);
  const line = `event: version\ndata: ${JSON.stringify({ version: doc.version, tab: last?.tab ?? null })}\n\n`;
  for (const res of docListeners.get(doc.id) ?? []) res.write(line);
}
/** A comment or suggestion changed: open pages re-read the doc's notes. */
function docNotesChanged(id) {
  for (const res of docListeners.get(id) ?? []) res.write("event: notes\ndata: {}\n\n");
}
function handleDocEvents(id, req, res) {
  res.writeHead(200, {
    ...CORS,
    "content-type": "text/event-stream",
    "cache-control": "no-store, no-transform",
    "x-accel-buffering": "no",
  });
  res.write("retry: 5000\nevent: hello\ndata: {}\n\n");
  const set = docListeners.get(id) ?? new Set();
  docListeners.set(id, set);
  set.add(res);
  const beat = setInterval(() => res.write("event: beat\ndata: {}\n\n"), BEAT_MS);
  req.on("close", () => {
    clearInterval(beat);
    set.delete(res);
    if (set.size === 0) docListeners.delete(id);
  });
}

const docVersionsDir = (id) => NodePath.join(ARTIFACT_DIR, `${id}-versions`);
async function readDocVersion(id, version) {
  if (docs?.has(id)) return docs.readVersion(id, version);
  try {
    return JSON.parse(
      await NodeFSP.readFile(NodePath.join(docVersionsDir(id), `${version}.json`), "utf8"),
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** A doc's new version: its own file first (whole, for import as-is), then the doc itself. */
async function writeDocVersion(doc, change) {
  const record = versionRecord(doc, change);
  doc.versions = [...(doc.versions ?? []), versionSummary(record)];
  pushHistory(doc, {
    at: change.at,
    by: change.by,
    change: change.change === "tab" ? `edited ${change.tab}` : change.change,
  });
  if (docs) {
    await docs.saveVersion(doc, record);
    artifactWritten(doc);
    return;
  }
  const dir = docVersionsDir(doc.id);
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = NodePath.join(dir, `${doc.version}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  await NodeFSP.writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
  await NodeFSP.rename(tmp, file);
  await writeArtifact(doc);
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

/** What an artifact looks like to a reader: no page HTML, state and history included. */
function artifactSummary(artifact) {
  const { html: _html, ...rest } = artifact;
  return rest;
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
    state: artifact.state ?? null,
    submittedAt: artifact.submissions?.at(-1)?.at ?? null,
    delivers: true,
    sketchRounds: true,
  }).replace(/</g, "\\u003c");
  const script = `<script>window.__T3_ARTIFACT__=${boot};</script><script>${ARTIFACT_BRIDGE}</script>`;
  let html = artifact.html;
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
// Flag on (`delivers`): the hub queues a submit for the chat that published the page and
// returns it with its delivery; `submissions()` reads how far each got.
const ARTIFACT_BRIDGE = `(function(){var A=window.__T3_ARTIFACT__,base=new URL(location.href).origin+"/fleet/artifacts/"+A.id,fns=[],n=0;
function call(path,method,body){return fetch(base+path,{method:method,headers:{"content-type":"text/plain"},body:body===undefined?undefined:JSON.stringify(body)}).then(function(r){if(!r.ok)throw new Error("hub "+r.status);return r.json();});}
function toChat(text,data){if(window.parent===window)return Promise.resolve(false);return new Promise(function(done){var id="t3a-"+(++n);function on(e){var m=e.data;if(m&&m.type==="t3-page:result"&&m.id===id){removeEventListener("message",on);done(m.ok===true);}}addEventListener("message",on);parent.postMessage({type:"t3-page:send",id:id,text:text,data:data},"*");setTimeout(function(){removeEventListener("message",on);done(false);},8000);});}
function refresh(){return call("","GET").then(function(a){if(a.version!==A.version){location.reload();return;}if(JSON.stringify(a.state)!==JSON.stringify(A.state)){A.state=a.state;fns.forEach(function(f){f(A.state);});}}).catch(function(){});}
var menuOn=false;addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.type==="t3-page:link-menu-on")menuOn=true;});
document.addEventListener("contextmenu",function(e){if(!menuOn)return;var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var u;try{u=new URL(a.getAttribute("href"),location.href);}catch(x){return;}if(u.protocol!=="https:"&&u.protocol!=="http:")return;e.preventDefault();parent.postMessage({type:"t3-page:link-menu",url:u.href,x:e.clientX,y:e.clientY},"*");});
setInterval(function(){if(document.visibilityState==="visible")refresh();},15000);document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")refresh();});
window.t3artifact={get state(){return A.state;},id:A.id,title:A.title,intro:A.intro,app:A.app,where:A.where,submittedAt:A.submittedAt,
save:function(value){return call("/state","POST",{data:value}).then(function(a){A.state=a.state;return a.state;});},
submit:function(text,data){return call("/submit","POST",{text:text,round:data&&Number(data.round)||undefined}).then(function(r){var s=r&&r.submission||null;if(s&&s.delivery&&(r.repeat||s.delivery.status==="queued"))return{saved:true,chat:false,submission:s,repeat:r.repeat===true};return toChat(text,data).then(function(chat){return{saved:true,chat:chat,submission:s,repeat:false};});});},
submissions:function(){return call("","GET").then(function(a){return a.submissions||[];});},delivers:A.delivers===true,sketchRounds:A.sketchRounds===true,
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
    if (!artifact || artifact.kind === "sheet") {
      send(
        res,
        404,
        "This page was removed. Test sheets are retired: checks are on the Work Item.",
      );
      return true;
    }
    const plain = new URL(req.url, "http://hub").searchParams.has("plain");
    const fetchDest = req.headers["sec-fetch-dest"];
    if (artifactResponse({ owner, fetchDest, plain }) === "app") {
      await serveStatic(req, res);
      return true;
    }
    const body =
      artifact.kind === "doc"
        ? docPage(artifact, ARTIFACT_ASSETS.themeHead, {
            editing: docs?.has(artifact.id) === true,
            diagrams: HUB_FLAGS.diagrams,
          })
        : artifactPage(artifact);
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // Agent-written HTML on the hub's origin: the sandbox gives it an opaque origin, so it can
      // never read the catalog (machine sign-ins) or anything else owners can reach.
      // allow-popups-to-escape-sandbox: a tab the page opens (the app,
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
  if (pathname === "/fleet/artifacts/mermaid.js" && req.method === "GET") {
    await serveMermaid(res);
    return true;
  }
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
  // Pictures a page uploads: kept beside the artifact, readable by anyone who can
  // open the page. Sent as text/plain so the sandboxed page needs no preflight.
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
  if (await handleDocRoutes(pathname, req, res, reply, login, owner)) return true;
  const match = pathname.match(/^\/fleet\/artifacts\/([a-z0-9]{12})(?:\/(state|submit))?$/);
  if (!match || !ARTIFACT_ID.test(match[1])) return (reply(404, { error: "not-found" }), true);
  const [, id, action] = match;
  if (!action) {
    if (req.method === "GET") {
      // The lead reading its page's marks (artifact.mjs read): marks still queued are acted on.
      const leadRead = new URL(req.url, "http://hub").searchParams.get("read") === "lead";
      const artifact = leadRead
        ? await serialized(async () => {
            const found = await readArtifact(id);
            if (!found) return null;
            found.leadReadAt = new Date().toISOString();
            dropActedOn(found);
            await writeArtifact(found);
            return found;
          })
        : await readArtifact(id);
      if (!artifact) return (reply(404, { error: "not-found" }), true);
      reply(200, artifactSummary(artifact));
      return true;
    }
    if (req.method !== "PUT") return (reply(405, { error: "method-not-allowed" }), true);
    if (!owner) return (reply(403, { error: "owners only" }), true);
    return publishArtifact(id, false, req, reply, login);
  }
  if (req.method !== "POST") return (reply(405, { error: "method-not-allowed" }), true);
  const body = await readJsonBody(req);
  const outcome = await serialized(async () => {
    const artifact = await readArtifact(id);
    if (!artifact) return { status: 404, body: { error: "not-found" } };
    const at = new Date().toISOString();
    if (action === "submit") {
      const text = typeof body?.text === "string" ? body.text.slice(0, MAX_NOTE) : "";
      const target = deliveryTarget(artifact, pageChats());
      const round = Number.isInteger(body?.round) && body.round > 0 ? body.round : null;
      const { submission, repeat } = recordSubmission(artifact, {
        at,
        by: login,
        text,
        id: NodeCrypto.randomBytes(6).toString("hex"),
        target,
        round,
      });
      if (repeat) return { status: 200, body: { submission, repeat: true } };
      pushHistory(artifact, { at, by: login, change: "submitted" });
      // Marks for a round the lead already moved past wake nobody.
      dropActedOn(artifact);
      if (submission.delivery?.status === "queued") queuedPages.add(artifact.id);
      else
        log("page send not delivered", {
          id: artifact.id,
          reason: submission.delivery?.reason ?? target.reason,
        });
      artifact.stateUpdatedAt = at;
      await writeArtifact(artifact);
      return { status: 200, body: { submission, repeat: false } };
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
  // marks sent on a page close the review cards that link to it.
  if (action === "submit" && outcome.status === 200 && !outcome.body?.repeat)
    await notes.change((doc, at) => {
      const closed = closeReviewsForPage(doc.workItems, id, at, login);
      if (closed > 0) log("review cards closed by marks", { id, closed });
    }, login);
  reply(outcome.status, outcome.body);
  return true;
}

async function publishArtifact(id, create, req, reply, login) {
  const body = await readJsonBody(req);
  const kind = body?.kind;
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
  if (kind === "sheet") {
    reply(410, {
      error:
        'Test sheets are retired: post each check as a test card on the Work Item (dev-desk: items test <#n> "<what to do>" --build <sha> --preview <url> --pass "<what passing looks like>").',
    });
    return true;
  }
  if (kind === "doc") return publishDoc(id, create, body, title, reply, login);
  if (kind !== "html" || !title) {
    reply(400, { error: "expected { kind: 'html', title, html }" });
    return true;
  }
  if (typeof body.html !== "string" || body.html.trim() === "") {
    reply(400, { error: "an html artifact needs html" });
    return true;
  }
  if (pageScreens(body.html) > MAX_SKETCH_SCREENS) {
    reply(400, {
      error: `A sketch round shows at most ${MAX_SKETCH_SCREENS} screens (this page has ${pageScreens(body.html)}). Show the ${MAX_SKETCH_SCREENS} that need Rigo's eye now; the rest go in the next round.`,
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
    const at = new Date().toISOString();
    const artifact = {
      id,
      kind,
      title,
      thread: thread ?? existing?.thread ?? null,
      html: body.html,
      ...(cleanApp(body.app) ? { app: cleanApp(body.app) } : {}),
      ...(cleanWhere(body.where) ? { where: cleanWhere(body.where) } : {}),
      ...(typeof body.intro === "string" && body.intro.trim()
        ? { intro: body.intro.trim().slice(0, 2000) }
        : {}),
      state: existing?.state ?? null,
      submissions: existing?.submissions ?? [],
      history: existing?.history ?? [],
      version: (existing?.version ?? 0) + 1,
      ...(pageRound(body.html) !== null ? { round: pageRound(body.html) } : {}),
      ...(existing?.leadReadAt ? { leadReadAt: existing.leadReadAt } : {}),
      createdAt: existing?.createdAt ?? at,
      createdBy: existing?.createdBy ?? login,
      updatedAt: at,
    };
    pushHistory(artifact, { at, by: login, change: create ? "published" : "updated" });
    // A new round: marks still queued for an earlier one wake nobody.
    dropActedOn(artifact);
    await writeArtifact(artifact);
    return {
      status: create ? 201 : 200,
      body: { id, version: artifact.version },
    };
  });
  reply(outcome.status, outcome.body);
  return true;
}

/** A living doc published whole (new, or every tab replaced): one new version. */
async function publishDoc(id, create, body, title, reply, login) {
  if (!title) return (reply(400, { error: "expected { kind: 'doc', title, tabs }" }), true);
  const thread =
    typeof body.thread?.environmentId === "string" && typeof body.thread?.threadId === "string"
      ? {
          environmentId: body.thread.environmentId,
          threadId: body.thread.threadId,
        }
      : null;
  const outcome = await serialized(async () => {
    const existing = create ? null : await readArtifact(id);
    if (!create && !existing) return { status: 404, body: { error: "not-found" } };
    if (existing && existing.kind !== "doc")
      return {
        status: 400,
        body: { error: `this artifact is a ${existing.kind}` },
      };
    const version = (existing?.version ?? 0) + 1;
    const cleaned = cleanTabs(body.tabs, version);
    if (cleaned.error) return { status: 400, body: { error: cleaned.error } };
    const at = new Date().toISOString();
    const doc = {
      id,
      kind: "doc",
      title,
      thread: thread ?? existing?.thread ?? null,
      tabs: existing ? restoredTabs(existing, { tabs: cleaned.tabs }, version) : cleaned.tabs,
      versions: existing?.versions ?? [],
      state: existing?.state ?? null,
      submissions: existing?.submissions ?? [],
      history: existing?.history ?? [],
      version,
      createdAt: existing?.createdAt ?? at,
      createdBy: existing?.createdBy ?? login,
      updatedAt: at,
    };
    const suggested = [];
    if (existing && docs?.has(id)) {
      const kept = keepWrittenTabs(existing, doc.tabs);
      doc.tabs = kept.tabs;
      const author = cleanAuthor(body.author);
      for (const { tab, html } of kept.over)
        suggested.push(
          (await addTabSuggestion(existing, tab, html, { by: login, author, at })).suggestion_id,
        );
      const same =
        title === existing.title &&
        JSON.stringify(doc.tabs.map(({ key, title: t, html }) => [key, t, html])) ===
          JSON.stringify(existing.tabs.map(({ key, title: t, html }) => [key, t, html]));
      if (same)
        return {
          status: 200,
          body: { id, version: existing.version, unchanged: true, suggested },
        };
      doc.tabs = doc.tabs.map((tab) => {
        const was = existing.tabs.find((entry) => entry.key === tab.key);
        return was && was.html === tab.html && was.title === tab.title
          ? { ...tab, version: was.version }
          : { ...tab, version };
      });
    }
    await writeDocVersion(doc, {
      change: create ? "published" : "updated",
      by: login,
      author: cleanAuthor(body.author),
      at,
    });
    return {
      status: create ? 201 : 200,
      body: { id, version, ...(suggested.length ? { suggested } : {}) },
    };
  });
  reply(outcome.status, outcome.body);
  return true;
}

/** A living doc's own routes: its event stream, versions, one-tab edits and restore. */
async function handleDocRoutes(pathname, req, res, reply, login, owner) {
  const route = pathname.match(
    /^\/fleet\/artifacts\/([a-z0-9]{12})\/(events|versions|restore|tabs|comments|suggestions)(?:\/([a-z0-9-]{1,32}))?$/,
  );
  if (!route) return false;
  const [, id, action, sub] = route;
  if (action === "comments" || action === "suggestions")
    return handleDocNotes(id, action, sub, req, reply, login, owner);
  if (action === "events" && req.method === "GET" && !sub) {
    const doc = await readArtifact(id);
    if (doc?.kind !== "doc") return (reply(404, { error: "not-found" }), true);
    handleDocEvents(id, req, res);
    return true;
  }
  if (action === "versions" && req.method === "GET") {
    const doc = await readArtifact(id);
    if (doc?.kind !== "doc") return (reply(404, { error: "not-found" }), true);
    if (!sub) return (reply(200, { versions: doc.versions ?? [] }), true);
    if (!/^\d+$/.test(sub)) return (reply(404, { error: "not-found" }), true);
    const record = await readDocVersion(id, Number(sub));
    return (reply(record ? 200 : 404, record ?? { error: "not-found" }), true);
  }
  if (req.method !== "POST" || (action !== "tabs" && action !== "restore")) {
    reply(405, { error: "method-not-allowed" });
    return true;
  }
  if (!owner) return (reply(403, { error: "Only the hub's owners can change this doc." }), true);
  if (action === "tabs" && !sub) return (reply(404, { error: "not-found" }), true);
  const body = await readJsonBody(req);
  const outcome = await serialized(async () => {
    const doc = await readArtifact(id);
    if (doc?.kind !== "doc") return { status: 404, body: { error: "not-found" } };
    const version = doc.version + 1;
    const at = new Date().toISOString();
    const author = cleanAuthor(body?.author);
    if (action === "tabs") {
      const edited = editTab(
        doc,
        {
          key: sub,
          html: body?.html,
          title: body?.title,
          baseVersion: body?.baseVersion,
        },
        version,
      );
      if (edited.error)
        return {
          status: edited.status,
          body: { error: edited.error, version: doc.version },
        };
      const current = doc.tabs.find((tab) => tab.key === sub);
      if (current && current.html === body.html && (!body.title || body.title === current.title))
        return {
          status: 200,
          body: { id, version: doc.version, unchanged: true },
        };
      const person = body?.editor === "page";
      const editing = docs?.has(id) === true;
      if (editing && !person && current && writtenOver(current, body.html)) {
        const suggestion = await addTabSuggestion(doc, current, body.html, {
          by: login,
          author,
          at,
        });
        return {
          status: 200,
          body: { id, version: doc.version, suggested: suggestion.suggestion_id },
        };
      }
      Object.assign(doc, { tabs: edited.tabs, version, updatedAt: at });
      await writeDocVersion(doc, {
        change: "tab",
        tab: sub,
        by: login,
        author: person ? null : author,
        at,
      });
      if (editing && person) noteEditSession(doc, sub, current?.html ?? "", login);
      return { status: 200, body: { id, version } };
    }
    const from = Number(body?.version);
    if (!Number.isInteger(from) || from < 1 || from >= doc.version)
      return {
        status: 400,
        body: { error: "expected { version } of an earlier version" },
      };
    const snapshot = await readDocVersion(id, from);
    if (!snapshot) return { status: 404, body: { error: `version ${from} isn't kept` } };
    Object.assign(doc, {
      tabs: restoredTabs(doc, snapshot, version),
      version,
      updatedAt: at,
    });
    await writeDocVersion(doc, {
      change: "restored",
      restoredFrom: from,
      by: login,
      author,
      at,
    });
    return { status: 200, body: { id, version, restoredFrom: from } };
  });
  reply(outcome.status, outcome.body);
  return true;
}

// Comments on a doc's words and edits agents suggest. An agent never writes over text that
// is there: its tab write becomes a suggestion Rigo accepts or turns down. The agents' own working
// doc tab ("work") is theirs to write.
const AGENT_TAB = "work";
const newNoteId = () => NodeCrypto.randomBytes(6).toString("hex");
/** Whether writing `html` over `tab` would replace words someone wrote. */
const writtenOver = (tab, html) =>
  tab.key !== AGENT_TAB &&
  typeof html === "string" &&
  tab.html !== html &&
  htmlText(tab.html).trim() !== "";
/** A whole publish's tabs with every written tab it would replace kept as it is (`over` lists them). */
function keepWrittenTabs(existing, tabs) {
  const over = [];
  const kept = tabs.map((tab) => {
    const was = existing.tabs.find((entry) => entry.key === tab.key);
    if (!was || !writtenOver(was, tab.html)) return tab;
    over.push({ tab: was, html: tab.html });
    return { ...tab, html: was.html };
  });
  for (const was of existing.tabs)
    if (!kept.some((tab) => tab.key === was.key) && htmlText(was.html).trim())
      kept.push({ ...was });
  return { tabs: kept, over };
}
async function addTabSuggestion(doc, tab, html, { by, author, at }) {
  const quote = htmlText(tab.html);
  const suggestion = {
    suggestion_id: newNoteId(),
    doc_id: doc.id,
    tab: tab.key,
    version: doc.version,
    anchor_start: 0,
    anchor_end: quote.length,
    quote,
    replacement: html,
    note: null,
    by,
    author,
    channel: "tab",
    at,
  };
  await docs.addSuggestion(suggestion);
  docNotesChanged(doc.id);
  return suggestion;
}
const tabTitleOf = (doc, key) => doc.tabs.find((tab) => tab.key === key)?.title ?? key;

/** A message for the chat the doc belongs to, sent like a page's Send (queued until collected). */
async function tellDocChat(doc, message, by, at) {
  if (!doc.thread?.threadId) return;
  const target = deliveryTarget(doc, pageChats());
  const { submission } = recordSubmission(doc, {
    at,
    by,
    text: message,
    id: newNoteId(),
    target,
    notice: true,
  });
  if (submission.delivery?.status === "queued") queuedPages.add(doc.id);
  else log("doc notice not delivered", { id: doc.id, reason: target.reason });
  await writeArtifact(doc);
}

// One message per editing session, not per save: sent once Rigo stops editing the doc a while.
const EDIT_SESSION_MS = Number(process.env.HUB_DOC_EDIT_SESSION_MS) || 90_000;
const editSessions = new Map();
function noteEditSession(doc, key, before, by) {
  let session = editSessions.get(doc.id);
  if (!session) {
    session = { by, from: doc.version - 1, tabs: new Map(), timer: null };
    editSessions.set(doc.id, session);
  }
  if (!session.tabs.has(key)) session.tabs.set(key, before);
  clearTimeout(session.timer);
  session.timer = setTimeout(() => void endEditSession(doc.id), EDIT_SESSION_MS);
  session.timer.unref?.();
}
async function endEditSession(id) {
  const session = editSessions.get(id);
  editSessions.delete(id);
  if (!session) return;
  await serialized(async () => {
    const doc = await readArtifact(id);
    if (doc?.kind !== "doc") return;
    const tabs = [...session.tabs]
      .map(([key, before]) => {
        const tab = doc.tabs.find((entry) => entry.key === key);
        return tab && tab.html !== before ? { title: tab.title, before, after: tab.html } : null;
      })
      .filter(Boolean);
    if (tabs.length === 0) return;
    const message = editNotice(
      doc,
      { by: session.by, from: session.from, to: doc.version, tabs },
      wordDiff,
    );
    await tellDocChat(doc, message, session.by, new Date().toISOString());
  }).catch((error) => log("doc edit notice failed", { id, error: String(error) }));
}

/** A doc's comments and suggestions: read them, comment, reply, resolve, suggest, decide. */
async function handleDocNotes(id, action, sub, req, reply, login, owner) {
  if (!docs?.has(id)) {
    const doc = await readArtifact(id);
    if (doc?.kind !== "doc") return (reply(404, { error: "not-found" }), true);
    return (
      reply(503, {
        error:
          "Comments and suggestions need the doc in the hub's database; this doc is still a file.",
      }),
      true
    );
  }
  if (req.method === "GET" && !sub) return (reply(200, await docs.notes(id)), true);
  if (req.method !== "POST") return (reply(405, { error: "method-not-allowed" }), true);
  if (!owner) return (reply(403, { error: "Only the hub's owners can change this doc." }), true);
  const body = (await readJsonBody(req)) ?? {};
  const person = body.editor === "page";
  const outcome = await serialized(async () => {
    const doc = await readArtifact(id);
    if (doc?.kind !== "doc") return { status: 404, body: { error: "not-found" } };
    const at = new Date().toISOString();
    if (action === "comments" && !sub) {
      const clean = cleanComment(body);
      if (clean.error) return { status: 400, body: { error: clean.error } };
      let thread = null;
      let tab;
      let anchor = { start: null, end: null, quote: null };
      if (clean.parent) {
        thread = await docs.comment(clean.parent);
        if (!thread || thread.doc_id !== id || thread.parent_id)
          return { status: 404, body: { error: `no thread ${clean.parent} on this doc` } };
        tab = thread.tab;
      } else {
        const on = doc.tabs.find((entry) => entry.key === body.tab);
        if (!on) return { status: 400, body: { error: `no tab "${body.tab}" on this doc` } };
        const found = anchorOn(htmlText(on.html), body);
        if (found.error) return { status: 400, body: { error: found.error } };
        anchor = found;
        tab = on.key;
      }
      const comment = {
        comment_id: newNoteId(),
        doc_id: id,
        parent_id: clean.parent,
        tab,
        version: doc.version,
        anchor_start: anchor.start,
        anchor_end: anchor.end,
        quote: anchor.quote,
        body: clean.body,
        by: login,
        author: person ? null : clean.author,
        channel: person ? "hub" : "agent",
        at,
      };
      await docs.addComment(comment);
      if (thread?.resolved_at) await docs.resolveComment(thread.comment_id, null, null);
      if (person)
        await tellDocChat(
          doc,
          commentNotice(doc, tabTitleOf(doc, tab), comment, thread, {
            diagram:
              HUB_FLAGS.diagrams &&
              diagramTools().source(doc.tabs.find((entry) => entry.key === tab)?.html ?? "") !==
                null,
          }),
          login,
          at,
        );
      return { status: 201, body: { comment: { ...comment, resolved_at: null } } };
    }
    if (action === "comments") {
      const thread = await docs.comment(sub);
      if (!thread || thread.doc_id !== id || thread.parent_id)
        return { status: 404, body: { error: `no thread ${sub} on this doc` } };
      if (body.action !== "resolve" && body.action !== "reopen")
        return { status: 400, body: { error: "expected { action: 'resolve' | 'reopen' }" } };
      await docs.resolveComment(sub, body.action === "resolve" ? at : null, login);
      return { status: 200, body: { id: sub, resolved: body.action === "resolve" } };
    }
    if (!sub) {
      const on = doc.tabs.find((entry) => entry.key === body.tab);
      if (!on) return { status: 400, body: { error: `no tab "${body.tab}" on this doc` } };
      if (typeof body.replace !== "string" || body.replace.length > MAX_COMMENT)
        return {
          status: 400,
          body: {
            error: "expected { find, replace } (replace: the new words, '' to take them out)",
          },
        };
      const found = anchorOn(htmlText(on.html), { quote: body.find, start: body.start });
      if (found.error) return { status: 400, body: { error: found.error } };
      if (found.quote === body.replace)
        return { status: 400, body: { error: "that suggestion changes nothing" } };
      const meta = suggestionMeta(body);
      const suggestion = {
        suggestion_id: newNoteId(),
        doc_id: id,
        tab: on.key,
        version: doc.version,
        anchor_start: found.start,
        anchor_end: found.end,
        quote: found.quote,
        replacement: body.replace,
        note: meta.note,
        by: login,
        author: person ? null : meta.author,
        channel: person ? "hub" : "agent",
        at,
      };
      await docs.addSuggestion(suggestion);
      return { status: 201, body: { suggestion: { ...suggestion, status: "open" } } };
    }
    const suggestion = await docs.suggestion(sub);
    if (!suggestion || suggestion.doc_id !== id)
      return { status: 404, body: { error: `no suggestion ${sub} on this doc` } };
    if (suggestion.status !== "open")
      return {
        status: 409,
        body: {
          error: `It was already ${suggestion.status === "accepted" ? "accepted" : "turned down"}.`,
        },
      };
    if (body.action !== "accept" && body.action !== "decline")
      return { status: 400, body: { error: "expected { action: 'accept' | 'decline' }" } };
    const who = displayName(null, login);
    const where = `"${doc.title}" › ${tabTitleOf(doc, suggestion.tab)}`;
    if (body.action === "decline") {
      await docs.decideSuggestion(sub, { status: "declined", at, by: login });
      if (suggestion.channel !== "hub")
        await tellDocChat(
          doc,
          `[Hub] ${who} turned down your suggested edit on ${where}${suggestion.channel === "tab" ? " (your whole-tab write)" : `: "${suggestion.quote.slice(0, 120)}" → "${suggestion.replacement.slice(0, 120)}"`}. His text stays as it is.`,
          login,
          at,
        );
      return { status: 200, body: { id: sub, status: "declined" } };
    }
    const tab = doc.tabs.find((entry) => entry.key === suggestion.tab);
    if (!tab) return { status: 409, body: { error: "That tab isn't on the doc any more." } };
    const made = acceptedHtml(tab.html, suggestion);
    if (made.error) return { status: 409, body: { error: made.error } };
    const version = doc.version + 1;
    const edited = editTab(doc, { key: tab.key, html: made.html }, version);
    if (edited.error) return { status: edited.status, body: { error: edited.error } };
    Object.assign(doc, { tabs: edited.tabs, version, updatedAt: at });
    await writeDocVersion(doc, { change: "tab", tab: tab.key, by: login, author: null, at });
    await docs.decideSuggestion(sub, {
      status: "accepted",
      at,
      by: login,
      appliedVersion: version,
    });
    if (suggestion.channel !== "hub")
      await tellDocChat(
        doc,
        `[Hub] ${who} accepted your suggested edit on ${where} (now v${version}).`,
        login,
        at,
      );
    return { status: 200, body: { id: sub, status: "accepted", version } };
  });
  if (outcome.status < 300) docNotesChanged(id);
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
  // #92: the preview reads GitHub but never writes to it.
  readOnly: HUB_ENVIRONMENT === "preview",
  log,
  onSynced: () => {
    broadcast("desk");
    statusChanged();
    void tidyDesk();
  },
});

// Production health pages by repo (liveCheck.mjs), plus any in data/live-apps.json.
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

// #82: test cards may not point at production. The apps' live hosts (from their health pages) and
// any extra in HUB_PRODUCTION_HOSTS; the live hub itself is built in (workItems.mjs).
const productionHosts = () => {
  const hosts = (process.env.HUB_PRODUCTION_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);
  for (const health of Object.values(liveApps())) {
    try {
      hosts.push(new URL(health).hostname);
    } catch {
      // not a link; skip
    }
  }
  return hosts;
};

// The repos' public test sites (liveCheck.mjs, plus data/test-sites.json), which test cards
// may point at like a preview.
const testHosts = () => {
  let sites = DEFAULT_TEST_SITES;
  try {
    sites = {
      ...DEFAULT_TEST_SITES,
      ...JSON.parse(NodeFS.readFileSync(NodePath.join(DATA_ROOT, "test-sites.json"), "utf8")),
    };
  } catch {
    // no extra sites
  }
  return Object.values(sites)
    .flat()
    .map((site) => String(site).trim())
    .filter(Boolean);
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
    if (changes.length > 0) log("desk tidied", { changed: done.length, failed: errors.length });
  } finally {
    tidying = false;
  }
}

// Each machine's chats, as its T3 last reported them (background/FleetHubReporter.ts), summed up
// for phones and agents. Kept a minute; any change to its inputs clears it.
let statusCache = null;
const chatReports = new Map();
// #88: each machine's hub key and which machine each chat belongs to (data/machine-keys.json, 0600).
// A file that can't be read fails closed: it is never overwritten or treated as empty; no key is
// enrolled, allowed or declined, and (flag on) no chat token passes, until it reads again.
let keysUnreadable = null;
let machineKeys = emptyKeys();
function readKeys() {
  try {
    machineKeys = loadKeys(DATA_ROOT);
    if (keysUnreadable) log("machine keys readable again", {});
    keysUnreadable = null;
  } catch (error) {
    if (!keysUnreadable)
      log(
        "ERROR: machine-keys.json is unreadable; left untouched, no new enrolments until it is fixed",
        { error: String(error.message ?? error) },
      );
    keysUnreadable = String(error.message ?? error);
  }
  return !keysUnreadable;
}
readKeys();
/**
 * Saves `next` and only then makes it the hub's keys: a failed write leaves memory as it was, so
 * nothing is trusted, pinned, allowed or declined that wouldn't survive a restart. True if saved.
 */
function keepKeys(next) {
  if (keysUnreadable) return false;
  try {
    saveKeys(DATA_ROOT, next);
  } catch (error) {
    log("ERROR: machine keys not saved; nothing changed", { error: String(error) });
    return false;
  }
  machineKeys = next;
  return true;
}
/**
 * #88: a chat report's machine key, checked and enrolled; its chats pinned to it once trusted.
 * `ok` when the report may be taken (always while the flag is off); `unsaved` when the key store
 * couldn't be written (flag on: the report is answered 503 and nothing is kept).
 */
function trustReport(req, environmentId, machine, threads) {
  if (keysUnreadable && !readKeys()) {
    log(CHAT_TOKENS_ON ? "refused chats report" : "would refuse chats report", {
      machine,
      environmentId,
      key: "keys file unreadable",
    });
    return { ok: !CHAT_TOKENS_ON };
  }
  const at = new Date().toISOString();
  const enrolled = enrollMachine(machineKeys, {
    environmentId,
    key: machineKeyOf(req.headers),
    machine,
    at,
    policy: KEY_POLICY,
    knownMachine: machineKnown(environmentId),
  });
  const trusted = enrolled.status === "known" || enrolled.status === "enrolled";
  let next = enrolled.store;
  if (trusted) {
    const pinned = pinChats(
      next,
      environmentId,
      threads.map((thread) => thread?.id),
    );
    next = pinned.store;
    if (pinned.conflicts.length)
      log("chats reported by a second machine", { machine, chats: pinned.conflicts.length });
  }
  if (JSON.stringify(next) !== JSON.stringify(machineKeys) && !keepKeys(next)) {
    log(CHAT_TOKENS_ON ? "refused chats report: keys not saved" : "keys not saved", {
      machine,
      environmentId,
    });
    return { ok: !CHAT_TOKENS_ON, unsaved: CHAT_TOKENS_ON };
  }
  if (enrolled.status === "enrolled") log("machine key enrolled", { machine, environmentId });
  if (enrolled.dropped)
    log("dropped a second new key while one waits for Rigo", { machine, environmentId });
  if (enrolled.status === "missing")
    log(
      CHAT_TOKENS_ON
        ? "machine has no hub key; its chats are cut off until T3 there is updated"
        : "machine has no hub key yet; update T3 there before the flag is turned on",
      { machine, environmentId },
    );
  if (enrolled.status === "unknown")
    log("key from a machine the hub doesn't know; not enrolled", { machine, environmentId });
  if (!trusted)
    log(CHAT_TOKENS_ON ? "refused chats report" : "would refuse chats report", {
      machine,
      environmentId,
      key: enrolled.status,
    });
  return { ok: trusted || !CHAT_TOKENS_ON };
}
/** #88: machines the hub knows from the saved catalog or an earlier chat report. */
function catalogMachines() {
  try {
    const targets = JSON.parse(catalogText ?? "null")?.targets;
    return new Set(
      (Array.isArray(targets) ? targets : [])
        .map((target) => target?.environmentId)
        .filter((id) => typeof id === "string" && id !== ""),
    );
  } catch {
    return new Set();
  }
}
/** The machines' reports; a moved chat's helpers count as the new chat's, with the flag on. */
function reportsNow() {
  return HUB_FLAGS.itemsMove
    ? withMovedParents(chatReports.values(), notesDocument())
    : [...chatReports.values()];
}
function machineKnown(environmentId) {
  return chatReports.has(environmentId) || catalogMachines().has(environmentId);
}
/** #88: machines the hub knows that have no hub key yet (environment id and name). */
function machinesMissingKeys() {
  const names = new Map();
  for (const environmentId of catalogMachines()) names.set(environmentId, environmentId);
  for (const report of chatReports.values())
    names.set(report.environmentId, report.machine ?? report.environmentId);
  return [...names]
    .filter(([environmentId]) => !machineKeys.machines[environmentId])
    .map(([environmentId, machine]) => ({ environmentId, machine }));
}
/** Every machine the hub knows by its key or its chat reports (environment id and name). */
function knownMachines() {
  const names = new Map(
    Object.entries(machineKeys.machines).map(([id, entry]) => [id, entry.machine ?? id]),
  );
  for (const report of chatReports.values())
    if (report.machine) names.set(report.environmentId, report.machine);
  return [...names].map(([environmentId, machine]) => ({ environmentId, machine }));
}
/** `data.cause` "save" marks a notes save's own status event (its rows already say what). */
function statusChanged(data = {}) {
  statusCache = null;
  broadcast("status", data);
}
function workStatus() {
  if (statusCache && Date.now() - statusCache.at < 60_000) return statusCache.value;
  const summary = chatSummary({
    reports: [...chatReports.values()],
    items: desk.view().items,
    pages: repoPages(notesDocument()),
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
  statusCache = { at: Date.now(), value, apps: summary.apps };
  return value;
}

/** Repo name → repo page app, as the chat list resolves it (kept with the status summary). */
function projectAppsNow() {
  workStatus();
  return statusCache.apps;
}

// A test hub (fleet/dev-review.sh) has no machines reporting to it: with HUB_MIRROR_CHATS_FROM
// it copies the real hub's chat reports every 30 s, so its pages show live chats.
const MIRROR_CHATS_FROM = process.env.HUB_MIRROR_CHATS_FROM?.replace(/\/+$/, "") ?? null;
if (MIRROR_CHATS_FROM) {
  const pull = async () => {
    try {
      const answer = await fetch(`${MIRROR_CHATS_FROM}/fleet/chats`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (!answer.ok) throw new Error(`answered ${answer.status}`);
      const { reports } = await answer.json();
      const fresh = (Array.isArray(reports) ? reports : []).filter(
        (report) => typeof report?.environmentId === "string" && Array.isArray(report.threads),
      );
      let changed = false;
      // A machine gone from the real hub goes here too.
      const keep = new Set(fresh.map((report) => report.environmentId));
      for (const environmentId of chatReports.keys())
        if (!keep.has(environmentId)) changed = chatReports.delete(environmentId) || changed;
      for (const report of fresh) {
        if (chatReports.get(report.environmentId)?.signature === report.signature) continue;
        chatReports.set(report.environmentId, report);
        changed = true;
      }
      if (changed) statusChanged();
    } catch (error) {
      log("chat mirror failed", { from: MIRROR_CHATS_FROM, error: String(error) });
    }
  };
  setTimeout(pull, 1_000).unref();
  setInterval(pull, 30_000).unref();
  // Also follow the real hub's events and copy as soon as a chat changes state, so the
  // preview shows it in seconds like the live hub will. Test hubs only; the 30 s copy stays.
  let soon = null;
  const follow = async () => {
    try {
      const answer = await fetch(`${MIRROR_CHATS_FROM}/fleet/events`);
      if (!answer.ok || !answer.body) throw new Error(`answered ${answer.status}`);
      const decoder = new TextDecoder();
      let partial = "";
      for await (const chunk of answer.body) {
        const lines = (partial + decoder.decode(chunk, { stream: true })).split("\n");
        partial = lines.pop() ?? "";
        if (soon === null && lines.some((line) => line.trim() === "event: status"))
          soon = setTimeout(() => ((soon = null), pull()), 300);
      }
    } catch (error) {
      log("chat mirror events dropped", { from: MIRROR_CHATS_FROM, error: String(error) });
    }
    setTimeout(follow, 10_000).unref();
  };
  follow();
}

// Hub wakes (#23): each machine's T3 (background/FleetHubWake.ts) collects its chats' pending
// wakes; the hub only plans wakes for chats whose machine collects, so older machines keep the
// browser's way of telling the agent.
const wakeCollectors = new Map();
const WAKE_COLLECTOR_MS = 60_000;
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
// Pages with a Send still waiting for its chat's machine; filled from disk at boot.
const queuedPages = new Set();
void artifactSummaries()
  .then(async (list) => {
    for (const { id } of list) if (hasQueued(await readArtifact(id))) queuedPages.add(id);
  })
  .catch((error) => log("page deliveries not loaded", { error: String(error) }));
/** The chats a page's Send can reach, as the machines last reported them. */
function pageChats() {
  const presence = chatPresence(chatReports.values());
  return { thread: (id) => presence.get(id) ?? null, collects: hubWakes };
}
async function pageWakeJobs(hasThread) {
  const jobs = [];
  for (const id of queuedPages) {
    const artifact = await readArtifact(id);
    if (!hasQueued(artifact)) {
      queuedPages.delete(id);
      continue;
    }
    // A page sent from a chat whose items moved delivers to the new chat.
    const doc = notesDocument();
    const now = (threadId) =>
      HUB_FLAGS.itemsMove ? (movedAway(doc, threadId)?.to ?? threadId) : threadId;
    jobs.push(
      ...deliveryJobs(artifact, (threadId) => hasThread(now(threadId)), Date.now(), null).map(
        ({ at: _at, ...job }) => ({ ...job, threadId: now(job.threadId) }),
      ),
    );
  }
  return jobs;
}
async function pagesDelivered(ids) {
  if (![...ids].some((id) => id.startsWith("fleet-wake:page-"))) return;
  await serialized(async () => {
    for (const id of queuedPages) {
      const artifact = await readArtifact(id);
      if (artifact && markDelivered(artifact, ids, new Date().toISOString()))
        await writeArtifact(artifact);
      if (!hasQueued(artifact)) queuedPages.delete(id);
    }
  });
}
/** How long after a start a chat no machine reports counts as gone, not just unheard from. */
const CHATS_KNOWN_MS = Number(process.env.HUB_CHATS_KNOWN_MS) || 10 * 60_000;
const startedAt = Date.now();
/** Where the chats are, for sending each auditor finding to its agent (findingRoutes.mjs). */
function findingPlaces(nowMs) {
  const doc = notesDocument();
  const index = threadIndex(reportsNow(), nowMs);
  return {
    presence: chatPresence(chatReports.values()),
    settled: nowMs - startedAt >= CHATS_KNOWN_MS,
    nowMs,
    apps: projectAppsNow(),
    appOf: (threadId) => chatAppFor(doc, threadId),
    developerOf: (current, app) => liveChatNow()(current, app, "developer"),
    parentOf: (threadId) =>
      parentChat(threadId, { workItems: doc.workItems, threads: index, work: doc.work }),
    canWake: hubWakes,
  };
}
/** When each chat's machine last took a hub message, so the next one waits for the turn it starts. */
const wakeTakenAt = new Map();
/** Findings to send, and dev threads idle on New items: worked out after the other wakes. */
async function planAgentNudges() {
  const nowMs = Date.now();
  const places = findingPlaces(nowMs);
  const due = findingsDue(notesDocument(), places);
  const threads = threadIndex(reportsNow(), nowMs);
  const options = {
    nowMs,
    canWake: hubWakes,
    collectedMs: (threadId) => wakeTakenAt.get(threadId) ?? 0,
  };
  const idleChats = idleItemsChats(notesDocument(), threads, options);
  // At 9:00, 12:30 and 4:00 (or its next milestone's own times) each open charter's chat carries on.
  const checkins = checkinChats(notesDocument(), options);
  if (due.routes.length + due.wakes.length + idleChats.length + checkins.length === 0) return;
  await notes.change((doc, at) => {
    const sent = planFindings(doc, places, at);
    if (sent.routes.length + sent.wakes.length > 0) log("auditor findings sent", sent);
    const told = idleChats.filter((chat) => planIdleItems(doc, chat, threads, options, at));
    if (told.length > 0) log("idle dev threads told of their New items", { chats: told });
    const woken = checkins.filter((chat) => planCheckin(doc, chat, options, at));
    if (woken.length > 0) log("charter check-ins sent", { chats: woken });
  }, "hub");
}
async function planWakes() {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const threads = reportedThreads();
  const due = Object.entries(notesDocument().workItems ?? {}).filter(
    ([threadId, state]) =>
      hubWakes(threadId) &&
      (wakeDue(state, now) !== null ||
        // #68: a helper gone quiet wakes its dev thread before Rigo hears of it.
        stallWakeDue(state, now) ||
        // #6: an ask whose chat moved on since; its agent is asked once to confirm or clear it.
        planSettleWake(
          state,
          threadId,
          threads.get(threadId),
          nowIso,
          notesDocument().asksReminded?.[threadId],
        ) !== null),
  );
  // #15: a backlog item queued on an agent chat is handed over once that chat goes idle.
  const handovers = handoversDue(notesDocument(), threads, now, hubWakes).length > 0;
  if (due.length === 0 && !handovers) return;
  await notes.change((doc, at) => {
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
      // Its items moved to another chat since this was worked out.
      if (!doc.workItems?.[threadId]) continue;
      const next = planWake(doc.workItems?.[threadId], threadId, at, doc.work?.[threadId]?.role);
      if (next) doc.workItems[threadId] = next;
      const settle = planSettleWake(
        doc.workItems?.[threadId],
        threadId,
        threads.get(threadId),
        at,
        doc.asksReminded?.[threadId],
      );
      if (settle) {
        doc.workItems[threadId] = settle;
        // #76: the settle wake counts as this ask's reminder for the end-of-turn check too.
        const told = Object.keys(settle.settleWoken ?? {}).filter(
          (key) => settle.settleWoken[key] === at,
        );
        doc.asksReminded ??= {};
        doc.asksReminded[threadId] = stampReminded(
          doc.asksReminded[threadId],
          told,
          chatAsks(doc, ticketList(doc), threadId).map((ask) => ask.key),
          at,
        );
      }
      const stall = planStallWake(doc.workItems?.[threadId], threadId, at);
      if (stall) doc.workItems[threadId] = stall;
    }
  }, "hub");
}
let planning = false;
setInterval(() => {
  if (planning) return;
  planning = true;
  planWakes()
    .then(planAgentNudges)
    .catch((error) => log("wake planning failed", { error: String(error) }))
    .finally(() => (planning = false));
}, 5000);

// Phone alerts (#55): a new entry on the Needs you list pushes to the phones that turned them on.
let pushVapid = null;
let alertState = null;
let alerting = false;
// the last check-in alerted survives a restart, so a check-in alerts once.
const CHECKIN_SENT_FILE = NodePath.join(DATA_ROOT, "push-checkin.json");
const readCheckInSent = () => {
  try {
    return JSON.parse(NodeFS.readFileSync(CHECKIN_SENT_FILE, "utf8"));
  } catch {
    return { slot: 0, alert: null, early: [] };
  }
};
// What the last alert was, so the phone shows a check-in or a Now alert (the push has no data).
let lastAlert = readCheckInSent().alert;

function pushNow(subscriptions) {
  pushVapid ??= loadVapid(DATA_ROOT);
  alerting = true;
  void sendAlerts({
    dataRoot: DATA_ROOT,
    vapid: pushVapid,
    subject: subscriptions.at(-1).subject ?? "https://localhost",
    log,
  }).finally(() => {
    alerting = false;
  });
}

/** Now asks alert at once; the rest wait for one alert at the next check-in. */
function checkInAlerts(subscriptions) {
  const nowMs = Date.now();
  const view = needsBody();
  const sent = readCheckInSent();
  const state = alertState ?? { now: null, checkinSlot: sent.slot, early: sent.early ?? [] };
  const plan = planCheckInAlerts(state, {
    nowIds: view.needs.filter((need) => need.when === "now").map((need) => need.id),
    checkinCount: view.checkIn.checkin,
    nowMs,
    planNow: planAlert,
    early: view.checkIn.early ?? [],
  });
  alertState = plan.state;
  const at = new Date(nowMs).toISOString();
  // an early finish rides on the alert; earlyOnly when nothing else is new.
  const early = plan.early.length > 0 ? { early: plan.early } : {};
  if (plan.checkin) lastAlert = { kind: "checkin", time: plan.checkin.time, at, ...early };
  else if (plan.now) lastAlert = { kind: "now", at, ...early };
  else if (plan.early.length > 0) lastAlert = { kind: "now", at, ...early, earlyOnly: true };
  const earlyChanged = (plan.state.early ?? []).join() !== (state.early ?? []).join();
  if (plan.state.checkinSlot !== state.checkinSlot || plan.checkin || plan.now || earlyChanged)
    NodeFS.writeFileSync(
      CHECKIN_SENT_FILE,
      JSON.stringify({ slot: plan.state.checkinSlot, alert: lastAlert, early: plan.state.early }),
      { mode: 0o600 },
    );
  if (plan.checkin || plan.now || plan.early.length > 0) pushNow(subscriptions);
}

setInterval(() => {
  // #92: the preview hub runs on a copy of live data; it never alerts Rigo's real phone.
  if (alerting || HUB_ENVIRONMENT === "preview") return;
  try {
    const subscriptions = readSubscriptions(DATA_ROOT);
    if (subscriptions.length === 0) return;
    checkInAlerts(subscriptions);
  } catch (error) {
    log("phone alert failed", { error: String(error) });
  }
}, 20_000).unref();

function handlePush(pathname, req, res) {
  if (pathname === "/fleet/push/key" && req.method === "GET") {
    pushVapid ??= loadVapid(DATA_ROOT);
    send(res, 200, { publicKey: pushVapid.publicKey });
    return true;
  }
  if (pathname === "/fleet/push/subscribe" && req.method === "POST") {
    return readJsonBody(req)
      .then((body) => {
        const subscription = cleanSubscription(body);
        if (!subscription) return send(res, 400, { error: "expected a push subscription" });
        const others = readSubscriptions(DATA_ROOT).filter(
          (entry) => entry.endpoint !== subscription.endpoint,
        );
        const host = String(req.headers.host ?? "").replace(/[^\w.:-]/g, "");
        writeSubscriptions(DATA_ROOT, [
          ...others,
          { ...subscription, subject: host ? `https://${host.replace(/:\d+$/, "")}` : null },
        ]);
        log("phone alerts on", { count: others.length + 1 });
        return send(res, 200, { on: true });
      })
      .then(() => true);
  }
  return false;
}

/**
 * Chats this machine says were deleted: their open asks leave Rigo's list. Only on that word, from
 * the machine the chat is pinned to; a chat merely missing from a report changes nothing.
 */
async function withdrawDeleted(req, environmentId, deleted) {
  const key = machineKeyOf(req.headers);
  const mine = deleted
    .filter((threadId) => typeof threadId === "string")
    .slice(0, 500)
    .filter(
      (threadId) =>
        chatDeleted(notesDocument().workItems?.[threadId], { at: "", id: "" }) &&
        !machineChatError(machineKeys, { environmentId, key, threadId }),
    );
  const id = NodeCrypto.randomBytes(6).toString("hex");
  if (mine.length === 0) return;
  try {
    await notes.change((doc, at) => {
      for (const threadId of mine) {
        const result = chatDeleted(doc.workItems?.[threadId], { at, id });
        if (result) doc.workItems[threadId] = result.state;
      }
    }, "hub");
    statusChanged();
  } catch (error) {
    // The machine keeps saying so; the next report tries again.
    log("deleted chats' asks not withdrawn", { error: String(error) });
  }
}

/**
 * POST /fleet/spoke: what Rigo did in a chat in his own T3 window (a pop-up he answered, a message
 * he typed), from the chat's machine under its own key. Only a plain "approved" or
 * "deploy" and a pop-up's questions are read; nothing else of a message is kept.
 */
async function takeSpoke(req, res) {
  const report = readSpoke(JSON.parse((await readBody(req, 256 * 1024)) || "{}"), Date.now());
  if (!report)
    return send(res, 400, {
      error: "expected { environmentId, threadId, id, kind, at, ageMs, … }",
    });
  const refused = machineChatError(machineKeys, { ...report, key: machineKeyOf(req.headers) });
  if (refused) {
    log("refused what a machine says Rigo did", { threadId: report.threadId, kind: report.kind });
    return send(res, 403, { error: refused });
  }
  const id = NodeCrypto.randomBytes(6).toString("hex");
  const by = "Rigo";
  const apply = (doc, at) => {
    const owner = currentChat(doc, report.threadId);
    const state = doc.workItems?.[owner];
    if (!state) return null;
    if (report.kind === "popup") {
      const result = popupAnswered(state, report, {
        at,
        by,
        id,
      });
      if (result) doc.workItems[owner] = result.state;
      return result && { closed: result.closed };
    }
    // Typed words are for that chat's own asks: in a chat whose items moved they press nothing.
    if (owner !== report.threadId) return null;
    const typed = typedPress(state, report, { threadId: owner, at });
    if (!typed) return null;
    doc.workItems[owner] = typed.state;
    const { press } = typed;
    let { why = null } = typed;
    if (press) {
      const pressed = applyItemsWrite(doc, at, {
        threadId: owner,
        home: homeOf(owner),
        body: press.body,
        by,
        id,
        role: RULES_ON ? "rigo" : null,
        stamp: writeStamp(press.body, {
          rigo: true,
          environment: HUB_ENVIRONMENT,
          build: HUB_BUILD,
        }),
      });
      if (!pressed.error) {
        typedRecorded(doc.workItems[owner], report, press, { at, by, id });
        return { pressed: press.what };
      }
      why = pressed.error;
    }
    if (press || typed.waits) typedRefused(doc.workItems[owner], report, why, { at, id });
    return { pressed: null, why };
  };
  if (!apply(notesCopy(), new Date().toISOString())) return send(res, 200, { ok: true });
  let outcome = null;
  await notes.change((doc, at) => {
    outcome = apply(doc, at);
  }, "hub");
  if (report.kind === "message" && outcome)
    log("typed in a chat", { threadId: report.threadId, message: report.id, ...outcome });
  statusChanged();
  return send(res, 200, { ok: true, ...outcome });
}

/**
 * POST /fleet/history: a machine's agent runs and when Rigo typed there, under its own key; never
 * what was said. GET: totals and a row per repo for from..to, whole New York days.
 */
/** The run history's report for `range` (historyRange), all repos or one. */
async function historyReport(range, repo = null) {
  const apps = projectAppsNow();
  const chats = notesDocument().workItems ?? {};
  return history.report({
    ...range,
    appOf: (name) => projectApp(apps, name),
    costOf: await prices.costOf(),
    machines: knownMachines(),
    itemOf: (threadId, id) => chats[threadId]?.items?.find((item) => item.id === id),
    repo,
  });
}

/** GET /fleet/summary?from=&to=: the Friday summary for those New York days. */
async function handleSummary(req, res) {
  const range = historyRange(new URL(req.url, "http://hub").searchParams);
  if (range.error) return send(res, 400, { error: range.error });
  const doc = notesDocument();
  const apps = projectAppsNow();
  const chats = reportedChats();
  const report = await historyReport(range);
  const workItems = namedWorkItems(doc);
  const appOf = (threadId, state) => chatAppFor(doc, threadId) ?? itemsApp(state, apps);
  const environmentOf = (threadId) => chats.get(threadId)?.environmentId ?? null;
  const nowMs = Date.now();
  const agentLogBody = agentLog({
    workItems,
    appOf,
    environmentOf,
    runs: await history.runsOn(agentLogThreads(workItems, nowMs), range.from, range.to),
    costOf: await prices.costOf(),
    range,
    nowMs,
  });
  return send(res, 200, {
    ...fridaySummary({
      workItems,
      pages: doc.projects ?? {},
      needs: needsBody().needs,
      appOf,
      environmentOf,
      totals: report.totals ?? null,
      pricesKnown: report.pricesKnown !== false,
      range,
      nowMs,
    }),
    agentLog: agentLogBody,
  });
}

async function handleHistory(req, res) {
  if (req.method === "GET") {
    const params = new URL(req.url, "http://hub").searchParams;
    const range = historyRange(params);
    if (range.error) return send(res, 400, { error: range.error });
    return send(res, 200, await historyReport(range, params.get("repo")));
  }
  const report = readHistoryReport(JSON.parse((await readBody(req)) || "{}"));
  if (!report)
    return send(res, 400, { error: "expected { environmentId, machine, runs, moments }" });
  const refused = machineKeyError(machineKeys, {
    environmentId: report.environmentId,
    key: machineKeyOf(req.headers),
  });
  if (refused) return send(res, 403, { error: refused });
  try {
    await history.saveRuns(report.runs);
    await history.saveEvents(report.moments);
  } catch (error) {
    // The machine keeps them and sends them again.
    log("history report not saved", { error: String(error) });
    return send(res, 503, { error: "The hub couldn't save its history; try again." });
  }
  return send(res, 200, { saved: report.runs.length + report.moments.length });
}

async function handleDesk(pathname, req, res) {
  if (pathname === "/fleet/wake" && req.method === "GET") {
    const environmentId = text(
      new URL(req.url, "http://hub").searchParams.get("environmentId"),
      120,
    );
    if (!environmentId) return (send(res, 400, { error: "environmentId" }), true);
    wakeCollectors.set(environmentId, Date.now());
    const reported = new Map(
      (chatReports.get(environmentId)?.threads ?? [])
        .filter((thread) => thread?.id)
        .map((thread) => [thread.id, thread]),
    );
    // #76: a helper's merge wake waits while its dev thread is busy and is dropped once the dev
    // thread has acted on the item, so it never lands after the card is already posted.
    const dropped = [];
    // The hub's change wake and the phone's messages (#8), oldest first.
    const jobs = Object.entries(notesDocument().workItems ?? {})
      .filter(([threadId]) => reported.has(threadId))
      .flatMap(([threadId, state]) => {
        const merges = mergeWakesNow(state, threadId, {
          busy: !threadIdle(reported.get(threadId)),
        });
        dropped.push(...merges.drop);
        return [...merges.send, ...(state?.wake ? [state.wake] : [])]
          .filter((wake) => Date.now() - Date.parse(wake.at) < WAKE_KEEP_MS)
          .toSorted((a, b) => String(a.at).localeCompare(String(b.at)))
          .map((wake) => ({
            id: wake.id,
            threadId,
            text: wake.text,
            mode: wakeMode(wake, reported.get(threadId)),
          }));
      });
    jobs.push(...(await pageWakeJobs((id) => reported.has(id))));
    if (dropped.length > 0) {
      const ids = new Set(dropped);
      await notes.change((doc) => {
        for (const state of Object.values(doc.workItems ?? {}))
          if (state?.phoneWakes?.some((wake) => ids.has(wake.id)))
            state.phoneWakes = state.phoneWakes.filter((wake) => !ids.has(wake.id));
      }, "hub");
    }
    send(res, 200, { jobs });
    return true;
  }
  if (pathname === "/fleet/wake/ack" && req.method === "POST") {
    const body = await readJsonBody(req);
    const ids = new Set(
      Array.isArray(body?.ids) ? body.ids.filter((id) => typeof id === "string") : [],
    );
    await pagesDelivered(ids);
    await notes.change((doc) => {
      for (const [threadId, state] of Object.entries(doc.workItems ?? {})) {
        if ([state?.wake, ...(state?.phoneWakes ?? [])].some((wake) => wake && ids.has(wake.id)))
          wakeTakenAt.set(threadId, Date.now());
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
    // #88: only a machine with its hub key may say which chats it has (once the flag is on).
    const trust = trustReport(
      req,
      environmentId,
      text(body.machine, 80) ?? environmentId,
      body.threads,
    );
    if (trust.unsaved) {
      send(res, 503, { error: "The hub couldn't save its machine keys; try again (#88)." });
      return true;
    }
    if (!trust.ok) {
      send(res, 403, { error: "This machine's hub key isn't accepted (#88)." });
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
    if (Array.isArray(body.deletedThreads))
      await withdrawDeleted(req, environmentId, body.deletedThreads);
    send(res, 200, { ok: true });
    return true;
  }
  if (pathname === "/fleet/spoke" && req.method === "POST") {
    await takeSpoke(req, res);
    return true;
  }
  if (pathname === "/fleet/chats" && req.method === "GET") {
    // The machines' last chat reports (titles and states), so a test hub can mirror them.
    send(res, 200, { reports: [...chatReports.values()] });
    return true;
  }
  if (pathname === "/fleet/status" && req.method === "GET") {
    // Which store runs and whether saves are refused (the web's read-only banner).
    send(res, 200, { ...workStatus(), store: notes.status() });
    return true;
  }
  if (pathname === "/fleet/measures" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    if (!MEASURE_KINDS.has(body?.kind)) {
      send(res, 400, { error: `Unknown measure "${body?.kind}".` });
      return true;
    }
    await countMeasure(body.kind);
    send(res, 200, { ok: true });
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
    const refused = updateBatchError(req, new URL(req.url, "http://hub"));
    if (refused) return (send(res, 403, { error: refused }), true);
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
    const refused = updateBatchError(req, new URL(req.url, "http://hub"), machines);
    if (refused) return (send(res, 403, { error: refused }), true);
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
    // Up to date with its branch and nothing left to install: a release waiting for it is complete.
    const now = state.machines[machine];
    if (
      now.ok &&
      !now.clientBehind &&
      now.behind === 0 &&
      now.phase === null &&
      waitsForInstall(notesDocument().workItems, machine)
    )
      await notes.change((doc, at) => markInstalled(doc.workItems, machine, at), login);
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
  // Drawn by T3 (progress/ProgressPage.tsx) from GET /fleet/history.
  { path: "/fleet/progress", nav: { label: "Progress", icon: "progress" } },
  // Drawn by T3 (summary/SummaryPage.tsx) from GET /fleet/summary.
  { path: "/fleet/summary", nav: { label: "Friday summary", icon: "summary" } },
  // #99: drawn by T3 (machines/MachineHealth.tsx); the hub's old page forwards there.
  { path: "/fleet/machines", nav: { label: "Machines", icon: "machines" } },
  // #66: per chat, its mode, rules, helpers (running or not, from the machines) and releases.
  { path: "/fleet/how", file: "how.html", nav: { label: "How it works", icon: "how" } },
  // #80: what the auditor found (claims vs facts, contract breaks), with evidence and origin.
  {
    path: "/fleet/accountability",
    file: "accountability.html",
    nav: { label: "Accountability", icon: "accountability" },
  },
  // Drawn by T3 itself (apps/web/src/fleet/FleetHubPage.tsx): no hub file, only the nav entry.
  { path: "/fleet/scheduled", nav: { label: "Scheduled tasks", icon: "scheduled" } },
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

// The hub's call times and CPU (hubLoad.mjs), and the notes parsed once per saved version.
const hubLoad = loadMonitor();
const hubRestart = restartGate({
  close: () => notes.close(),
  exit: (problem) => {
    log("hub memory full: leaving", problem ? { problem } : {});
    process.exit(1);
  },
});
const hubMemory = memoryMonitor({ limit: NodeV8.getHeapStatistics().heap_size_limit });
let notesParsed = null;
/** The notes document, one shared parse per version: read it, never edit it. */
function notesDocument() {
  // Frozen on a preview hub (and HUB_NOTES_FREEZE=1 in tests): a stray edit fails loudly there.
  const freeze = HUB_ENVIRONMENT === "preview" || process.env.HUB_NOTES_FREEZE === "1";
  notesParsed ??= notesCache(() => notes.read(), { freeze, prepare: ensureSections });
  return notesParsed.get();
}
/** A copy of the notes of its own, for a change that edits a preview. */
function notesCopy() {
  const record = notes.read();
  try {
    return record.document ? JSON.parse(record.document) : {};
  } catch {
    return {};
  }
}

/** Runs a pure change from projects.mjs on the notes; saves only when it succeeded. */
async function changeProjects(login, change) {
  const preview = change(notesCopy(), new Date().toISOString());
  if (preview?.error) return preview;
  let result = preview;
  await notes.change((current, at) => {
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
  // A side note while reading: not waited on, and a refused save (read-only) only logs.
  if (repo)
    void changeProjects("hub", (doc, at) => updateProject(doc, app, { repo }, at)).catch((error) =>
      log("repo note failed", { app, error: String(error) }),
    );
  return { ...view, repo };
}
/** Where the repo lives (its home machine against the machines reporting it), and the choices. */
function withMachines(view) {
  const status = workStatus();
  // Each agent chat's title, machine and whether it is still live, from its machine's last report.
  const presence = chatPresence(chatReports.values());
  const roster = rosterWithPresence(view.roster, presence);
  // #32: Support chats get the same presence (title, machine, archived) as the roster's.
  const [{ chats: support }] = rosterWithPresence([{ chats: view.support ?? [] }], presence);
  // #71: Project and Monitoring threads too; an archived one drops off the page.
  const [{ chats: project }, { chats: monitoring }] = rosterWithPresence(
    [{ chats: view.project ?? [] }, { chats: view.monitoring ?? [] }],
    presence,
  );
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
            activeAt: chat.activeAt,
          },
        }
      : ticket;
  });
  return {
    ...view,
    roster,
    support: support.filter((chat) => !chat.archived),
    project: project.filter((chat) => !chat.archived),
    monitoring: monitoring.filter((chat) => !chat.archived),
    tickets,
    machines: machineCheck(view.app, view.machine, status.places, status.chats),
    // #16: open chats on this repo that aren't one of its agents, each with a type to give it.
    otherChats: otherChats(notesDocument(), view.app, status.chats),
    knownMachines: [...new Set(status.machines.map((m) => m.machine))].sort(),
  };
}

function chatAppFor(doc, threadId) {
  return (
    doc.work?.[threadId]?.app ??
    workStatus().chats.find((c) => c.threadId === threadId)?.app ??
    null
  );
}

const cleanBy = (by, login) => String(by ?? login ?? "hub").slice(0, 40);

const PAGE_IMAGE_DIR = NodePath.join(DATA_ROOT, "pageimages");

// Pictures pasted into Work Items, markup and quick tickets: POST { name, data: <base64> } stores one by content hash and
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

const RIGO_PAGE_OPS = new Set([
  "release-approve",
  "release-decline",
  "release-override",
  "release-leave-out",
  "release-put-back",
  "deploy-request",
]);

/** #68: another chat on the same repo with a deploy running (one release per repo at a time). */
function repoDeploying(doc, threadId, statuses = ["running"]) {
  const apps = projectAppsNow();
  const appOf = (id) => chatAppFor(doc, id) ?? itemsApp(doc.workItems?.[id], apps);
  const app = appOf(threadId);
  if (!app) return null;
  for (const [other, state] of Object.entries(doc.workItems ?? {})) {
    if (other === threadId) continue;
    if (!(state?.deploys ?? []).some((deploy) => statuses.includes(deploy.status))) continue;
    if (appOf(other) === app) return other;
  }
  return null;
}

// #70: Rigo's password sign-in. rigo-auth.json holds only the scrypt hash and hashed session ids;
// never log either. The preview hub copies it with the rest of the data.
const AUTH_FILE = NodePath.join(DATA_ROOT, "rigo-auth.json");
let rigoAuth = (() => {
  try {
    return JSON.parse(NodeFS.readFileSync(AUTH_FILE, "utf8"));
  } catch {
    return {};
  }
})();
const signInLimit = createLimiter();
// #81: while no password exists, the first one needs this one-time code. It lives only in memory
// and in this log line (read it on t3-hub over SSH); no API ever returns it.
const setupCode = createSetupCode();
function ensureSetupCode() {
  if (rigoAuth.hash || setupCode.live()) return;
  log("first-password setup code (one use; enter it on the hub page)", {
    setupCode: setupCode.issue(),
  });
}
ensureSetupCode();

function saveAuth(next) {
  NodeFS.mkdirSync(DATA_ROOT, { recursive: true, mode: 0o700 });
  const temp = `${AUTH_FILE}.${process.pid}.tmp`;
  NodeFS.writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
  NodeFS.renameSync(temp, AUTH_FILE);
  rigoAuth = next;
}

/** Only a request carrying Rigo's live session cookie counts as Rigo. */
const rigoSignedIn = (req) => sessionValid(rigoAuth, sessionToken(req.headers.cookie));

// GET /fleet/signin: { passwordSet, signedIn }. POST /fleet/signin { password } signs in;
// POST /fleet/signin/password { current?, setupCode?, password } sets it (the first time only with
// the setup code from the server log, #81; then only with the current one); POST /fleet/signout ends the session. Only from the hub page in a browser: no CLI or
// desk.mjs path takes a password.
async function handleSignIn(pathname, req, res) {
  if (
    pathname !== "/fleet/signin" &&
    pathname !== "/fleet/signin/password" &&
    pathname !== "/fleet/signout"
  )
    return false;
  if (pathname === "/fleet/signin" && req.method === "GET")
    return (
      send(res, 200, { passwordSet: Boolean(rigoAuth.hash), signedIn: rigoSignedIn(req) }), true
    );
  if (req.method !== "POST") return (send(res, 405, { error: "method-not-allowed" }), true);
  if (!fromHubPage(req)) return (send(res, 403, { error: "Sign in on the hub page." }), true);
  if (pathname === "/fleet/signout") {
    const next = structuredClone(rigoAuth);
    endSession(next, sessionToken(req.headers.cookie));
    saveAuth(next);
    return (send(res, 200, { ok: true }, { "set-cookie": clearedCookie() }), true);
  }
  const wait = signInLimit.blockedFor();
  if (wait > 0) {
    log("sign-in refused: too many tries", { wait });
    return (
      send(
        res,
        429,
        { error: `Too many tries. Wait ${Math.ceil(wait / 60)} min.` },
        {
          "retry-after": String(wait),
        },
      ),
      true
    );
  }
  const body = await readJsonBody(req);
  const next = structuredClone(rigoAuth);
  if (pathname === "/fleet/signin/password") {
    ensureSetupCode();
    const outcome = setPassword(
      next,
      { current: body?.current, password: body?.password, setupCode: body?.setupCode },
      setupCode,
    );
    if (outcome.failed) signInLimit.fail();
    if (outcome.error) {
      if (!rigoAuth.hash) log("first password refused", { reason: outcome.error });
      return (send(res, outcome.status, { error: outcome.error }), true);
    }
    log(rigoAuth.hash ? "password changed" : "password set");
  } else {
    if (!next.hash) return (send(res, 409, { error: "Set your password first." }), true);
    if (typeof body?.password !== "string" || !verifyPassword(body.password, next.hash)) {
      signInLimit.fail();
      log("sign-in failed");
      return (send(res, 403, { error: "Wrong password." }), true);
    }
  }
  signInLimit.reset();
  const session = startSession(next);
  saveAuth(next);
  send(
    res,
    200,
    { ok: true, expires: session.expires },
    {
      "set-cookie": sessionCookie(session.token, session.expires),
    },
  );
  return true;
}

// A chat's Artifacts pop-up. GET ?thread=<id>: its charter sets and pages with their
// statuses. POST { thread, artifact | charter, status, group? }: Rigo's page, or the chat itself
// with its token (Reviewed only from Rigo).
async function handleChatArtifacts(pathname, req, res, login) {
  if (pathname !== "/fleet/chat-artifacts") return false;
  if (req.method === "GET") {
    const thread = new URL(req.url, "http://hub").searchParams.get("thread") ?? "";
    if (!thread) return (send(res, 400, { error: "Name the chat: ?thread=<id>" }), true);
    const doc = notesDocument();
    const summaries = await artifactSummaries();
    const artifacts = summaries.filter(
      (artifact) => artifact.kind === "html" && artifact.thread?.threadId === thread,
    );
    const view = chatArtifacts({
      state: doc.workItems?.[thread],
      artifacts,
      stored: doc.chatArtifacts?.[thread],
      nowMs: Date.now(),
    });
    return (send(res, 200, { ...view, doc: chatDoc(summaries, thread) }), true);
  }
  if (req.method !== "POST") return (send(res, 405, { error: "method-not-allowed" }), true);
  const body = (await readJsonBody(req)) ?? {};
  const rigo = rigoFrom(req);
  if (!rigo) {
    const untrusted = chatTrustError(req, "chat-artifacts");
    if (untrusted) return (send(res, 403, { error: untrusted }), true);
    const sender = senderOf(req.headers);
    if (CHAT_TOKENS_ON && sender !== body.thread)
      return (send(res, 403, { error: "A chat sets only its own artifacts' statuses." }), true);
  }
  let refused = null;
  // A refused status changes nothing, so nothing is saved.
  await notes.change((doc, at) => {
    refused = setArtifactStatus(doc, body, {
      rigo,
      by: rigo ? "Rigo" : cleanBy(body.by, login),
      at,
    });
  }, login);
  if (refused) return (send(res, 400, { error: refused }), true);
  return (send(res, 200, { ok: true }), true);
}

// Rigo's notes, only for his signed-in page (myNotes.mjs says why and where they live).
const myNotes = openNotesStore(DATA_ROOT);
async function handleMyNotes(pathname, req, res) {
  if (pathname !== "/fleet/my-notes" && !pathname.startsWith("/fleet/my-notes/")) return false;
  const refused = notesAccessError({
    passwordSet: Boolean(rigoAuth.hash),
    signedIn: rigoSignedIn(req),
    sender: senderOf(req.headers),
    token: chatTokenOf(req.headers),
  });
  if (refused) {
    log("refused notes read", { path: pathname, sender: senderOf(req.headers) });
    return (send(res, 403, { error: refused }), true);
  }
  const url = new URL(req.url, "http://hub");
  const image = pathname.match(/^\/fleet\/my-notes\/images(?:\/([\w.]+))?$/);
  if (image && req.method === "POST" && !image[1]) {
    const body = JSON.parse(await readBody(req, Math.ceil(5 * 1024 * 1024 * 1.4)));
    const stored = await myNotes.addImage(Buffer.from(String(body?.data ?? ""), "base64"));
    return (send(res, stored.error ? 413 : 200, stored), true);
  }
  if (image && req.method === "GET" && image[1]) {
    const found = await myNotes.readImage(image[1]);
    if (!found) return (send(res, 404, { error: "not-found" }), true);
    res.writeHead(200, {
      "content-type": found.mime,
      "content-length": found.bytes.length,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    res.end(found.bytes);
    return true;
  }
  if (pathname !== "/fleet/my-notes") return (send(res, 404, { error: "not-found" }), true);
  if (req.method === "GET") {
    const thread = url.searchParams.get("thread");
    res.setHeader("cache-control", "private, no-store");
    return (send(res, 200, { notes: notesOf(myNotes.read(), thread || null) }), true);
  }
  if (req.method === "POST") {
    const body = (await readJsonBody(req)) ?? {};
    const at = new Date().toISOString();
    const outcome = await myNotes.change((store) => saveNote(store, body, { at }));
    return (send(res, outcome.error ? 400 : 200, outcome), true);
  }
  if (req.method === "DELETE") {
    const id = url.searchParams.get("id") ?? "";
    let orphans = [];
    const outcome = await myNotes.change((store) => {
      const gone = deleteNote(store, id);
      if (gone === null) return { error: "No such note." };
      orphans = gone;
      return { ok: true };
    });
    for (const image of orphans) await myNotes.removeImage(image);
    return (send(res, outcome.error ? 404 : 200, outcome), true);
  }
  return (send(res, 405, { error: "method-not-allowed" }), true);
}

const fromHubPage = (req) =>
  req.headers["sec-fetch-site"] === "same-origin" && req.headers["sec-fetch-mode"] === "cors";
/** #93: Rigo is only his hub page (signed in once he has a password), never a chat's request. */
/**
 * With chat tokens on, the owner path is only a signed-in session: page headers alone
 * can be sent by any chat, so with no hub password nothing counts as Rigo.
 */
const ownerSession = (req) => (rigoAuth.hash ? rigoSignedIn(req) : !CHAT_TOKENS_ON);
const rigoFrom = (req) => fromHubPage(req) && !senderOf(req.headers) && ownerSession(req);
const NO_PASSWORD =
  "Refused: the hub has no password, so the hub page can't prove it's Rigo. Set the hub password on the hub page, sign in, and try again (#88).";
/** The hub page asking as Rigo while chat tokens are on and no password is set. */
const ownerWithoutPassword = (req) =>
  CHAT_TOKENS_ON && !rigoAuth.hash && fromHubPage(req) && !senderOf(req.headers);
/**
 * #88: why a chat's change isn't trusted (its token doesn't prove the chat it came from), or
 * null. Rigo's signed-in page needs no token. While chat tokens are off it only logs.
 */
function chatTrustError(req, where) {
  if (rigoFrom(req)) return null;
  if (ownerWithoutPassword(req)) {
    log("refused hub page: no hub password", { where });
    return NO_PASSWORD;
  }
  const sender = senderOf(req.headers);
  const error = chatTokenError(machineKeys, { sender, token: chatTokenOf(req.headers) });
  if (!error) return null;
  log(CHAT_TOKENS_ON ? "refused chat token" : "would refuse chat token", { where, sender });
  return CHAT_TOKENS_ON ? error : null;
}
/** #93: the auditor chat Rigo set on the hub, or null. */
const hubAuditor = (doc) => doc.hubSettings?.auditor?.thread ?? null;
/** #93: an agent's batch for a machine update: approved, usable, and this chat's or handed to it. */
function updateBatchError(req, url, machines = []) {
  if (rigoFrom(req)) return null;
  const untrusted = chatTrustError(req, "updates");
  if (untrusted) return untrusted;
  if (!RULES_ON) return null;
  const batchId = url.searchParams.get("batch") ?? req.headers["x-t3-release-batch"] ?? "";
  if (!batchId)
    return "Refused: machine updates need a release batch Rigo approved (--batch <id>).";
  const sender = senderOf(req.headers);
  // A finished deploy's machines that were busy (items deploy done --later) install after it.
  if (followUpInstallOk(notesDocument().workItems, { batchId: String(batchId), machines, sender }))
    return null;
  const clearance = batchClearance(notesDocument().workItems, String(batchId));
  if (!clearance.ok) return `Refused: ${clearance.error}`;
  const state = notesDocument().workItems?.[clearance.threadId];
  const handed = sender ? handedBatch(state, sender) : null;
  if (sender !== clearance.threadId && handed?.id !== clearance.batch.id)
    return "Refused: that batch isn't this chat's or handed to it.";
  return null;
}
/** #93: the repo and branches a flag's live or revert proof is checked against. */
function proofSetup(doc, threadId) {
  const record = recordOfChat(doc, threadId)?.record ?? null;
  const app = chatAppFor(doc, threadId);
  const repo = record?.repo ?? (app ? appSetup(doc, app).repo : null);
  const devBranch =
    record?.devBranch ??
    (app ? recordList(doc, app).find((entry) => entry.devBranch)?.devBranch : null) ??
    null;
  const prodBranch =
    record?.prodBranch ??
    (app ? recordList(doc, app).find((entry) => entry.prodBranch)?.prodBranch : null) ??
    null;
  return { repo, devBranch, prodBranch, health: repo ? (liveApps()[repo] ?? null) : null };
}

// #65, the script gate: GET /fleet/release/batches/<id> says whether that batch may release now
// (approved by Rigo, and unused or bound to the running deploy). deploy-hub.sh, build-server.sh
// and update-machines.sh refuse to run without it.
async function handleReleaseBatch(pathname, req, res) {
  const match = /^\/fleet\/release\/batches\/([\w-]{1,80})$/.exec(pathname);
  if (!match) return false;
  if (req.method !== "GET") return (send(res, 405, { error: "method-not-allowed" }), true);
  const clearance = batchClearance(notesDocument().workItems, match[1]);
  send(res, clearance.ok ? 200 : 403, clearance);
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
  // Every answer about a chat whose items moved says so in one line; the desk tool prints it.
  const notice =
    (HUB_FLAGS.itemsMove ? movedNotice(notesDocument(), asked) : null) ??
    copyError(notesDocument(), currentChat(notesDocument(), asked));
  if (notice) res.setHeader("x-hub-notice", encodeURIComponent(notice));
  // A charter's milestones' agent time, from the run history (the desk's charter status).
  if (req.method === "GET" && url.searchParams.has("charterTime")) {
    const spans = charterSpans(
      notesDocument().workItems?.[threadId],
      threadId,
      Number(url.searchParams.get("charterTime")),
      Date.now(),
    );
    if (!spans) return (send(res, 404, { error: "No charter with that number here." }), true);
    if (!history) return (send(res, 503, { error: "The hub's history isn't open yet." }), true);
    try {
      const times = await history.runTime(spans);
      send(res, 200, {
        agentMs: Object.fromEntries(spans.map((span, index) => [span.number, times[index]])),
      });
    } catch (error) {
      log("charter time not read", { error: String(error) });
      send(res, 503, { error: "The hub couldn't read its history; try again." });
    }
    return true;
  }
  if (req.method === "GET") {
    const doc = notesDocument();
    const threads = threadIndex(reportsNow(), Date.now());
    const body = {
      threadId,
      ...(threadId !== asked ? { movedFrom: asked } : {}),
      ...(notice ? { notice } : {}),
      record: recordOfChat(doc, threadId)?.record.id ?? null,
      // The repo the chat's Work Items were saved with, when no machine reports the chat (#16),
      // as its repo page names it (#61: not the raw T3 project name).
      app: chatAppFor(doc, threadId) ?? itemsApp(doc.workItems?.[threadId], projectAppsNow()),
      agent: ROLE_NAMES[doc.work?.[threadId]?.role] ?? agentName(doc.workItems?.[threadId]) ?? null,
      ...itemsView(doc.workItems?.[threadId], doc.work?.[threadId]?.role),
      // What is really running for the items now (the chat, each item's helpers).
      runs: itemRuns(threadId, doc.workItems?.[threadId], threads),
      // Which repo agent this chat (or a helper's dev thread) is, for the guard's role rules.
      agentMode: agentModeOf(doc, threadId, (id) =>
        parentChat(id, { workItems: doc.workItems, threads, work: doc.work }),
      ),
      ...activityWithChats(doc.workItems?.[threadId], threadId),
      hubFlags: HUB_FLAGS,
      // The auditor's open findings this chat has to answer.
      findings: findingsOf(doc, threadId),
      hubWakes: hubWakes(threadId),
      // #84: batches other chats' dev threads handed this chat as their release helper (the guard).
      releaseHandoffs: releaseHandoffs(doc.workItems, threadId),
    };
    // The hub page asks for a lean list, and only what changed since its last read.
    if (url.searchParams.has("lean") || url.searchParams.has("since"))
      sendPageRead(threadId, body, req, res, url);
    else send(res, 200, body);
    // A chat whose items moved only looks: what it reads isn't read by the chat that has them.
    const lookingOnly = notice || movedError(senderOf(req.headers), threadId);
    if (url.searchParams.get("reader") === "agent" && doc.workItems?.[threadId] && !lookingOnly) {
      await notes.change((current) => {
        markAgentRead(current.workItems?.[threadId]);
      }, login);
    }
    return true;
  }
  if (req.method !== "POST") return (send(res, 405, { error: "method-not-allowed" }), true);
  const home = homeOf(threadId);
  const body = await readJsonBody(req);
  // #99 compat (2026-12-10): older T3 builds snooze here; Rigo's alone, like POST /fleet/snooze.
  // Remove one release batch after #99 ships.
  if (isSnoozeWrite(body) && snoozeRefused(req, body, res)) return true;
  // A write to the moved chat that names no one is the moved chat's own.
  if (asked !== threadId && !rigoFrom(req) && !senderOf(req.headers) && !actorOf(body)) {
    const readOnly = movedError(asked, threadId);
    if (readOnly) return (send(res, 403, { error: readOnly }), true);
  }
  return writeWorkItems(threadId, body, req, res, login, home);
}

const pageReads = createReadMemory();

/** The page's Work Items read (itemsDelta.mjs): 304, only the changes, or whole. */
function sendPageRead(threadId, body, req, res, url) {
  const rev = notes.read().version;
  const answer = pageRead({
    body,
    chat: threadId,
    params: url.searchParams,
    ifNoneMatch: req.headers["if-none-match"] ?? null,
    memory: pageReads,
    etagOf: (payload) =>
      viewEtag(rev, payload, (text) =>
        NodeCrypto.createHash("sha1").update(text).digest("base64url").slice(0, 22),
      ),
  });
  const headers = { etag: answer.etag, "cache-control": "no-cache", "x-hub-rev": String(rev) };
  if (answer.status === 304) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": "application/json", ...headers });
  res.end(answer.payload);
}

/** #99: only Rigo snoozes, never a chat; answers 403 and returns true when refused. */
function snoozeRefused(req, body, res) {
  if (!senderOf(req.headers) && body?.by !== "agent") return false;
  send(res, 403, { error: "Only Rigo snoozes." });
  return true;
}

/**
 * The one list's rules, and what places each entry: open tickets (their chats group under the
 * ticket) and each helper's dev thread.
 */
function needsOptions(doc) {
  const threads = threadIndex(reportsNow(), Date.now());
  return {
    // Entry rules: batch entries built from the batch, twin questions merged, and chats blocked on
    // a prompt in T3.
    rules: true,
    stuck: true,
    stuckWaiting: true,
    waiting: waitingChats(doc),
    clean: true,
    tickets: Object.values(doc.tickets ?? {}),
    parentOf: (threadId) =>
      parentChat(threadId, { workItems: doc.workItems, threads, work: doc.work }),
  };
}

/** Entry rules: chats whose machine reports them blocked on Rigo in T3 (an approval, a question). */
function waitingChats(doc) {
  const waiting = [];
  for (const [threadId, place] of threadIndex(reportsNow(), Date.now())) {
    const thread = place.thread;
    if (!place.online || thread.archivedAt || thread.deletedAt || !needsYouInChat(thread)) continue;
    const request = thread.pendingRuntimeRequest;
    if (request.blocking === false) continue;
    waiting.push({
      threadId,
      requestId: String(request.id ?? "request"),
      kind: request.kind ?? null,
      at: String(request.createdAt ?? thread.updatedAt ?? ""),
      title: thread.title ?? null,
      app: chatAppFor(doc, threadId),
    });
  }
  return waiting;
}

/** #99: the one Needs you, for the computer and the phone. */
function needsBody() {
  const doc = notesDocument();
  const chats = reportedChats();
  const view = needsView(
    namedWorkItems(doc),
    chats,
    ticketList(doc),
    Date.now(),
    rowSnoozesOf(doc),
    projectAppsNow(),
    hubNeeds(),
    needsOptions(doc),
  );
  // #6: "may be settled" when the chat moved on since the ask. #8: "At your computer" reminders.
  const threads = reportedThreads();
  const popupAt = (threadId) => doc.workItems?.[threadId]?.popupAt ?? null;
  const body = {
    ...view,
    needs: tagMaybeSettled(view.needs, threads, popupAt),
    asks: tagMaybeSettled(view.asks, threads, popupAt),
    reminders: activeReminders(doc, chats),
  };
  // each ask's Now or check-in, and when the next check-in is.
  const nowMs = Date.now();
  body.checkIn = withCheckIns(body, nowMs, lastAlert);
  // milestones that merged before their planned check-in show until it.
  body.checkIn.early = earlyFinishes(doc, nowMs).map((finish) => ({
    ...finish,
    environmentId: chats.get(finish.threadId)?.environmentId ?? null,
  }));
  return body;
}

/**
 * #99: the one snooze write, Rigo's alone. Body { until, row } (a row the hub keeps no record
 * of), { until, need } (what a chat raised; its Work Items op) or { until, ticket: { app, id } }.
 */
async function snoozeFrom(req, res, login) {
  const body = (await readJsonBody(req)) ?? {};
  if (snoozeRefused(req, body, res)) return;
  const until = body.until ?? null;
  if (body.row) {
    const result = await changeProjects(login, (doc, at) =>
      snoozeRow(doc, { ...body.row, until }, at),
    );
    return send(res, result?.error ? 400 : 200, result);
  }
  if (body.ticket) {
    const result = await changeProjects(login, (doc, at) =>
      updateTicket(doc, String(body.ticket.id ?? ""), { snooze: until }, at, null),
    );
    return send(res, result?.error ? (/^no such/.test(result.error) ? 404 : 400) : 200, result);
  }
  const need = body.need;
  if (!need?.threadId) return send(res, 400, { error: "Say what to snooze: row, need or ticket." });
  if (need.chatWaiting !== undefined)
    return send(res, 400, { error: "Answer it in the chat; it leaves once you do." });
  if (need.finding !== undefined)
    return send(res, 400, { error: "Mark the finding Resolved or Wrong." });
  if (need.threadId === LOGIN_EXPIRY_THREAD)
    return send(res, 400, { error: "This clears once the machine logins are re-paired." });
  if (need.threadId === HUB_LOAD_THREAD)
    return send(res, 400, { error: "This clears once the hub's load eases." });
  if (need.threadId === STORE_THREAD)
    return send(res, 400, { error: "This clears once the hub's database is back in step." });
  if (need.threadId === MACHINE_KEY_THREAD)
    return send(res, 400, { error: "Allow or Decline the machine's key." });
  const threadId = currentChat(notesDocument(), String(need.threadId));
  return writeWorkItems(threadId, needSnoozeBody(need, until), req, res, login);
}

/**
 * POST /fleet/work/:thread, one small action on a chat's own work entry ({op:'role', role,
 * app?, parent?} or {op:'set', field, value}) instead of a whole-notes PUT. Off: 404, as before.
 */
async function handleWorkAction(pathname, req, res, login) {
  if (req.method === "GET") return handleWorkRead(pathname, req, res);
  const match = /^\/fleet\/work\/([\w:.%-]{1,300})$/.exec(pathname);
  if (!match) return (send(res, 404, { error: "not-found" }), true);
  if (req.method !== "POST")
    return (send(res, 405, { error: "method-not-allowed" }, { allow: "POST" }), true);
  let thread;
  try {
    thread = decodeURIComponent(match[1]);
  } catch {
    return (send(res, 400, { error: "bad thread id" }), true);
  }
  const parsed = parseWorkAction(JSON.parse((await readBody(req, 16 * 1024)) || "null"));
  if (parsed.error) return (send(res, 400, { error: parsed.error }), true);
  // #88: the chat's token must prove the chat it came from.
  const untrusted = chatTrustError(req, "work");
  if (untrusted) return (send(res, 403, { error: untrusted }), true);
  const sender = senderOf(req.headers);
  if (HUB_FLAGS.itemsMove && parsed.action.op === "role") {
    const doc = notesDocument();
    const { role, parent } = parsed.action;
    // A helper told to report to the moved chat reports to the new one.
    if (parent) parsed.action.parent = movedAway(doc, parent)?.to ?? parent;
    const moved = AGENT_MODES.includes(role) && !rigoFrom(req) ? movedAway(doc, thread) : null;
    if (moved) return (send(res, 403, { error: movedRoleError(moved) }), true);
  }
  const refused = workActionError(parsed.action, {
    thread,
    sender,
    rigo: rigoFrom(req),
    rules: RULES_ON,
  });
  if (refused) {
    log("refused work action", { thread, sender, op: parsed.action.op, error: refused });
    return (send(res, 403, { error: refused }), true);
  }
  let entry = null;
  const saved = await notes.change((doc, at) => {
    entry = applyWorkAction(doc, thread, parsed.action, at);
  }, login);
  return (send(res, 200, { version: saved?.version ?? null, work: entry }), true);
}

/**
 * The change feed (GET /fleet/changes?since=&limit=), the drift check and the composed
 * document (owner-only, like every route but the guests').
 */
async function handleStore(pathname, req, res) {
  if (pathname === "/fleet/changes") {
    const answer = changesBody(sqliteNotes, new URL(req.url, "http://hub").searchParams);
    return send(res, answer.status, answer.body);
  }
  if (pathname === "/fleet/store-check") return send(res, 200, await notes.check());
  if (pathname === "/fleet/store-resolve") return resolveHold(req, res);
  const record = notes.read();
  // One chat's slice, for a preview hub copying a chat it doesn't have (previewCopy.mjs).
  const chat = new URL(req.url, "http://hub").searchParams.get("chat");
  if (chat) {
    const doc = record.document ? JSON.parse(record.document) : {};
    return send(res, 200, {
      version: record.version,
      chat: { workItems: doc.workItems?.[chat] ?? null, work: doc.work?.[chat] ?? null },
    });
  }
  return send(res, 200, {
    version: record.version,
    updatedAt: record.updatedAt,
    mode: STORE_MODE,
    document: record.document ? JSON.parse(record.document) : null,
  });
}

/**
 * POST /fleet/store-resolve {keep: "sqlite" | "pg"}: leaves a hold on the owner's word. The other
 * side's notes are written to data/backups first (held-<side>-<time>.json.gz), never deleted.
 */
async function resolveHold(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return send(res, 400, { error: 'a JSON body is needed: {"keep": "sqlite" | "pg"}' });
  }
  const keep = body?.keep;
  if (keep !== "sqlite" && keep !== "pg")
    return send(res, 400, { error: 'keep must be "sqlite" or "pg"' });
  if (!notes.resolve)
    return send(res, 409, { error: "this hub runs SQLite alone; nothing is held" });
  const keepCopy = async (side, record) => {
    await NodeFSP.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const target = NodePath.join(
      BACKUP_DIR,
      `held-${side}-${new Date().toISOString().replaceAll(":", "-")}.json.gz`,
    );
    const zipped = await NodeUtil.promisify(NodeZlib.gzip)(JSON.stringify(record));
    await NodeFSP.writeFile(`${target}.tmp`, zipped, { mode: 0o600 });
    await NodeFSP.rename(`${target}.tmp`, target);
    log("store hold backup", { side, file: NodePath.basename(target), bytes: zipped.length });
    return target;
  };
  try {
    const result = await notes.resolve(keep, keepCopy);
    return send(res, result.resolved ? 200 : 409, result);
  } catch (error) {
    log("store resolve failed", { keep, error: String(error) });
    return send(res, error?.status ?? 500, { error: String(error?.message ?? error) });
  }
}

// GET /fleet/work/:thread, a chat's own work entry and its parent's role and app, instead of the
// whole notes. desk.mjs falls back to the whole GET on an older hub without this route.
function handleWorkRead(pathname, req, res) {
  const match = /^\/fleet\/work\/([\w:.%-]{1,300})$/.exec(pathname);
  if (!match) return (send(res, 404, { error: "not-found" }), true);
  let thread;
  try {
    thread = decodeURIComponent(match[1]);
  } catch {
    return (send(res, 400, { error: "bad thread id" }), true);
  }
  const untrusted = chatTrustError(req, "work-read");
  if (untrusted) return (send(res, 403, { error: untrusted }), true);
  const refused = workReadError({
    thread,
    sender: senderOf(req.headers),
    rigo: rigoFrom(req),
    rules: RULES_ON,
  });
  if (refused) return (send(res, 403, { error: refused }), true);
  return (send(res, 200, workReadView(notesDocument(), thread)), true);
}

/** The record whose chat this is now, so a write can tell if the items moved while it waited. */
function homeOf(threadId) {
  const found = recordOfChat(notesDocument(), threadId);
  return found?.current ? found.record.id : null;
}

/** Why a chat whose items moved to `owner` can't change them (off with the flag), or null. */
const movedError = (from, owner) =>
  HUB_FLAGS.itemsMove ? movedWriteError(notesDocument(), { from, owner }) : null;

const movedRoleError = (moved) =>
  `Refused: that chat's work moved to chat ${moved.to}, which is the ${moved.record.mode} agent now.`;

/** A move's backup file: data/backups/items-move-<id>.json.gz, readable by the hub's user only. */
const moveBackupPath = (id) => NodePath.join(BACKUP_DIR, `items-move-${id}.json.gz`);

/** Writes the backup to disk in full, before the save it protects goes through. */
function keepMoveBackup(backup) {
  NodeFS.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const target = moveBackupPath(backup.id);
  const file = NodeFS.openSync(`${target}.tmp`, "w", 0o600);
  try {
    NodeFS.writeSync(file, NodeZlib.gzipSync(JSON.stringify(backup)));
    NodeFS.fsyncSync(file);
  } finally {
    NodeFS.closeSync(file);
  }
  NodeFS.renameSync(`${target}.tmp`, target);
}

function readMoveBackup(id) {
  if (!/^[0-9a-f]{12}$/.test(String(id))) return null;
  try {
    return JSON.parse(NodeZlib.gunzipSync(NodeFS.readFileSync(moveBackupPath(id))).toString());
  } catch {
    return null;
  }
}

/** The new chat as its machine reports it, with the repo its T3 project belongs to, or null. */
function moveTarget(threadId) {
  const seen = chatPresence(chatReports.values()).get(threadId);
  if (!seen) return null;
  const report = chatReports.get(seen.environmentId);
  const thread = report?.threads.find((entry) => entry?.id === threadId);
  const project = report?.projects.find((entry) => entry?.id === thread?.projectId);
  return {
    environmentId: seen.environmentId,
    machine: seen.machine,
    archived: seen.archived,
    delegated: Boolean(thread?.delegatedFrom),
    app: projectApp(projectAppsNow(), project?.title),
  };
}

/**
 * POST /fleet/items-move { action: "preview" | "move" | "undo", from, to }: a repo's Work Items to
 * its new chat (itemsMove.mjs). The backup is written inside the one save: if it can't be, or the
 * save fails, nothing moved.
 */
async function handleItemsMove(req, res, login) {
  if (!HUB_FLAGS.itemsMove)
    return send(res, 404, { error: "Moving Work Items isn't switched on yet." });
  if (req.method !== "POST") return send(res, 405, { error: "method-not-allowed" });
  const body = await readJsonBody(req);
  const { action } = body ?? {};
  const from = text(body?.from, 300);
  const to = text(body?.to, 300);
  if (!["preview", "move", "undo"].includes(action) || !from || (action !== "undo" && !to))
    return send(res, 400, { error: "expected { action: preview | move | undo, from, to }" });
  const untrusted = chatTrustError(req, "items-move");
  if (untrusted) return send(res, 403, { error: untrusted });
  const rigo = rigoFrom(req);
  const sender = senderOf(req.headers);
  const refusedFor = (doc) => {
    const owner = currentChat(doc, from);
    // The chat the items left may ask again: the answer is only that they already moved.
    if (action !== "undo" && owner === to && sender === from) return null;
    return moveSenderError({ rigo, sender, owner });
  };
  const refused = refusedFor(notesDocument());
  if (refused) {
    log("refused items move", { sender, from, to, action });
    return send(res, 403, { error: refused });
  }
  const id = NodeCrypto.randomBytes(6).toString("hex");
  const apply = (doc, at) => {
    const late = refusedFor(doc);
    if (late) return { error: late };
    if (action === "undo") {
      const move = lastMoveTo(doc, from);
      if (!move) return { nothing: true };
      const backup = readMoveBackup(move.id);
      if (!backup) return { error: "The move's backup file can't be read; nothing was changed." };
      return undoMove(doc, backup, at);
    }
    return moveItems(
      doc,
      {
        from,
        to,
        target: moveTarget(to),
        busyElsewhere: repoDeploying(doc, currentChat(doc, from), [
          "requested",
          "queued",
          "running",
        ]),
        auditor: hubAuditor(doc),
        id,
        by: rigo ? "Rigo" : sender,
      },
      at,
    );
  };
  const answerOf = ({ backup, ...result }) => ({
    ...result,
    ...(backup ? { changes: backup.entries.length, move: backup.id } : {}),
  });
  try {
    const preview = apply(notesCopy(), new Date().toISOString());
    if (preview.error) return send(res, 409, { error: preview.error });
    if (action === "preview" || preview.already || preview.nothing)
      return send(res, 200, { ...answerOf(preview), ...(preview.backup ? { preview: true } : {}) });
    let outcome = preview;
    await notes.change((doc, at) => {
      outcome = apply(doc, at);
      if (outcome.backup) keepMoveBackup(outcome.backup);
    }, login);
    if (outcome.error) return send(res, 409, { error: outcome.error });
    log(action === "undo" ? "items move undone" : "items moved", {
      from: outcome.from,
      to: outcome.to,
      record: outcome.record,
      ...(outcome.counts ? { items: outcome.counts.items } : {}),
    });
    statusChanged();
    return send(res, 200, answerOf(outcome));
  } catch (error) {
    log("items move failed", { action, error: String(error?.message ?? error) });
    return send(res, error?.status ?? 500, {
      error: `Nothing was moved: ${String(error?.message ?? error)}`,
    });
  }
}

/**
 * One change to a chat's Work Items inside a save: the op, its Activity line and the wakes it plans.
 * Rigo's buttons, the chats' desk commands and what he types in a chat all end here.
 */
/** When Rigo last wrote in this chat, as an ISO time, or null. */
function spokeIso(threadId) {
  const ms = rigoSpokeAt(reportedThreads().get(threadId));
  return ms ? new Date(ms).toISOString() : null;
}

function applyItemsWrite(
  doc,
  at,
  { threadId, home, body, by, id, role, proof = null, machines = [], stamp },
) {
  const gone = HUB_FLAGS.itemsMove
    ? movedMeanwhile(doc, { owner: threadId, recordId: home })
    : null;
  if (gone) return { error: gone };
  const result = changeItems(doc.workItems?.[threadId], body, {
    machines,
    at,
    by,
    id,
    // #65: a release batch's log names who acted: the calling chat (a helper), else this one.
    actor: actorOf(body) ?? threadId,
    owner: threadId,
    repoBusy: body?.op === "deploy-start" ? repoDeploying(doc, threadId) : null,
    productionHosts: productionHosts(),
    testHosts: testHosts(),
    role,
    proof,
    repo: proofSetup(doc, threadId).repo,
    handoffs: HANDOFFS_ON,
    hubFlags: HUB_FLAGS,
    rigoSpokeAt: spokeIso(threadId),
  });
  if (result.error) {
    // A refused Deploy press still saves the stale batches it closed (deployPick.mjs).
    if (result.keep) {
      doc.workItems ??= {};
      doc.workItems[threadId] = result.keep;
    }
    return { error: result.error, kept: Boolean(result.keep) };
  }
  // #93: Rigo set (or allowed) the auditor chat: a hub setting, not a chat's own claim.
  if (result.auditor) {
    doc.hubSettings ??= {};
    doc.hubSettings.auditor = { thread: result.auditor, at, by };
  }
  recordActivity(
    result.state,
    activityEntry(body, result, { at, by, actor: actorOf(body), stamp }),
  );
  // #72: a helper that merged or blocked wakes the dev thread with the next step.
  planHelperWake(result.state, { ...body, by }, result.item, {
    at,
    id,
    actor: actorOf(body),
    owner: threadId,
    comment: result.comment ?? null,
  });
  // #98 gap 5: a helper's `progress merged` wrote the merge note: it wakes the dev thread like
  // the note itself would.
  if (result.mergeNote)
    planHelperWake(
      result.state,
      { op: "comment", kind: "note", text: result.comment.text, by },
      result.item,
      {
        at,
        id: `${id}-merge`,
        actor: actorOf(body),
        owner: threadId,
        comment: result.comment,
      },
    );
  // A nudge from another chat on a stuck item wakes the chat that owns it.
  planNudgeWake(result.state, { ...body, by }, result.item, {
    at,
    id,
    actor: actorOf(body),
    owner: threadId,
  });
  // #85: a failed card on a helper's item goes back to that helper, through the dev thread.
  const helperThread = result.item?.helper?.thread;
  planFailedCardWake(result.state, body, result.item, result.comment ?? null, {
    at,
    id,
    helperChat: helperThread
      ? (chatPresence(chatReports.values()).get(helperThread) ?? null)
      : null,
  });
  doc.workItems ??= {};
  result.state.app ??= chatAppFor(doc, threadId);
  // #98 gap 7: the chat's last known name, for Needs you once its machine stops reporting it.
  if (HANDOFFS_ON) {
    const title = reportedChats().get(threadId)?.title;
    if (title) result.state.chatTitle = String(title).slice(0, 120);
  }
  const owner = recordOfChat(doc, threadId);
  if (owner?.current) result.state.record = owner.record.id;
  doc.workItems[threadId] = result.state;
  return {
    ok: true,
    item: result.item,
    comment: result.comment ?? null,
    handed: result.handed ?? null,
    // A recorded decision: the question it closed, and the ones still open on the item.
    ...(result.settles ? { settles: result.settles } : {}),
    // #93: waiting on Rigo's Allow before it runs.
    pending: result.pending ? { id: result.pending.id, text: result.pending.text } : null,
    // #98: this chat already is the auditor Rigo allowed (role auditor again asks nothing).
    ...(HANDOFFS_ON && result.auditor ? { auditor: result.auditor } : {}),
    // Deploy asked for: the message, for a window whose chat's machine doesn't collect wakes.
    message: result.message ?? null,
  };
}

/** A change to one chat's Work Items, from Rigo's page, a chat's desk command or a snooze. */
async function writeWorkItems(threadId, rawBody, req, res, login, home = homeOf(threadId)) {
  // The logins' expiry entry belongs to no chat; it clears once they are re-paired.
  if (threadId === LOGIN_EXPIRY_THREAD)
    return (send(res, 400, { error: "This clears once the machine logins are re-paired." }), true);
  if (threadId === HUB_LOAD_THREAD)
    return (send(res, 400, { error: "This clears once the hub's load eases." }), true);
  if (threadId === MACHINE_KEY_THREAD)
    return (send(res, 400, { error: "Allow or Decline the machine's key." }), true);
  // #88: the chat's token must prove the chat it came from.
  const untrusted = chatTrustError(req, "workitems");
  if (untrusted) return (send(res, 403, { error: untrusted }), true);
  // #86: the chat T3 ran the desk command in; a write that names no chat is that chat's.
  const sender = senderOf(req.headers);
  const body = withSender(rawBody, sender);
  // #86: a chat acts only as itself, and only the dev thread hands its batch to a release helper.
  const refused = senderError({
    sender,
    body,
    owner: threadId,
    helpers: knownHelpers({
      owner: threadId,
      state: notesDocument().workItems?.[threadId],
      work: notesDocument().work,
      threads: reportedThreads(),
    }),
  });
  if (refused) {
    log("refused sender", { owner: threadId, sender, actor: actorOf(body), op: body?.op });
    return (send(res, 403, { error: refused }), true);
  }
  const readOnly = rigoFrom(req) ? null : movedError(sender ?? actorOf(body), threadId);
  if (readOnly) return (send(res, 403, { error: readOnly }), true);
  const copied = copyError(notesDocument(), threadId);
  if (copied) return (send(res, 403, { error: copied }), true);
  // #80: the auditor is read-only; it never changes a chat's Work Items.
  if (!RULES_ON && notesDocument().work?.[actorOf(body)]?.role === "auditor")
    return (send(res, 403, { error: "The auditor only files findings." }), true);
  // #93: a write is Rigo's only from his signed-in hub page; anything else is an agent's,
  // whatever its body says.
  const rigo = rigoFrom(req);
  const by = !RULES_ON
    ? cleanBy(body?.by, login)
    : rigo
      ? cleanBy(body?.by === "agent" ? "Rigo" : body?.by, login)
      : "agent";
  const roleIn = (doc) =>
    RULES_ON
      ? roleOf({
          rigo,
          actor: actorOf(body),
          owner: threadId,
          state: doc.workItems?.[threadId],
          auditor: hubAuditor(doc),
        })
      : null;
  // #93: an agent marking a blocker live or reverted: the hub checks its proof against git first.
  const proof =
    RULES_ON && !rigo && needsProof(body)
      ? await checkFlagProof(body, proofSetup(notesDocument(), threadId), {
          gh: githubReader(readSetting("github-token", "HUB_GITHUB_TOKEN")),
        })
      : null;
  // #65: agents share Rigo's Tailscale login, so approving a release batch is taken only from
  // the hub's own page in a browser (an agent's curl or desk.mjs sends no Sec-Fetch-Site). #68:
  // pressing Deploy approves the proposed batch, and the override skips the proposal: both too.
  if (!RULES_ON && RIGO_PAGE_OPS.has(body?.op) && !fromHubPage(req))
    return (
      send(res, 403, { error: "Approve, deploy or override a release batch on the hub's page." }),
      true
    );
  // #70: once Rigo has a password, those count only from his signed-in page.
  if (!RULES_ON && RIGO_PAGE_OPS.has(body?.op) && rigoAuth.hash && !rigoSignedIn(req))
    return (send(res, 403, { error: "Sign in on the hub page first." }), true);
  const id = NodeCrypto.randomBytes(6).toString("hex");
  const stamp = writeStamp(body, {
    rigo: rigoSignedIn(req),
    environment: HUB_ENVIRONMENT,
    build: HUB_BUILD,
  });
  // The machines the hub hears from: a deploy's later installs name one of them.
  const machines =
    body?.op === "deploy-done" && body.later ? Object.keys((await readUpdates()).machines) : [];
  const apply = (doc, at) =>
    applyItemsWrite(doc, at, {
      threadId,
      home,
      body,
      by,
      id,
      role: roleIn(doc),
      proof,
      machines,
      stamp,
    });
  const preview = apply(notesCopy(), new Date().toISOString());
  if (preview.error && preview.kept) await notes.change((doc, at) => void apply(doc, at), login);
  if (preview.error) return (send(res, 400, { error: preview.error }), true);
  // Entry rules: the twins of the question Rigo answers (the same question from other chats).
  const twins =
    rigo && TWIN_OPS.has(body?.op)
      ? twinAnswers(needsBody().needs, threadId, body)
      : rigo && body?.op === "ask-settled"
        ? twinSettles(needsBody().needs, threadId, body)
        : [];
  let outcome = preview;
  await notes.change((doc, at) => {
    outcome = apply(doc, at);
    if (!outcome.error) answerTwins(doc, twins, { at, by, id });
  }, login);
  send(res, outcome.error ? 400 : 200, outcome);
  return true;
}

const TWIN_OPS = new Set(["answer", "block-answer", "chat-ask-answer"]);

/** Entry rules: Rigo's answer goes to each twin's chat too; a twin that refuses is logged. */
function answerTwins(doc, twins, { at, by, id }) {
  for (const [index, twin] of twins.entries()) {
    const result = changeItems(
      doc.workItems?.[twin.threadId],
      { ...twin.body, twin: true },
      {
        at,
        by,
        id: `${id}-twin${index}`,
        actor: twin.threadId,
        owner: twin.threadId,
        productionHosts: productionHosts(),
        testHosts: testHosts(),
        role: RULES_ON ? "rigo" : null,
        handoffs: HANDOFFS_ON,
        hubFlags: HUB_FLAGS,
      },
    );
    if (result.error) {
      log("twin answer refused", {
        threadId: twin.threadId,
        op: twin.body.op,
        error: result.error,
      });
      continue;
    }
    doc.workItems[twin.threadId] = result.state;
  }
}

/** #80: Rigo marks a finding resolved or wrong, only from his hub page (signed in once set up). */
async function closeFindingFrom(req, res, body, login) {
  const rigo = fromHubPage(req) && ownerSession(req);
  const outcome = body?.outcome ?? "resolved";
  const result = await changeProjects(login, (doc, at) =>
    closeFinding(doc, { ...body, outcome }, { at, rigo }),
  );
  send(res, result?.error ? (rigo ? 400 : 403) : 200, result);
}

/**
 * #88: GET /fleet/machine-keys: which machines have a hub key, which wait for Rigo, and how many
 * chats each has (never a key). POST /fleet/machine-keys/<environment id> { outcome: allow |
 * decline }: Rigo's answer to a waiting key, only from his hub page.
 */
async function handleMachineKeys(pathname, req, res) {
  if (pathname === "/fleet/machine-keys" && req.method === "GET") {
    const chats = {};
    for (const environmentId of Object.values(machineKeys.chats))
      chats[environmentId] = (chats[environmentId] ?? 0) + 1;
    send(res, 200, {
      enforced: CHAT_TOKENS_ON,
      policy: KEY_POLICY,
      machines: Object.entries(machineKeys.machines).map(([environmentId, entry]) => ({
        environmentId,
        machine: entry.machine ?? environmentId,
        since: entry.at ?? null,
        chats: chats[environmentId] ?? 0,
      })),
      waiting: waitingMachines(machineKeys),
      missing: machinesMissingKeys(),
      ...(keysUnreadable ? { unreadable: true } : {}),
    });
    return true;
  }
  const match = /^\/fleet\/machine-keys\/([^/]+)$/.exec(pathname);
  if (!match || req.method !== "POST") return false;
  if (ownerWithoutPassword(req)) return (send(res, 403, { error: NO_PASSWORD }), true);
  if (!rigoFrom(req))
    return (
      send(res, 403, { error: "Only Rigo allows a machine's key, from his hub page." }), true
    );
  if (keysUnreadable && !readKeys())
    return (
      send(res, 503, {
        error: "The hub's machine-keys.json is unreadable; fix it before allowing or declining.",
      }),
      true
    );
  const environmentId = decodeURIComponent(match[1]);
  const body = await readJsonBody(req);
  const result =
    body?.outcome === "decline"
      ? declineMachine(machineKeys, environmentId)
      : allowMachine(machineKeys, environmentId, new Date().toISOString());
  if (result.error) return (send(res, 404, { error: result.error }), true);
  if (!keepKeys(result.store))
    return (
      send(res, 503, { error: "The hub couldn't save that answer; nothing changed. Try again." }),
      true
    );
  log(body?.outcome === "decline" ? "machine key declined" : "machine key allowed", {
    environmentId,
  });
  statusChanged();
  send(res, 200, { ok: true });
  return true;
}

/** A chat's write to the Accountability list: its body and the chat it came from, or why not. */
async function accountabilityWrite(req, where) {
  const refused = chatTrustError(req, where);
  if (refused) return { refused };
  const sender = senderOf(req.headers);
  const body = withSender(await readJsonBody(req), sender);
  return {
    body,
    actor: actorOf(body),
    refused: senderError({ sender, body, owner: null, helpers: new Set() }),
  };
}
/** Whether this chat is the auditor Rigo allowed. */
const isAuditor = (chat) =>
  Boolean(chat) &&
  (RULES_ON
    ? hubAuditor(notesDocument()) === chat
    : notesDocument().work?.[chat]?.role === "auditor");

// #80: the Accountability list. GET /fleet/accountability/findings (open + recent closed), POST
// it to file one (the auditor only), POST /findings/<id> to close one (Rigo's page only), GET
// /summary?since= (counts for the Friday review), GET /context?since= (an auditor run's bundle;
// ?reader=auditor also records the run's time, the next run's default since).
async function handleAccountability(pathname, req, res, login) {
  const url = new URL(req.url, "http://hub");
  const since = url.searchParams.get("since");
  if (since && !Number.isFinite(Date.parse(since)))
    return (send(res, 400, { error: "since is an ISO date and time" }), true);
  if (pathname === "/fleet/accountability/findings" && req.method === "GET") {
    const doc = notesDocument();
    const chats = reportedChats();
    const view = findingsView(doc);
    const agentOf = (finding) => {
      const chat = findingChat(doc, finding);
      const place = chat ? chats.get(chat) : null;
      return {
        state: findingState(finding),
        agentChat: chat,
        agentTitle: place?.title ?? null,
        agentEnvironmentId: place?.environmentId ?? null,
      };
    };
    const named = (finding) => ({
      ...finding,
      ...agentOf(finding),
      chatTitle: finding.chat ? (chats.get(finding.chat)?.title ?? null) : null,
      chatEnvironmentId: finding.chat ? (chats.get(finding.chat)?.environmentId ?? null) : null,
    });
    send(res, 200, { open: view.open.map(named), closed: view.closed.map(named) });
    return true;
  }
  if (pathname === "/fleet/accountability/findings" && req.method === "POST") {
    // #86: the auditor files as itself, never as another chat.
    const { body, actor, refused } = await accountabilityWrite(req, "findings");
    if (refused) return (send(res, 403, { error: refused }), true);
    const stamp = auditorStamp(actor, {
      environment: HUB_ENVIRONMENT,
      build: HUB_BUILD,
    });
    const id = NodeCrypto.randomBytes(6).toString("hex");
    const result = await changeProjects(login, (doc, at) =>
      fileFinding(doc, body, {
        at,
        id,
        stamp,
        // #98: the auditor chat Rigo allowed files findings.
        auditorThread: HANDOFFS_ON && RULES_ON ? hubAuditor(doc) : null,
      }),
    );
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  if (pathname === "/fleet/accountability/audit" && req.method === "POST") {
    // #91: the auditor confirms or disputes a plumbing item's agent check (auditor role only).
    const { body, actor: auditor, refused } = await accountabilityWrite(req, "audit");
    if (refused) return (send(res, 403, { error: refused }), true);
    if (!isAuditor(auditor))
      return (
        send(res, 403, {
          error: "Only the auditor confirms or disputes a check (desk.mjs role auditor first).",
        }),
        true
      );
    const stamp = auditorStamp(auditor, { environment: HUB_ENVIRONMENT, build: HUB_BUILD });
    const id = NodeCrypto.randomBytes(6).toString("hex");
    const op = body?.outcome === "dispute" ? "audit-dispute" : "audit-confirm";
    const apply = (doc, at) => {
      const named = body?.chat ?? null;
      const target = auditTarget(doc, {
        chat: HUB_FLAGS.itemsMove && named ? (movedAway(doc, named)?.to ?? named) : named,
        number: body?.item,
      });
      if (target.error) return target;
      const result = auditCheck(doc.workItems[target.threadId], body, {
        at,
        id,
        auditor,
        rules: RULES_ON,
        handoffs: HANDOFFS_ON,
      });
      if (result.error) return result;
      recordActivity(
        result.state,
        activityEntry({ ...body, op }, result, { at, by: "agent", actor: auditor, stamp }),
      );
      doc.workItems[target.threadId] = result.state;
      return { ok: true, chat: target.threadId, item: result.item };
    };
    const preview = apply(structuredClone(notesDocument()), new Date().toISOString());
    if (preview.error) return (send(res, 400, preview), true);
    let outcome = preview;
    await notes.change((doc, at) => {
      outcome = apply(doc, at);
    }, login);
    send(res, outcome.error ? 400 : 200, outcome);
    return true;
  }
  const answer = /^\/fleet\/accountability\/findings\/([\w-]{1,40})\/(reply|recheck)$/.exec(
    pathname,
  );
  if (answer && req.method === "POST") {
    // The agent answers its finding; only the auditor Rigo allowed closes it or sends it back.
    const { body, actor, refused } = await accountabilityWrite(req, "findings");
    if (refused) return (send(res, 403, { error: refused }), true);
    if (answer[2] === "recheck" && !isAuditor(actor))
      return (
        send(res, 403, {
          error:
            "Only the auditor closes a finding or sends it back (desk.mjs role auditor first).",
        }),
        true
      );
    const write = { ...body, finding: answer[1] };
    const result = await changeProjects(login, (doc, at) =>
      answer[2] === "reply"
        ? replyFinding(doc, write, { at, chat: actor && currentChat(doc, actor) })
        : recheckFinding(doc, write, { at, auditor: actor }),
    );
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  const close = /^\/fleet\/accountability\/findings\/([\w-]{1,40})$/.exec(pathname);
  if (close && req.method === "POST") {
    const body = await readJsonBody(req);
    await closeFindingFrom(req, res, { ...body, finding: close[1] }, login);
    return true;
  }
  if (pathname === "/fleet/accountability/auditor" && req.method === "GET" && HANDOFFS_ON) {
    // #98 gap 1: the standing auditor chat Rigo allowed: every re-check and hourly run goes to it.
    const setting = notesDocument().hubSettings?.auditor ?? null;
    const place = setting?.thread ? reportedChats().get(setting.thread) : null;
    send(res, 200, {
      thread: setting?.thread ?? null,
      since: setting?.at ?? null,
      title: place?.title ?? null,
      environmentId: place?.environmentId ?? null,
      machine: place?.machine ?? null,
    });
    return true;
  }
  if (pathname === "/fleet/accountability/summary" && req.method === "GET") {
    const doc = notesDocument();
    const chats = reportedChats();
    send(res, 200, {
      ...findingsSummary(doc, since, chats),
      stillOpen: stillOpen(doc, chats),
    });
    return true;
  }
  if (pathname === "/fleet/accountability/context" && req.method === "GET") {
    const doc = notesDocument();
    const roles = Object.fromEntries(
      Object.entries(doc.work ?? {}).map(([threadId, work]) => [threadId, work?.role ?? null]),
    );
    const context = auditContext(doc, {
      since,
      nowMs: Date.now(),
      chats: reportedChats(),
      roles,
    });
    send(res, 200, {
      ...context,
      hub: { environment: HUB_ENVIRONMENT, build: HUB_BUILD },
      updates: await readUpdates(),
    });
    if (url.searchParams.get("reader") === "auditor")
      await notes.change((current, at) => {
        current.accountability ??= { findings: [] };
        current.accountability.lastRunAt = at;
      }, login);
    return true;
  }
  return false;
}

/** #67: a chat's Work Items log, and the title and machine of each other chat that acted in it. */
function activityWithChats(state, threadId) {
  const activity = activityView(
    state,
    threadId,
    undefined,
    HUB_FLAGS.itemsMove ? (state?.movedFrom ?? []).map((past) => past.threadId) : [],
  );
  const places = reportedChats();
  const chats = {};
  for (const entry of activity)
    if (entry.kind === "helper" && !(entry.actor in chats)) {
      const place = places.get(entry.actor);
      chats[entry.actor] = {
        title: place?.title ?? null,
        environmentId: place?.environmentId ?? null,
      };
    }
  return { activity, activityChats: chats };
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
  for (const report of reportsNow())
    for (const thread of report.threads) if (thread?.id) threads.set(thread.id, thread);
  return threads;
}

/**
 * #98 gap 7: each chat's Work Items with its repo filled in from the hub's own records when the
 * items never saved one (Agent asks moved by #95 from a chat no machine reports), so a Needs you
 * row names its repo instead of "#0". Off with the flag.
 */
function namedWorkItems(doc) {
  if (!HANDOFFS_ON) return doc.workItems;
  const named = {};
  for (const [threadId, state] of Object.entries(doc.workItems ?? {}))
    named[threadId] =
      state && !state.app && !state.record
        ? { ...state, app: chatAppFor(doc, threadId) ?? state.app ?? null }
        : state;
  return named;
}

/**
 * POST /fleet/preview/copy-chat { threadId }: a preview hub copies one chat's Work Items from the
 * live hub it mirrors, read-only, so a review about a chat on another machine can be shown.
 */
async function handlePreviewCopy(req, res, login) {
  if (req.method !== "POST") return send(res, 405, { error: "POST { threadId }" });
  if (HUB_ENVIRONMENT !== "preview" || !MIRROR_CHATS_FROM)
    return send(res, 404, { error: "Only a preview hub copies a chat from the live hub." });
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return send(res, 400, { error: "a JSON body is needed: { threadId }" });
  }
  const threadId = body?.threadId;
  if (!isThreadId(threadId)) return send(res, 400, { error: "threadId names the chat to copy." });
  let answer;
  try {
    const got = await fetch(
      `${MIRROR_CHATS_FROM}/fleet/store-export?chat=${encodeURIComponent(threadId)}`,
      { signal: AbortSignal.timeout(60_000) },
    );
    if (!got.ok) throw new Error(`answered ${got.status}`);
    answer = await got.json();
  } catch (error) {
    return send(res, 502, {
      error: `The live hub didn't answer: ${String(error.message ?? error)}`,
    });
  }
  const slice = chatSlice(answer, threadId);
  if (!slice) return send(res, 404, { error: "The live hub has no Work Items for that chat." });
  await notes.change(
    (doc, at) => putCopy(doc, threadId, slice, { from: MIRROR_CHATS_FROM, at }),
    login,
  );
  statusChanged();
  return send(res, 200, { threadId, items: slice.workItems.items?.length ?? 0, readOnly: true });
}

/** Thread id → { environmentId, title, machine }: the machines' reports, then repo-page records. */
function reportedChats() {
  return chatPlaces(chatReports.values(), recordList(notesDocument()));
}

// Repo pages and tickets: pages /fleet/repos and /fleet/project?app=<app>; data GET /fleet/home,
// /fleet/projects, /fleet/tickets; GET|POST /fleet/projects/<app>[/backlog|/tickets|/chats[/<id>]].
async function handleProjects(pathname, req, res, login) {
  if (pathname === "/fleet/items-move") return (await handleItemsMove(req, res, login), true);
  if (pathname.startsWith("/fleet/workpages/images")) return handlePageImages(pathname, req, res);
  if (pathname.startsWith("/fleet/workitems/")) return handleWorkItems(pathname, req, res, login);
  if (pathname === "/fleet/preview/copy-chat")
    return (await handlePreviewCopy(req, res, login), true);
  if (pathname.startsWith("/fleet/work/")) return handleWorkAction(pathname, req, res, login);
  if (pathname.startsWith("/fleet/accountability/"))
    return handleAccountability(pathname, req, res, login);
  if (pathname === "/fleet/machine-keys" || pathname.startsWith("/fleet/machine-keys/"))
    return handleMachineKeys(pathname, req, res);
  if (pathname.startsWith("/fleet/release/")) return handleReleaseBatch(pathname, req, res);
  // #99 compat (2026-12-10): older T3 builds read GET and snooze rows by POST /fleet/phone-now.
  // Same builder and store as /fleet/needs and /fleet/snooze. Remove one batch after #99 ships.
  if (pathname === "/fleet/phone-now" && req.method === "GET") {
    const view = needsBody();
    send(res, 200, { ...view, needs: view.needs.filter((need) => need.question === undefined) });
    return true;
  }
  if (pathname === "/fleet/phone-now" && req.method === "POST") {
    const body = (await readJsonBody(req)) ?? {};
    if (snoozeRefused(req, body, res)) return true;
    const result = await changeProjects(login, (doc, at) => snoozeRow(doc, body, at));
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  if (pathname === "/fleet/needs" && req.method === "GET")
    return (send(res, 200, needsBody()), true);
  // Entry history: Rigo's feedback per agent over the last `days` (7), for the weekly review.
  if (pathname === "/fleet/feedback" && req.method === "GET") {
    const days = Math.min(
      Math.max(Number(new URL(req.url, "http://hub").searchParams.get("days")) || 7, 1),
      92,
    );
    const doc = notesDocument();
    const apps = projectAppsNow();
    return (
      send(res, 200, {
        days,
        agents: feedbackCounts(namedWorkItems(doc), Date.now() - days * 86_400_000, {
          appOf: (threadId, state) => chatAppFor(doc, threadId) ?? itemsApp(state, apps),
          agentOf: (state) => agentName(state),
        }),
      }),
      true
    );
  }
  if (pathname === "/fleet/snooze" && req.method === "POST")
    return (await snoozeFrom(req, res, login), true);
  // #8: "Remind me at my computer": save or clear one reminder ({ key, clear: true }).
  if (pathname === "/fleet/reminders" && req.method === "POST") {
    const body = JSON.parse((await readBody(req, 8 * 1024)) || "{}");
    const result = await changeProjects(login, (doc, at) => changeReminder(doc, body, at));
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  const asksMatch = /^\/fleet\/asks\/([\w:.%-]{1,300})$/.exec(pathname);
  if (asksMatch && req.method === "GET") {
    // #6: what this chat has in Rigo's court, for its agent's end-of-turn hook.
    const doc = notesDocument();
    const asked = decodeURIComponent(asksMatch[1]);
    const threadId = currentChat(doc, asked);
    // The items moved: what waits on Rigo is the new chat's to keep up, not this one's.
    if (HUB_FLAGS.itemsMove && movedAway(doc, asked))
      return (
        send(res, 200, { threadId, asks: [], rigoSpokeAt: null, waiting: [], cards: [] }), true
      );
    const reminded = doc.asksReminded?.[threadId] ?? {};
    const thread = reportedThreads().get(threadId);
    const popupAt = Date.parse(doc.workItems?.[threadId]?.popupAt ?? "") || 0;
    const spoke = Math.max(rigoSpokeAt(thread) ?? 0, popupAt) || null;
    const parent = helperParent(thread, doc?.work?.[threadId]);
    send(res, 200, {
      threadId,
      // #76: when each ask was last reminded, and when Rigo last wrote in the chat, so the
      // end-of-turn check reminds once per ask per Rigo message.
      asks: chatAsks(doc, ticketList(doc), threadId).map((ask) => ({
        ...ask,
        remindedAt: reminded[ask.key] ?? null,
      })),
      rigoSpokeAt: spoke === null ? null : new Date(spoke).toISOString(),
      waiting: waitingItemNumbers(doc?.workItems?.[threadId]),
      // Items with a test card waiting on Rigo, and the dev thread a helper reports to.
      cards: untestedCardItems(doc?.workItems?.[threadId]),
      ...(parent ? { parent } : {}),
      // Each thing filed for Rigo from this chat, so the check matches a reply line by line.
      filed: filedForRigo(doc?.workItems?.[threadId], Date.now()),
      // Ask for a Next line, and whether a helper or release backs one that names work under way.
      nextLine: {
        on: true,
        backed: nextBacked({
          helpers: helpersOf({
            threadId,
            state: doc.workItems?.[threadId],
            work: doc.work,
            threads: threadIndex(reportsNow(), Date.now()),
          }),
          deploys: doc.workItems?.[threadId]?.deploys ?? [],
          building: buildsMilestone(doc.workItems?.[threadId]?.items),
        }),
      },
      // #98 gap 8: release batches already on Rigo's list for his Approve; a reply line about
      // one isn't an unfiled question.
      ...(HANDOFFS_ON
        ? {
            batches: (doc?.workItems?.[threadId]?.batches ?? [])
              .filter((batch) => batch.status === "proposed")
              .map((batch) => batch.number),
          }
        : {}),
    });
    return true;
  }
  const remindedMatch = /^\/fleet\/asks\/([\w:.%-]{1,300})\/reminded$/.exec(pathname);
  if (remindedMatch && req.method === "POST") {
    // #76: the end-of-turn check reminded the agent of these asks.
    const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}");
    const keys = Array.isArray(body?.keys)
      ? body.keys.filter((key) => typeof key === "string").slice(0, 100)
      : [];
    await notes.change((doc, at) => {
      const threadId = currentChat(doc, decodeURIComponent(remindedMatch[1]));
      doc.asksReminded ??= {};
      doc.asksReminded[threadId] = stampReminded(
        doc.asksReminded[threadId],
        keys,
        chatAsks(doc, ticketList(doc), threadId).map((ask) => ask.key),
        at,
      );
    }, login);
    send(res, 200, { ok: true });
    return true;
  }
  if (pathname === "/fleet/hub-load" && req.method === "GET")
    return (send(res, 200, { ...hubLoad.view(), memory: hubMemory.view() }), true);
  if (pathname === "/fleet/how-it-works" && req.method === "GET") {
    // #66: what the system says about a chat, so Rigo can check it without asking the agent.
    const doc = notesDocument();
    const asked = new URL(req.url, "http://hub").searchParams.get("chat");
    const reports = reportsNow();
    if (!asked) {
      send(res, 200, {
        chats: howItWorksIndex({
          workItems: doc.workItems,
          work: doc.work,
          reports,
          nowMs: Date.now(),
          modeOf: chatMode,
        }).map((chat) => ({
          ...chat,
          title: chat.title ?? reportedChats().get(chat.threadId)?.title ?? null,
        })),
      });
      return true;
    }
    if (!/^[\w:.%-]{1,300}$/.test(asked))
      return (send(res, 400, { error: "chat is a thread id" }), true);
    const threadId = currentChat(doc, asked);
    const view = howItWorks({
      threadId,
      state: doc.workItems?.[threadId],
      work: doc.work,
      reports,
      nowMs: Date.now(),
      modeAsk: MODE_ASK,
      modeOf: chatMode,
      roleNames: ROLE_NAMES,
    });
    view.chat.title ??= reportedChats().get(threadId)?.title ?? null;
    send(res, 200, { ...view, ...(threadId !== asked ? { movedFrom: asked } : {}) });
    return true;
  }
  if (pathname === "/fleet/items-home" && req.method === "GET") {
    const doc = notesDocument();
    const now = Date.now();
    // Who works for each chat comes with it (the side panel's agent cards), capped per chat.
    const crew = {
      threads: threadIndex(reportsNow(), now),
      work: doc.work,
      auditor: hubAuditor(doc),
    };
    send(
      res,
      200,
      itemsHome(doc.workItems, reportedChats(), now, crew, {
        clean: true,
        apps: projectAppsNow(),
      }),
    );
    return true;
  }
  // The caller's pinned chats (the sidebar's Pinned view), shared by phone and computer.
  if (pathname === "/fleet/pins" && req.method === "GET")
    return (send(res, 200, { pins: pinsOf(notesDocument(), login) }), true);
  if (pathname === "/fleet/pins" && req.method === "POST") {
    const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}");
    // A person's own list: a chat (an agent) never writes it.
    if (senderOf(req.headers))
      return (send(res, 403, { error: "Only a person pins chats." }), true);
    const result = await changeProjects(login, (doc, at) => changePins(doc, login, body, at));
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  // Rigo's order of the repos: only his signed-in hub page saves it.
  if (pathname === "/fleet/repo-order" && req.method === "POST") {
    if (!rigoFrom(req))
      return (send(res, 403, { error: "Only Rigo orders the repos, signed in on the hub." }), true);
    const body = await readJsonBody(req);
    const result = await changeProjects(login, (doc, at) => setRepoOrder(doc, body, at));
    send(res, result?.error ? 400 : 200, result);
    return true;
  }
  if (pathname === "/fleet/sidebar" && req.method === "GET") {
    send(res, 200, sidebarView(notesDocument(), workStatus().chats, { clean: true }));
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
    const doc = notesDocument();
    const projects = projectList(doc);
    const compare = repoCompare(savedRepoOrder(doc));
    projects.sort((a, b) => compare(a.app, b.app));
    send(res, 200, { projects });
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
    const order = savedRepoOrder(notesDocument());
    const compare = repoCompare(order);
    home.repos.sort((a, b) => compare(a.app, b.app));
    home.ordered = order.length > 0;
    send(res, 200, home);
    return true;
  }
  // Agent records (records.mjs): GET /fleet/records[?app=]; GET|POST /fleet/records/<app>/<mode>.
  if (pathname === "/fleet/records" && req.method === "GET") {
    const app = new URL(req.url ?? "", "http://hub").searchParams.get("app");
    send(res, 200, { records: recordList(notesDocument(), app).map(recordWithChat) });
    return true;
  }
  // An agent's short title of what it is working on. POST { title } (empty clears); Rigo's
  // page or any chat may set it, and the record keeps who did and when.
  const titleMatch = pathname.match(/^\/fleet\/records\/([^/]+)\/([a-z]+)\/title$/);
  if (titleMatch) {
    if (req.method !== "POST")
      return (send(res, 405, { error: "method-not-allowed" }, { allow: "POST" }), true);
    const app = decodeURIComponent(titleMatch[1]);
    const mode = titleMatch[2];
    const body = JSON.parse((await readBody(req, 4 * 1024)) || "{}");
    const by = senderOf(req.headers) ?? "rigo";
    const result = await changeProjects(login, (doc, at) =>
      setRecordTitle(doc, app, mode, body?.title ?? null, by, at),
    );
    if (result?.error) return (send(res, 400, result), true);
    statusChanged();
    send(res, 200, { title: result.record.title });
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
    // With items in it, a record's chat changes only through the checked move (items move).
    const held = getRecord(notesDocument(), app, mode)?.chat?.threadId ?? null;
    const named = typeof body?.chat === "string" ? body.chat : (body?.chat?.threadId ?? null);
    if (
      HUB_FLAGS.itemsMove &&
      body?.chat !== undefined &&
      held &&
      named !== held &&
      notesDocument().workItems?.[held]
    )
      return (
        send(res, 409, {
          error: `Chat ${held} has this record's Work Items. Move them from that chat: desk.mjs items move <new chat's thread id>.`,
        }),
        true
      );
    const result = await changeProjects(login, (doc, at) => updateRecord(doc, app, mode, body, at));
    if (result?.error) return (send(res, 400, result), true);
    if (result.moved) log("record moved its chat", { record: result.record.id, ...result.moved });
    statusChanged();
    send(res, 200, { ...result, record: recordWithChat(result.record) });
    return true;
  }
  // A chat's agent type on this repo: POST { role: frontend|developer|maintenance|support|project|monitoring|null }.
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
    const moved =
      HUB_FLAGS.itemsMove && role !== null && !rigoFrom(req)
        ? movedAway(notesDocument(), threadId)
        : null;
    if (moved) return (send(res, 403, { error: movedRoleError(moved) }), true);
    const result = await changeProjects(login, (doc, at) =>
      setAgentRole(doc, app, threadId, role, at, body?.feature ?? null),
    );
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
    const result = await changeProjects(login, (doc, at) =>
      reconcileChat(doc, threadId, body?.note, at),
    );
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
      ? body?.state === "you"
        ? (doc, at) => ticketOnYou(doc, itemId, body, at, newId, { hubFlags: HUB_FLAGS })
        : (doc, at) => updateTicket(doc, itemId, body, at, newId)
      : (doc, at) => addTicket(doc, { ...body, app }, at, newId),
  };
  const result = await changeProjects(login, changes[list ?? "page"]);
  if (result?.error) {
    send(res, /^no such/.test(result.error) ? 404 : 400, result);
    return true;
  }
  send(res, 200, { ...result, page: pageOf(app) });
  return true;
}

const server = NodeHttp.createServer(async (req, res) => {
  if (!hubRestart.enter(req, res)) return;
  try {
    const login = callerLogin(req);
    const { pathname } = new URL(req.url, "http://hub");
    if (pathname !== "/fleet/events") {
      const started = performance.now();
      res.once("finish", () =>
        hubLoad.call(routeName(req.method, pathname), performance.now() - started),
      );
    }
    const owner = login !== null && OWNERS.has(login);
    const guest = login !== null && GUESTS.has(login);
    if (etagRead(req.method, pathname)) {
      res.etagOn = true;
      res.etagMatch = req.headers["if-none-match"] ?? null;
    }
    if (!owner && !(guest && isGuestPath(pathname))) {
      log("refused", { login, path: req.url });
      send(res, 403, "This hub only answers its owner's Tailscale login.");
      return;
    }
    if (await handleArtifacts(pathname, req, res, login, owner)) return;
    if (owner && (await handleSignIn(pathname, req, res))) return;
    if (owner && (await handleChatArtifacts(pathname, req, res, login))) return;
    if (owner && (await handleMyNotes(pathname, req, res))) return;
    const retired =
      req.method === "GET" && retiredPageForward(pathname, new URL(req.url, "http://hub").search);
    if (retired) {
      res.writeHead(302, { location: retired, "cache-control": "no-store" });
      res.end();
      return;
    }
    if (pathname.startsWith("/fleet/push/") && owner && (await handlePush(pathname, req, res)))
      return;
    if (
      (pathname === "/fleet/changes" ||
        pathname === "/fleet/store-check" ||
        pathname === "/fleet/store-export") &&
      req.method === "GET"
    ) {
      await handleStore(pathname, req, res);
      return;
    }
    if (pathname === "/fleet/summary" && owner && req.method === "GET") {
      await handleSummary(req, res);
      return;
    }
    if (pathname === "/fleet/history" && owner && (req.method === "GET" || req.method === "POST")) {
      await handleHistory(req, res);
      return;
    }
    if (pathname === "/fleet/store-resolve" && req.method === "POST" && owner) {
      await handleStore(pathname, req, res);
      return;
    }
    if (
      (pathname === "/fleet/measures" ||
        pathname === "/fleet/status" ||
        pathname === "/fleet/chats" ||
        pathname === "/fleet/spoke" ||
        pathname.startsWith("/fleet/wake")) &&
      (await handleDesk(pathname, req, res))
    )
      return;
    if (
      (PAGES[pathname] ||
        pathname === "/fleet/nav" ||
        pathname === "/fleet/sidebar" ||
        pathname === "/fleet/pins" ||
        pathname === "/fleet/repo-order" ||
        pathname === "/fleet/needs" ||
        pathname === "/fleet/feedback" ||
        pathname === "/fleet/phone-now" ||
        pathname === "/fleet/snooze" ||
        pathname === "/fleet/reminders" ||
        pathname === "/fleet/items-home" ||
        pathname === "/fleet/items-move" ||
        pathname === "/fleet/how-it-works" ||
        pathname === "/fleet/hub-load" ||
        pathname.startsWith("/fleet/asks/") ||
        pathname === "/fleet/ping" ||
        pathname.startsWith("/fleet/workpages/images") ||
        pathname.startsWith("/fleet/workitems/") ||
        pathname === "/fleet/preview/copy-chat" ||
        pathname.startsWith("/fleet/work/") ||
        pathname.startsWith("/fleet/accountability") ||
        pathname.startsWith("/fleet/machine-keys") ||
        pathname.startsWith("/fleet/release/") ||
        pathname === "/fleet/home" ||
        pathname === "/fleet/tickets" ||
        pathname.startsWith("/fleet/projects") ||
        pathname.startsWith("/fleet/records")) &&
      (await handleProjects(pathname, req, res, login))
    )
      return;
    if (pathname.startsWith("/fleet/files/") && (await handleOldFiles(pathname, req, res))) return;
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
      send(res, 200, {
        login,
        owner,
        environment: HUB_ENVIRONMENT,
        build: HUB_BUILD,
        signedIn: rigoSignedIn(req),
        // A test card's check and picture are kept, on a replaced card too (desk.mjs asks first).
        cardChecks: true,
        hubFlags: HUB_FLAGS,
      });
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
const sqliteNotes = openNotesDb(NodePath.join(DATA_ROOT, "hub.sqlite"));
if (sqliteNotes.importOnce(await readDocument("desknotes")))
  log("desknotes imported into hub.sqlite");
// One rolling Next release, one press, one number (nextRelease.mjs). The moment it first
// ran is kept once: what passed before it never turns into a ready release.
if (!sqliteNotes.mark("rolling-since"))
  sqliteNotes.setMark("rolling-since", new Date().toISOString());
setRollingSince(sqliteNotes.mark("rolling-since"));
// Which store holds the notes (hubStore.mjs): HUB_STORE=sqlite|shadow|pg; unset, shadow when
// HUB_DATABASE_URL is set and SQLite when it isn't; always SQLite on a preview. Postgres's settings are parsed here, once, and a bad one stops the start.
const STORE_MODE = storeMode({
  environment: HUB_ENVIRONMENT,
  store: process.env.HUB_STORE,
  databaseUrl: process.env.HUB_DATABASE_URL,
});
// Loaded only when Postgres is used, so a SQLite hub runs without its npm packages.
const pgStore = STORE_MODE === "sqlite" ? null : await import("./pgStore.mjs");
if (pgStore) pgStore.storeEnv(process.env);
let historyPool = null;
notes = await openHubStore({
  mode: STORE_MODE,
  sqlite: sqliteNotes,
  log,
  isUnreachable: (error) =>
    error?.code === "HUB_DB_UNREACHABLE" || Boolean(pgStore?.isUnreachable(error)),
  openPg: pgStore
    ? async () => {
        const pool = await pgStore.createPool(process.env);
        // An idle connection dropped by the server must not take the hub down.
        pool.on("error", (error) => log("hub database pool error", { error: String(error) }));
        try {
          const store = await pgStore.openPgStore({ pool, log });
          const { storeCheck } = await import("./storeCheck.mjs");
          historyPool = pool;
          return {
            store,
            check: (record) => storeCheck({ pool, sqliteDocument: record.document }),
            ping: () => pool.query("SELECT 1"),
            close: () => pool.end(),
          };
        } catch (error) {
          await pool.end().catch(() => {});
          throw error;
        }
      }
    : undefined,
});
log("notes store", { mode: STORE_MODE });
history = historyStore(
  STORE_MODE === "sqlite"
    ? await sqliteHistory(NodePath.join(DATA_ROOT, "history.sqlite"))
    : postgresHistory(() => historyPool),
);
// Living docs (docStore.mjs): in the hub's database, or on a preview in its own PGlite in its data
// folder (never the real database). The doc files moved in once and stay as they were, the store
// the hub falls back to when there's no database.
const docStore = await import("./docStore.mjs");
try {
  const db =
    HUB_ENVIRONMENT === "preview"
      ? docStore.pgliteDb(
          await docStore.openPglite({
            dataDir: NodePath.join(DATA_ROOT, "docs-pglite"),
            module: process.env.HUB_PGLITE || undefined,
          }),
        )
      : historyPool
        ? docStore.poolDb(historyPool)
        : null;
  if (!db) log("living docs stay files: no database");
  else if (!(await docStore.docTablesThere(db)))
    log("living docs stay files: the doc tables aren't there (migrate.mjs up)");
  else {
    await docStore.importDocFiles({ dir: ARTIFACT_DIR, db, log });
    const store = docStore.pgDocStore({ db });
    await store.load();
    docs = store;
    log("living docs store", { docs: store.ids.size });
  }
} catch (error) {
  log("living docs stay files: the database didn't open", { error: String(error) });
}
const collector = historyCollector({
  store: history,
  chats: () => notesDocument().workItems ?? {},
  log,
});
notes.onChange((saved) => collector.changed(saved.changed));
if (HUB_FLAGS.ticketSettles) {
  const changeNotes = notes.change;
  notes.change = (edit, by) =>
    changeNotes((doc, at) => {
      edit(doc, at);
      settleTickets(doc, at);
    }, by);
}
if (STORE_MODE === "pg")
  // A background save refused while the database is out of reach (503) is logged, not fatal;
  // anything else still stops the hub as before.
  process.on("unhandledRejection", (error) => {
    if (error?.status !== 503) throw error;
    log("background save refused: read-only", { error: String(error.message) });
  });
/** A start-up tidy: skipped (and logged) while the hub is read-only, so the hub still starts. */
const tidyAtStart = (what, edit) =>
  Promise.resolve()
    .then(() => notes.change(edit, "hub"))
    .then(
      () => true,
      (error) => {
        if (error?.status !== 503) throw error;
        log("start-up tidy skipped: read-only", { what });
        return false;
      },
    );
// Items whose checks were settled under an older status rule get the current one at start, so an
// item whose newest checks all passed reads Done instead of sitting at Agent working.
if (resettleAll(structuredClone(notesDocument().workItems ?? {})) > 0) {
  let resettled = 0;
  if (
    await tidyAtStart("resettle", (doc) => {
      resettled = resettleAll(doc.workItems);
    })
  )
    log("work items resettled", { resettled });
}
// items that passed and went live before the hub closed them itself get closed now.
if (doneAllLive(structuredClone(notesDocument().workItems ?? {}), "") > 0) {
  let closed = 0;
  if (
    await tidyAtStart("done when live", (doc) => {
      closed = doneAllLive(doc.workItems, new Date().toISOString());
    })
  )
    log("passed, live items moved to Done", { closed });
}
// Items Rigo already passed or closed by his answer, before the hub acted on one, close now.
if (closeAllAnswered(structuredClone(notesDocument().workItems ?? {}), "") > 0) {
  let closed = 0;
  if (
    await tidyAtStart("closed by his answer", (doc) => {
      closed = closeAllAnswered(doc.workItems, new Date().toISOString());
    })
  )
    log("items Rigo's answers closed", { closed });
}
if (
  HUB_FLAGS.ticketSettles &&
  settleTickets(structuredClone(notesDocument()), new Date().toISOString()) > 0 &&
  // The save itself settles them.
  (await tidyAtStart("answered tickets", () => {}))
)
  log("answered tickets went back to their agents");
// #95: decide cards still open and chats' "waiting on you" lines move to Agent asks, once.
{
  const moved = moveRetiredAsks(structuredClone(notesDocument()), new Date().toISOString());
  if (moved.decisions + moved.waiting > 0) {
    let done = null;
    if (
      await tidyAtStart("retired asks", (doc, at) => {
        done = moveRetiredAsks(doc, at);
      })
    )
      log("retired asks moved to Agent asks", done);
  }
}
// Agent records (contract step 1): existing role assignments become records once, then Rigo's
// decided records apply once each. Previewed on a copy, so a bad seed never half-saves.
{
  const preview = structuredClone(notesDocument());
  const made = migrateRecords(preview, new Date().toISOString());
  const seeded = applySeeds(preview, RECORD_SEEDS, new Date().toISOString());
  if (seeded.error) log("record seed refused", { error: seeded.error });
  else if (made > 0 || seeded.applied.length > 0) {
    if (
      await tidyAtStart("agent records", (doc, at) => {
        migrateRecords(doc, at);
        applySeeds(doc, RECORD_SEEDS, at);
      })
    )
      log("agent records ready", { made, seeded: seeded.applied });
  }
}
// desknotes.json stays a copy of the latest notes (a few seconds behind), so an older hub release
// still starts with today's notes if this one is rolled back.
let mirror = null;
notes.onChange((saved) => {
  log("desknotes saved", { version: saved.version, updatedAt: saved.updatedAt });
  broadcast("desknotes", { version: saved.version });
  // One "changes" event per changed entry (the feed's shape); a big save sends a resync.
  if (saved.changed) {
    if (saved.changed.length > 50)
      broadcast("changes", { resource: "all", op: "resync", rev: saved.version });
    else
      for (const change of saved.changed) {
        let app = null;
        try {
          app = change.value ? (JSON.parse(change.value)?.app ?? null) : null;
        } catch {
          app = null;
        }
        broadcast(
          "changes",
          feedEvent({
            version: saved.version,
            section: change.section,
            key: change.key,
            removed: change.value === null,
            app: typeof app === "string" ? app : null,
          }),
        );
      }
  }
  statusChanged({ cause: "save", rev: saved.version });
  // One copy a minute at most (the 2.9 MB file was rewritten every few seconds).
  if (mirror) return;
  mirror = setTimeout(() => {
    mirror = null;
    const file = documentFile("desknotes");
    const tmp = `${file}.${process.pid}.tmp`;
    NodeFSP.writeFile(tmp, JSON.stringify(notes.read()), { mode: 0o600 })
      .then(() => NodeFSP.rename(tmp, file))
      .catch((error) => log("desknotes mirror failed", { error: String(error) }));
  }, 60_000);
});
// Superseded changes are only needed to merge in-flight saves (an older base conflicts and is
// retried): pruned hourly so the log (full copies of each chat's Work Items, GBs a day) stops
// growing. Two days kept; one hour with smallerDataFile on.
const CHANGE_KEEP_MS = HUB_FLAGS.smallerDataFile ? 60 * 60 * 1000 : 2 * 24 * 60 * 60 * 1000;
// Nightly: drop old superseded changes and keep 14 days of database copies in data/backups.
// With smallerDataFile on, each copy is a compacted one (VACUUM INTO, dbCopy.mjs) taken in a child
// process so the hub keeps answering, and older copies go early while the disk is under 25% free.
const BACKUP_DIR = NodePath.join(DATA_ROOT, "backups");
const compactBackup = (target) =>
  new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      process.execPath,
      [
        NodeURL.fileURLToPath(new URL("./dbCopy.mjs", import.meta.url)),
        "copy",
        NodePath.join(DATA_ROOT, "hub.sqlite"),
        target,
      ],
      { timeout: 30 * 60 * 1000 },
      (error, stdout, stderr) =>
        error ? reject(new Error(String(stderr).trim() || String(error))) : resolve(stdout),
    );
  });
async function nightly() {
  try {
    // Also a minute after start, so a deploy turning smallerDataFile on prunes right away.
    if (HUB_FLAGS.smallerDataFile) notes.prune(Date.now(), CHANGE_KEEP_MS);
    else notes.prune();
    await NodeFSP.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const target = NodePath.join(BACKUP_DIR, `hub-${new Date().toISOString().slice(0, 10)}.sqlite`);
    if (HUB_FLAGS.smallerDataFile) {
      const result = JSON.parse(await compactBackup(target));
      log("nightly backup", { bytes: result.after, ms: result.ms });
    } else {
      await notes.backup(target);
    }
    const kept = (await NodeFSP.readdir(BACKUP_DIR))
      .filter((name) => name.startsWith("hub-") && name.endsWith(".sqlite"))
      .sort();
    const drop = HUB_FLAGS.smallerDataFile
      ? backupsToDrop(
          await Promise.all(
            kept.map(async (name) => ({
              name,
              bytes: (await NodeFSP.stat(NodePath.join(BACKUP_DIR, name))).size,
            })),
          ),
          await NodeFSP.statfs(BACKUP_DIR).then((disk) => ({
            free: disk.bavail * disk.bsize,
            total: disk.blocks * disk.bsize,
          })),
        )
      : kept.slice(0, Math.max(0, kept.length - 14));
    for (const name of drop) {
      await NodeFSP.rm(NodePath.join(BACKUP_DIR, name), { force: true });
    }
    if (drop.length > 0)
      log("old backups removed", { removed: drop.length, kept: kept.length - drop.length });
  } catch (error) {
    log("nightly backup failed", { error: String(error) });
  }
  await nightlyExport().catch((error) =>
    log("nightly notes export failed", { error: String(error) }),
  );
}
/**
 * The composed notes, gzipped, as data/backups/notes-<date>.json.gz, 14 kept. Restorable
 * into SQLite (importOnce) or into Postgres by a fresh backfill, with no database client installed.
 */
async function nightlyExport() {
  await NodeFSP.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const target = NodePath.join(
    BACKUP_DIR,
    `notes-${new Date().toISOString().slice(0, 10)}.json.gz`,
  );
  const zipped = await NodeUtil.promisify(NodeZlib.gzip)(JSON.stringify(notes.read()));
  await NodeFSP.writeFile(`${target}.tmp`, zipped, { mode: 0o600 });
  await NodeFSP.rename(`${target}.tmp`, target);
  const exports = (await NodeFSP.readdir(BACKUP_DIR))
    .filter((name) => name.startsWith("notes-") && name.endsWith(".json.gz"))
    .sort();
  for (const name of exports.slice(0, Math.max(0, exports.length - 14)))
    await NodeFSP.rm(NodePath.join(BACKUP_DIR, name), { force: true });
  log("nightly notes export", { bytes: zipped.length });
}
setTimeout(() => void nightly(), 60_000);
// Shadow/pg: Postgres against SQLite every hour (also GET /fleet/store-check).
if (STORE_MODE !== "sqlite")
  setInterval(
    () => void notes.check().catch((error) => log("store check failed", { error: String(error) })),
    60 * 60 * 1000,
  ).unref();
setInterval(
  () => {
    try {
      const dropped = notes.prune(Date.now(), CHANGE_KEEP_MS);
      if (dropped > 0) log("old note changes pruned", { dropped });
    } catch (error) {
      log("note change prune failed", { error: String(error) });
    }
  },
  60 * 60 * 1000,
).unref();
// The hub's CPU share every 30 s, for the overload alert and /fleet/hub-load.
let usage = process.cpuUsage();
let sampled = performance.now();
setInterval(() => {
  const now = performance.now();
  const spent = process.cpuUsage(usage);
  hubLoad.cpu((spent.user + spent.system) / 1000 / Math.max(1, now - sampled));
  usage = process.cpuUsage();
  sampled = now;
}, 30_000).unref();
// The hub's memory: sampled every 15 s, logged every 10 minutes, so an incident has a history.
new NodePerfHooks.PerformanceObserver((list) => {
  const major = NodePerfHooks.constants.NODE_PERFORMANCE_GC_MAJOR;
  if (list.getEntries().some((entry) => entry.detail?.kind === major))
    hubMemory.collected(process.memoryUsage().heapUsed);
}).observe({ entryTypes: ["gc"] });
const memoryLog = () => {
  const { heapUsed, rss, external } = process.memoryUsage();
  const { used, limit } = hubMemory.view();
  const mb = (bytes) => Math.round(bytes / 1024 / 1024);
  return {
    inUseMb: mb(used),
    heapMb: mb(heapUsed),
    limitMb: mb(limit),
    rssMb: mb(rss),
    externalMb: mb(external),
    streams: listeners.size,
  };
};
let memorySamples = 0;
setInterval(() => {
  const full = hubMemory.sample(process.memoryUsage().heapUsed);
  if (memorySamples++ % 40 === 0) log("hub memory", memoryLog());
  if (!full) return;
  // Running out aborts the process mid-save, and the host's crash reporter then reads all of its
  // memory (35 minutes on 17 Dec 2026). Leaving first lets systemd start it again in seconds.
  log("hub memory full: restarting", memoryLog());
  void hubRestart.leave();
}, 15_000).unref();
setInterval(() => void nightly(), 24 * 60 * 60 * 1000);
await desk.start();
const connector = createConnector({
  dataRoot: DATA_ROOT,
  owners: OWNERS,
  readSetting,
  // The connector's writes (inbox notes) go through the same queue and version as the Board's.
  changeNotes: async (change) => {
    await notes.change((doc, at) => {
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
NodeHttp.createServer((req, res) => {
  if (hubRestart.enter(req, res)) void connector(req, res);
}).listen(CONNECTOR_PORT, "127.0.0.1", () => {
  log("connector listening", { port: CONNECTOR_PORT });
});
server.listen(PORT, "127.0.0.1", () => {
  log("hub listening", { port: PORT, web: WEB_ROOT, data: DATA_ROOT, owners: [...OWNERS] });
});
