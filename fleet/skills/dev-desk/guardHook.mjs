#!/usr/bin/env node
// The release guard (#65, #68): a Claude PreToolUse hook on Bash (installed by install-client.sh).
// Blocks releases (fleet scripts, `items deploy start`, `gh pr merge`, pushes to main, doctl
// deploys) without a release batch Rigo approved for this chat, marking an item Done, approving a
// batch, `git push --force` and destructive git. classify/guardDecision are pure.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const RELEASE_SCRIPTS = new Map([
  ["deploy-hub.sh", "deploying the hub"],
  ["build-server.sh", "releasing the fleet's server build"],
  ["update-machines.sh", "updating every fleet machine"],
]);
// #68: after a batch deploys, the dev thread may reinstall or roll back the client for an hour.
export const REINSTALL_WINDOW_MS = 60 * 60_000;
const DEPLOY_BRANCH = /(^|:|\/)(main|master)$/;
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

/** The git subcommand and its arguments, past global options like `-C <dir>`. */
function gitCommand(rest) {
  let index = 0;
  while (index < rest.length && rest[index].startsWith("-"))
    index += ["-C", "-c", "--git-dir", "--work-tree"].includes(rest[index]) ? 2 : 1;
  return { sub: rest[index] ?? "", args: rest.slice(index + 1) };
}

function gitFindings(rest) {
  const { sub, args } = gitCommand(rest);
  const destroys = (what) => [{ rule: "destructive", what, block: true }];
  if (sub === "push") {
    if (args.some((word) => isForceFlag(word) || /^\+[^\s]/.test(word)))
      return [{ rule: "force-push", what: "git push --force", block: true }];
    if (args.some((word) => /(^|:|\/)fleet\/main$/.test(word)))
      return [{ rule: "release", what: "pushing fleet/main (the machines' release)" }];
    if (args.slice(1).some((word) => DEPLOY_BRANCH.test(word)))
      return [{ rule: "release", what: "pushing to main (an app deploys on push)" }];
    return [];
  }
  if (sub === "clean" && !args.some((w) => w === "-n" || w === "--dry-run" || /^-[a-z]*n/.test(w)))
    return destroys("git clean");
  if ((sub === "checkout" || sub === "restore") && args.includes("."))
    return destroys(`git ${sub} .`);
  if (
    sub === "branch" &&
    (args.includes("-D") ||
      (args.some((w) => w === "-d" || w === "--delete") && args.some(isForceFlag)))
  )
    return destroys("git branch -D");
  return [];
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
      findings.push(...gitFindings(rest));
      continue;
    }
    if (base === "gh") {
      if (rest[0] === "pr" && rest[1] === "merge")
        findings.push({ rule: "release", what: "merging a pull request (gh pr merge)" });
      continue;
    }
    if (base === "doctl") {
      if (rest[0] === "apps" && ["create-deployment", "update", "create"].includes(rest[1]))
        findings.push({ rule: "release", what: `a DigitalOcean deploy (doctl apps ${rest[1]})` });
      continue;
    }
    if (base === "install-client.sh") {
      // Reading what a machine runs, or refreshing skills and hooks, changes no app.
      if (!rest.some((w) => ["--check", "--skills-only", "-h", "--help"].includes(w)))
        findings.push({ rule: "reinstall", what: "reinstalling the fleet client" });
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
  destructive:
    "Blocked: this throws away work (git clean, git checkout -- ., git restore ., git branch -D). Commit or stash it with a unique tag instead; if it really must go, ask Rigo.",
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

/** #68: a batch of this chat deployed (or failed and was rolled back) within the last hour. */
export function recentlyDeployed(view, nowMs) {
  return (view?.deploys ?? []).some(
    (deploy) =>
      deploy.batch &&
      (deploy.status === "done" || deploy.status === "failed") &&
      nowMs - Date.parse(deploy.finishedAt ?? "") <= REINSTALL_WINDOW_MS,
  );
}

/**
 * Whether a gated finding may run, from the calling chat's Work Items view (null: the hub
 * couldn't be asked). A batch counts only when it is this chat's: another chat's id is refused.
 */
export function findingCleared(finding, view, nowMs) {
  if (!view) return undefined;
  if (finding.rule === "reinstall")
    return batchCleared(view) !== null || recentlyDeployed(view, nowMs);
  return batchCleared(view, finding.batch) !== null;
}

const GATED = new Set(["release", "reinstall"]);

/**
 * The hook's answer: null to let the command run, or the reason it's blocked. `cleared` says
 * whether a gated finding may run: true, false, undefined (the hub couldn't be asked), or a
 * function of the finding giving one of those.
 */
export function guardDecision(findings, cleared) {
  const blocked = findings.find((finding) => finding.block);
  if (blocked) return REASONS[blocked.rule];
  const answer = (finding) => (typeof cleared === "function" ? cleared(finding) : cleared);
  const stopped = findings.find((finding) => GATED.has(finding.rule) && answer(finding) !== true);
  if (!stopped) return null;
  if (answer(stopped) === undefined)
    return `Blocked: ${stopped.what} needs a release batch Rigo approved, and the hub couldn't be reached to check. Wait for the hub to come back; only Rigo can override (it's logged), so tell him what's waiting.`;
  if (stopped.rule === "reinstall")
    return "Blocked: reinstalling or rolling back the fleet client is allowed only while this chat has an approved release batch, or within an hour after one deploys. `fleet/install-client.sh --check` and `--skills-only` always run.";
  return `Blocked: ${stopped.what} needs Rigo's approval, and this chat has no release batch he approved. Releases go out in batches: run \`node ~/.claude/skills/dev-desk/desk.mjs items release propose --items <n,n> "<summary>"\`, tell Rigo it's waiting on the Deploys view, and deploy only after he approves (items deploy start, then the script with --batch <id>). A batch belongs to the dev thread that proposed it; a helper never deploys.`;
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

/** The calling chat's Work Items view (its batches and deploys), or null if the hub can't be asked. */
async function chatView() {
  const hub = hubUrl();
  const chat = process.env.T3CODE_THREAD_ID;
  if (!chat) return { batches: [], deploys: [] };
  if (!hub) return null;
  try {
    const answer = await getJson(`${hub}/fleet/workitems/${encodeURIComponent(chat)}`);
    return answer.status === 200 ? answer.body : null;
  } catch {
    return null;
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
  const gated =
    !findings.some((finding) => finding.block) && findings.some((f) => GATED.has(f.rule));
  const view = gated ? await chatView() : null;
  const reason = guardDecision(findings, (finding) => findingCleared(finding, view, Date.now()));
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
