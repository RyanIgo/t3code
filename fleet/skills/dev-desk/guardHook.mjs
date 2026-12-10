#!/usr/bin/env node
// The release guard (#65): a Claude PreToolUse hook on Bash (installed by install-client.sh).
// Blocks releases and `items deploy start` without a release batch Rigo approved, marking an
// item Done, approving a batch, and `git push --force`. classify/guardDecision are pure.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const RELEASE_SCRIPTS = new Map([
  ["deploy-hub.sh", "deploying the hub"],
  ["build-server.sh", "releasing the fleet's server build"],
  ["update-machines.sh", "updating every fleet machine"],
  ["install-client.sh", "running the fleet installer"],
]);
const PREFIXES = new Set(["sudo", "bash", "sh", "exec", "env", "time", "nohup", "command"]);
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

const unquote = (word) => word.replace(/^['"]+|['"]+$/g, "");
// A request to the hub, not a file being read or edited that mentions the op.
const SENDS = /\b(curl|wget|fetch|http|desk\.mjs)\b/;

/** The shell segments of a command line, each as words (a heuristic split, not a full parser). */
export function segments(command) {
  return String(command ?? "")
    .split(/&&|\|\||[;|\n]|\$\(|`/)
    .map((part) => part.trim().split(/\s+/).filter(Boolean).map(unquote))
    .filter((words) => words.length > 0);
}

/** The words from the program on: leading env assignments and wrappers (sudo, bash…) skipped. */
function program(words) {
  let index = 0;
  const env = {};
  while (index < words.length) {
    const word = words[index];
    if (ENV_ASSIGN.test(word)) {
      const [name, ...rest] = word.split("=");
      env[name] = rest.join("=");
    } else if (!PREFIXES.has(word) && !(word.startsWith("-") && index > 0)) break;
    index += 1;
  }
  return { env, words: words.slice(index) };
}

const isForceFlag = (word) =>
  word === "--force" ||
  word.startsWith("--force-with-lease") ||
  word === "--force-if-includes" ||
  /^-[a-zA-Z]*f[a-zA-Z]*$/.test(word);

/**
 * What in `command` needs a rule. Each finding is { rule, what, block } where `block` means
 * blocked whatever the batch state, and otherwise it needs an approved release batch (`batch`
 * when the command names one).
 */
export function classify(command) {
  const findings = [];
  const text = String(command ?? "");
  for (const segment of segments(text)) {
    const { env, words } = program(segment);
    const [first = "", ...rest] = words;
    const base = NodePath.basename(first);
    const flagValue = (name) => {
      const at = rest.indexOf(name);
      return at === -1 ? undefined : rest[at + 1];
    };
    const named = flagValue("--batch") ?? env.T3_RELEASE_BATCH;
    if (base === "git") {
      const push = rest.indexOf("push");
      if (push !== -1) {
        const args = rest.slice(push + 1);
        if (args.some((word) => isForceFlag(word) || /^\+[^\s]/.test(word)))
          findings.push({ rule: "force-push", what: "git push --force", block: true });
        else if (args.some((word) => /(^|:|\/)fleet\/main$/.test(word)))
          findings.push({ rule: "release", what: "pushing fleet/main (the machines' release)" });
      }
      continue;
    }
    if (RELEASE_SCRIPTS.has(base)) {
      const harmless =
        (base === "deploy-hub.sh" &&
          rest.some((w) => w === "--plan" || w === "-h" || w === "--help")) ||
        (base === "update-machines.sh" && rest[0] === "status");
      if (!harmless)
        findings.push({ rule: "release", what: RELEASE_SCRIPTS.get(base), batch: named });
      continue;
    }
    const deskAt = words.findIndex((word) => /(^|\/)desk\.mjs$/.test(word));
    if (deskAt !== -1) {
      const args = words.slice(deskAt + 1);
      if (args[0] === "items" && args[1] === "status" && args[3] === "done")
        findings.push({
          rule: "mark-done",
          what: `marking item ${args[2]} done`,
          block: true,
        });
      if (args[0] === "items" && args[1] === "deploy" && args[2] === "start") {
        const at = args.indexOf("--batch");
        findings.push({
          rule: "release",
          what: "starting a deploy",
          batch: at === -1 ? undefined : args[at + 1],
        });
      }
    }
  }
  if (SENDS.test(text) && /release-(approve|decline)/.test(text))
    findings.push({ rule: "approve", what: "approving or declining a release batch", block: true });
  if (SENDS.test(text) && /\/fleet\/updates\/request\b/.test(text))
    findings.push({ rule: "release", what: "asking every fleet machine to update" });
  return findings;
}

const REASONS = {
  "force-push":
    "Blocked: git push --force is never allowed for agents. Pull (or rebase onto) the remote, then push normally; if the history really must be rewritten, ask Rigo.",
  "mark-done":
    "Blocked: agents never mark a Work Item Done. Stop at test (items status <#n> test) with test cards; Rigo marks Done when his checks pass.",
  approve:
    "Blocked: only Rigo approves or declines a release batch, on the hub's Deploys view. Propose it (items release propose) and tell him it's waiting.",
};

/** The approved release batch this chat can deploy under, from its Work Items (GET view). */
export function batchCleared(view, batchId) {
  const running = (view?.deploys ?? []).find(
    (deploy) => deploy.status === "requested" || deploy.status === "running",
  );
  return (
    (view?.batches ?? []).find(
      (batch) =>
        batch.status === "approved" &&
        (!batchId ||
          batch.id === batchId ||
          String(batch.number) === String(batchId).replace(/^#/, "")) &&
        (!batch.deploy || batch.deploy === running?.id),
    ) ?? null
  );
}

/**
 * The hook's answer: null to let the command run, or the reason it's blocked. `cleared` says
 * whether the needed release batch is approved (undefined: the hub couldn't be asked).
 */
export function guardDecision(findings, cleared) {
  const blocked = findings.find((finding) => finding.block);
  if (blocked) return REASONS[blocked.rule];
  const release = findings.find((finding) => finding.rule === "release");
  if (!release || cleared === true) return null;
  const why =
    cleared === undefined
      ? "the hub couldn't be reached to check for an approved release batch"
      : "this chat has no release batch Rigo approved";
  return `Blocked: ${release.what} needs Rigo's approval, and ${why}. Releases go out in batches: run \`node ~/.claude/skills/dev-desk/desk.mjs items release propose --items <n,n> "<summary>"\`, tell Rigo it's waiting on the Deploys view, and deploy only after he approves (items deploy start, then the script with --batch <id>). A helper never deploys.`;
}

function hubUrl() {
  const configured = process.env.T3_FLEET_HUB_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  try {
    return NodeFS.readFileSync(
      NodePath.join(NodeOS.homedir(), ".config", "t3-fleet", "hub-url"),
      "utf8",
    )
      .trim()
      .replace(/\/+$/, "");
  } catch {
    return "";
  }
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

/** Whether the release the command needs is cleared: true, false, or undefined (hub unreachable). */
async function lookUp(finding) {
  const hub = hubUrl();
  if (!hub) return undefined;
  try {
    if (finding.batch && /^[\w-]{6,}$/.test(finding.batch) && !/^\d+$/.test(finding.batch)) {
      const answer = await getJson(
        `${hub}/fleet/release/batches/${encodeURIComponent(finding.batch)}`,
      );
      if (answer.status === 200 && answer.body?.ok) return true;
      if (answer.status !== 403) return undefined;
    }
    const chat = process.env.T3CODE_THREAD_ID;
    if (!chat) return false;
    const answer = await getJson(`${hub}/fleet/workitems/${encodeURIComponent(chat)}`);
    if (answer.status !== 200) return undefined;
    return batchCleared(answer.body, finding.batch) !== null;
  } catch {
    return undefined;
  }
}

async function main() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  let event;
  try {
    event = JSON.parse(input);
  } catch {
    return;
  }
  if (event?.tool_name !== "Bash") return;
  const findings = classify(event.tool_input?.command);
  if (findings.length === 0) return;
  const release = findings.find((finding) => finding.rule === "release");
  const cleared =
    findings.some((finding) => finding.block) || !release ? false : await lookUp(release);
  const reason = guardDecision(findings, cleared);
  if (!reason) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    }),
  );
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href)
  await main();
