#!/usr/bin/env node
// The release guard (#65, #68): a Claude PreToolUse hook on Bash (installed by install-client.sh).
// Blocks releases (fleet scripts, `items deploy start`, `gh pr merge`, pushes to main, doctl
// deploys) without a release batch Rigo approved for this chat, marking an item Done, approving a
// batch, `git push --force` and destructive git. classify/guardDecision are pure.
import * as NodeChildProcess from "node:child_process";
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
const PREFIXES = new Set([
  "sudo",
  "bash",
  "sh",
  "zsh",
  "dash",
  "exec",
  "env",
  "time",
  "nohup",
  "command",
]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Programs that send a request to the hub (curl, a desk command, a script calling fetch).
const SENDERS = new Set(["curl", "wget", "http", "https", "xh"]);
// The machine's hub key: named as a path, or inside a script an interpreter runs.
const MACHINE_KEY = /t3-fleet\/machine-key(?![\w-])|\$\{?T3_FLEET_MACHINE_KEY_FILE\b/;
const INTERPRETER = /^(node|deno|bun|python[\d.]*|perl|ruby)$/;
const KEY_HARMLESS = new Set(["echo", "printf", "ls", "stat", "test", "[", "git"]);
// Database clients whose script (the whole line, heredocs too) is checked for data loss.
const DB_CLIENTS = new Set(["psql", "mongosh", "mongo"]);
// Variables whose values are secrets. Their names and lengths may still be shown.
const SECRET_NAME = /(TOKEN|KEY|SECRET)$/i;
const SECRET_REF = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
// Programs that print what they're given onto the transcript.
const PRINTERS = new Set(["echo", "printf", "print", "cat", "base64", "xxd", "od", "tee"]);
const ENV_VALUE_FLAGS = new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]);
// The whole environment from inside a script: process.env or os.environ, not one value or its names.
const SCRIPT_ENV_DUMP =
  /(?<!Object\.keys\(|\.\.\.)\bprocess\.env\b(?!\s*(\.|\[|\?\.))|\bos\.environ\b(?!\s*(\[|\.get\b|\.keys\b))/;
// doctl subcommands that make or remove an environment (an app or a database).
const ENVIRONMENT_OPS = [
  [["apps", "create"], "making an app"],
  [["apps", "delete"], "removing an app"],
  [["databases", "create"], "making a database cluster"],
  [["databases", "delete"], "removing a database cluster"],
  [["databases", "fork"], "forking a database cluster"],
  [["databases", "db", "create"], "making a database"],
  [["databases", "db", "delete"], "removing a database"],
  [["databases", "pool", "create"], "making a connection pool"],
  [["databases", "pool", "delete"], "removing a connection pool"],
  [["databases", "replica", "create"], "making a database replica"],
  [["databases", "replica", "delete"], "removing a database replica"],
];

/**
 * What in a database script loses data: a drop, a truncate, a delete or update with no
 * WHERE, a column dropped or renamed, a Mongo drop or empty-filter delete. Null when none.
 */
export function dataLoss(script) {
  const text = String(script ?? "");
  if (/\.(dropDatabase|drop)\s*\(/.test(text)) return "dropping a Mongo collection or database";
  if (/\.(deleteMany|remove)\s*\(\s*\{\s*\}\s*\)/.test(text))
    return "deleting every document in a collection";
  for (const statement of text.split(";")) {
    if (/\bdrop\s+(table|schema|database|view|materialized\s+view|index|owned)\b/i.test(statement))
      return "dropping a table, schema or database";
    if (/\btruncate\b/i.test(statement)) return "emptying a table (truncate)";
    if (/\balter\s+table\b[\s\S]*\b(drop|rename)\b/i.test(statement))
      return "dropping or renaming a column";
    const unbounded = !/\bwhere\b/i.test(statement);
    if (unbounded && /\bdelete\s+from\b/i.test(statement)) return "deleting every row of a table";
    if (unbounded && /\bupdate\s+[\w."]+\s+set\b/i.test(statement))
      return "rewriting every row of a table";
  }
  return null;
}

/**
 * A command substitution starting at `at` ($(...) or `...`): its body and where it ends, or null.
 * Quotes inside are skipped so a ")" in a string doesn't close it.
 */
function substitution(text, at) {
  if (text[at] === "`") {
    let index = at + 1;
    while (index < text.length && text[index] !== "`") index += text[index] === "\\" ? 2 : 1;
    return { body: text.slice(at + 1, index), end: Math.min(index + 1, text.length) };
  }
  if (!text.startsWith("$(", at)) return null;
  let depth = 1;
  let index = at + 2;
  while (index < text.length && depth > 0) {
    const char = text[index];
    if (char === "\\") index += 2;
    else if (char === "'" || char === '"') {
      const close = text.indexOf(char, index + 1);
      index = close === -1 ? text.length : close + 1;
    } else {
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      index += 1;
    }
  }
  return { body: text.slice(at + 2, depth === 0 ? index - 1 : index), end: index };
}

/**
 * The commands a shell line runs, each as its words (#77). Quote-aware: text inside quotes stays
 * one word and its ; | && don't split it; heredoc bodies are data, not commands (an unquoted
 * heredoc's $(...) still runs, so those are kept); command substitutions are their own commands.
 * A heuristic lexer, not a full shell parser.
 */
export function segments(command, depth = 0) {
  const text = String(command ?? "");
  const out = [];
  let words = [];
  let word = "";
  let inWord = false;
  let heredocs = [];
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) out.push(words);
    words = [];
  };
  const substitute = (sub) => {
    if (depth < 8) out.push(...segments(sub.body, depth + 1));
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      if (text[index + 1] !== "\n") {
        word += text[index + 1] ?? "";
        inWord = true;
      }
      index += 2;
      continue;
    }
    if (char === "'") {
      const close = text.indexOf("'", index + 1);
      const stop = close === -1 ? text.length : close;
      word += text.slice(index + 1, stop);
      inWord = true;
      index = stop + 1;
      continue;
    }
    if (char === '"') {
      index += 1;
      inWord = true;
      while (index < text.length && text[index] !== '"') {
        if (text[index] === "\\" && index + 1 < text.length) {
          word += text[index + 1];
          index += 2;
          continue;
        }
        const sub = substitution(text, index);
        if (sub) {
          substitute(sub);
          word += text.slice(index, sub.end);
          index = sub.end;
          continue;
        }
        word += text[index];
        index += 1;
      }
      index += 1;
      continue;
    }
    const sub = substitution(text, index);
    if (sub) {
      substitute(sub);
      word += text.slice(index, sub.end);
      inWord = true;
      index = sub.end;
      continue;
    }
    if (char === "#" && !inWord) {
      while (index < text.length && text[index] !== "\n") index += 1;
      continue;
    }
    if (text.startsWith("<<<", index)) {
      word += "<<<";
      inWord = true;
      index += 3;
      continue;
    }
    if (text.startsWith("<<", index)) {
      endWord();
      index += text[index + 2] === "-" ? 3 : 2;
      while (text[index] === " " || text[index] === "\t") index += 1;
      let delimiter = "";
      let quoted = false;
      while (index < text.length && !/[\s;&|<>()]/.test(text[index])) {
        const at = text[index];
        if (at === "'" || at === '"') {
          quoted = true;
          const close = text.indexOf(at, index + 1);
          const stop = close === -1 ? text.length : close;
          delimiter += text.slice(index + 1, stop);
          index = stop + 1;
        } else if (at === "\\") {
          quoted = true;
          delimiter += text[index + 1] ?? "";
          index += 2;
        } else {
          delimiter += at;
          index += 1;
        }
      }
      if (delimiter) heredocs.push({ delimiter, quoted });
      continue;
    }
    if (char === "\n") {
      endSegment();
      index += 1;
      for (const heredoc of heredocs) {
        while (index < text.length) {
          const lineEnd = text.indexOf("\n", index);
          const stop = lineEnd === -1 ? text.length : lineEnd;
          const line = text.slice(index, stop);
          index = stop + 1;
          if (line.trim() === heredoc.delimiter) break;
          // An unquoted heredoc expands $(...) and `...`: those run.
          if (!heredoc.quoted)
            for (let at = 0; at < line.length; at += 1) {
              if (line[at] === "\\") {
                at += 1;
                continue;
              }
              const inner = substitution(line, at);
              if (inner) {
                substitute(inner);
                at = inner.end - 1;
              }
            }
        }
      }
      heredocs = [];
      continue;
    }
    if (
      char === "&" &&
      (text[index - 1] === ">" || text[index - 1] === "<" || text[index + 1] === ">")
    ) {
      word += char;
      inWord = true;
      index += 1;
      continue;
    }
    if (";&|()".includes(char)) {
      endSegment();
      index += 1;
      continue;
    }
    if (char === " " || char === "\t" || char === "\r") {
      endWord();
      index += 1;
      continue;
    }
    word += char;
    inWord = true;
    index += 1;
  }
  endSegment();
  return out;
}

/**
 * A reference in `word` to a secret variable's value (`$X_TOKEN`, `${X_KEY}`), not its length
 * (`${#X_KEY}`) or whether it is set (`${X_KEY:+set}`).
 */
const secretRef = (word) =>
  [...word.matchAll(SECRET_REF)].some((match) => {
    if (!SECRET_NAME.test(match[1]) || word[match.index + 1] === "#") return false;
    const after = word.slice(match.index + match[0].length);
    return !(word[match.index + 1] === "{" && /^:?\+/.test(after));
  });

/**
 * What in one command's words would print secret values into the transcript: a dump of
 * the whole environment (env, printenv, set, export -p, declare -p, /proc/<pid>/environ,
 * process.env) or a secret variable's value. Null when nothing is.
 */
export function secretExposure(words, depth = 0) {
  let index = 0;
  while (
    index < words.length &&
    (ENV_ASSIGN.test(words[index]) ||
      ["sudo", "doas", "command", "exec", "time", "nohup"].includes(words[index]) ||
      (index > 0 && words[index].startsWith("-")))
  )
    index += 1;
  const [first = "", ...rest] = words.slice(index);
  const base = NodePath.basename(first);
  const dump = "the whole environment";
  if (words.some((word) => /\/proc\/[^\s/]+\/environ\b/.test(word))) return dump;
  if (base === "env") {
    let at = 0;
    while (at < rest.length && (rest[at].startsWith("-") || ENV_ASSIGN.test(rest[at])))
      at += ENV_VALUE_FLAGS.has(rest[at]) ? 2 : 1;
    if (at >= rest.length) return dump;
    return depth < 4 ? secretExposure(rest.slice(at), depth + 1) : null;
  }
  // `doppler secrets` prints values and notes; only `--only-names` is safe.
  if (base === "doppler" && rest[0] === "secrets" && !rest.includes("--only-names"))
    return "Doppler's secret values";
  if (base === "doppler" && rest[0] === "run" && rest.includes("--"))
    return depth < 4 ? secretExposure(rest.slice(rest.indexOf("--") + 1), depth + 1) : null;
  const names = rest.filter((word) => !word.startsWith("-") && !word.startsWith("+"));
  const options = rest.filter((word) => word.startsWith("-")).join("");
  if (base === "printenv") {
    if (names.length === 0) return dump;
    if (names.some((name) => SECRET_NAME.test(name))) return "a secret variable's value";
    return null;
  }
  if (base === "set" && rest.length === 0) return dump;
  if (base === "export" && names.length === 0 && (rest.length === 0 || options.includes("p")))
    return dump;
  if (base === "declare" || base === "typeset") {
    if (/[fF]/.test(options)) return null;
    if (names.length === 0) return dump;
    if (options.includes("p") && names.some((name) => SECRET_NAME.test(name)))
      return "a secret variable's value";
    return null;
  }
  if (INTERPRETER.test(base) && rest.some((word) => SCRIPT_ENV_DUMP.test(word))) return dump;
  if (PRINTERS.has(base) && rest.some(secretRef)) return "a secret variable's value";
  return null;
}

/**
 * The words from the program on: leading env assignments and wrappers (sudo, bash…) skipped.
 * `sh -c "<script>"` (and bash/zsh/dash, `eval`) gives `inner`, the script it runs.
 */
function program(words) {
  let index = 0;
  const env = {};
  while (index < words.length) {
    const word = words[index];
    if (ENV_ASSIGN.test(word)) {
      const [name, ...rest] = word.split("=");
      env[name] = rest.join("=");
    } else if (word === "eval") {
      return { env, words: [], inner: words.slice(index + 1).join(" ") };
    } else if (SHELLS.has(NodePath.basename(word))) {
      let at = index + 1;
      let runs = false;
      while (at < words.length && words[at].startsWith("-")) {
        if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[at])) runs = true;
        at += 1;
      }
      if (runs) return { env, words: [], inner: words[at] ?? "" };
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
    const fleetMain = args.find((word) => /(^|:|\/)fleet\/main$/.test(word));
    if (fleetMain)
      return [
        {
          rule: "release",
          what: "pushing fleet/main (the machines' release)",
          // #84: what is pushed there (`<src>:fleet/main`), so a release helper may push only
          // its batch's release branch or commit.
          source: fleetMain.includes(":") ? fleetMain.slice(0, fleetMain.lastIndexOf(":")) : null,
        },
      ];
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
export function classify(command, depth = 0) {
  const findings = [];
  const text = String(command ?? "");
  let dir; // a `cd <dir>` earlier in the line: where a later `gh pr merge` runs
  let sends = false;
  let database = false;
  for (const segment of segments(text)) {
    const exposes = secretExposure(segment);
    if (exposes) findings.push({ rule: "secrets", what: `printing ${exposes}` });
    const { env, words, inner } = program(segment);
    if (inner !== undefined) {
      if (depth < 8) findings.push(...classify(inner, depth + 1));
      continue;
    }
    const [first = "", ...rest] = words;
    const base = NodePath.basename(first);
    if (
      SENDERS.has(base) ||
      words.some((word) => /(^|\/)desk\.mjs$/.test(word)) ||
      (/^(node|deno|bun)$/.test(base) && words.some((word) => /\bfetch\b/.test(word)))
    )
      sends = true;
    if (
      !KEY_HARMLESS.has(base) &&
      words.some((word) => MACHINE_KEY.test(word) && (!/\s/.test(word) || INTERPRETER.test(base)))
    )
      findings.push({ rule: "spoke", what: "reading this machine's hub key", block: true });
    const flagValue = (name) => {
      const at = rest.indexOf(name);
      return at === -1 ? undefined : rest[at + 1];
    };
    const named = flagValue("--batch") ?? env.T3_RELEASE_BATCH;
    if (base === "cd") {
      const target = rest.find((word) => !word.startsWith("-")) ?? "~";
      dir = target.startsWith("/") || target.startsWith("~") || !dir ? target : `${dir}/${target}`;
      continue;
    }
    if (base === "git") {
      findings.push(...gitFindings(rest));
      continue;
    }
    if (base === "gh") {
      if (rest[0] === "pr" && rest[1] === "merge")
        findings.push({
          rule: "release",
          what: "merging a pull request (gh pr merge)",
          merge: mergeTarget(rest.slice(2), dir),
        });
      continue;
    }
    if (DB_CLIENTS.has(base)) database = true;
    if (
      base === "pg_restore" &&
      rest.some((w) => w === "--clean" || /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w))
    )
      findings.push(dataFinding("dropping objects before a restore (pg_restore --clean)", text));
    if (
      words.includes("prisma") &&
      ((words.includes("migrate") && words.includes("reset")) ||
        words.some((w) => w === "--force-reset" || w === "--accept-data-loss"))
    )
      findings.push(dataFinding("resetting a database or accepting data loss (prisma)", text));
    if (base === "doctl") {
      const op = ENVIRONMENT_OPS.find(([path]) => path.every((word, at) => rest[at] === word));
      if (op) findings.push({ rule: "environment", what: `${op[1]} (doctl ${op[0].join(" ")})` });
      // Removing one loses its data: even the developer agent removes only its sandbox.
      if (op?.[1].startsWith("removing"))
        findings.push(dataFinding(`${op[1]} (doctl ${op[0].join(" ")})`, text));
      if (rest[0] === "apps" && ["create-deployment", "update", "create"].includes(rest[1]))
        findings.push({
          rule: "release",
          what: `a DigitalOcean deploy (doctl apps ${rest[1]})`,
          sandbox: rest.some((word) => /sandbox/i.test(word)),
        });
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
  const loses = database ? dataLoss(text) : null;
  if (loses) findings.push(dataFinding(loses, text));
  // Only a line that sends a request (curl, desk.mjs, fetch) can approve a batch or ask the
  // machines to update; the whole text is checked then, since the body may be piped or a heredoc.
  if (sends && /release-(approve|decline|leave-out|put-back)/.test(text))
    findings.push({ rule: "approve", what: "approving or declining a release batch", block: true });
  // What Rigo typed or answered is his T3 server's to say, under the machine's key.
  if (sends && /\/fleet\/spoke\b/.test(text))
    findings.push({ rule: "spoke", what: "speaking for Rigo to the hub", block: true });
  if (sends && /\/fleet\/updates\/request\b/.test(text))
    findings.push({ rule: "release", what: "asking every fleet machine to update" });
  return findings;
}

/** A data-loss finding; `sandbox` when the command names a sandbox database. */
const dataFinding = (what, text) => ({ rule: "data", what, sandbox: /sandbox/i.test(text) });

const GH_MERGE_VALUE_FLAGS = new Set([
  "-t",
  "--subject",
  "-b",
  "--body",
  "-F",
  "--body-file",
  "-A",
  "--author-email",
  "--match-head-commit",
]);

/** #79: which repo a `gh pr merge` acts on: `-R owner/name`, a PR URL, or the directory it runs in. */
export function mergeTarget(args, dir) {
  let repo;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === "-R" || word === "--repo") repo = args[++index];
    else if (word.startsWith("--repo=")) repo = word.slice("--repo=".length);
    else if (GH_MERGE_VALUE_FLAGS.has(word)) index += 1;
    else if (!word.startsWith("-")) {
      const url = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+/.exec(word);
      if (url) repo = url[1];
    }
  }
  if (repo) repo = repo.replace(/^(https?:\/\/)?github\.com\//, "").replace(/\.git$/, "");
  return repo ? { repo } : { dir };
}

/** Whether a DigitalOcean app spec deploys its branch on every push. */
export const appDeploysOnPush = (yaml) =>
  /^\s*deploy_on_push:\s*["']?true\b/m.test(String(yaml ?? ""));

/**
 * #79: whether merging into this repo's default branch deploys something: the fleet repo itself
 * (its release scripts), or a DigitalOcean app spec with deploy_on_push. `spec` is what was found:
 * { fleet: boolean, appSpecs: string[] }, or null when the repo couldn't be read.
 */
export function mergeDeploys(spec) {
  if (!spec) return undefined;
  return spec.fleet || spec.appSpecs.some(appDeploysOnPush);
}

const run = (file, args) =>
  NodeChildProcess.spawnSync(file, args, { encoding: "utf8", timeout: 6_000 });

/** What a repo deploys on merge, read from GitHub (`owner/name`), or null if it can't be read. */
function remoteSpec(repo) {
  const read = (path) => {
    const answer = run("gh", ["api", `repos/${repo}/contents/${path}`, "--jq", ".content"]);
    if (answer.status === 0)
      return Buffer.from(answer.stdout.replace(/\s/g, ""), "base64").toString("utf8");
    if (/HTTP 404|Not Found/i.test(`${answer.stderr}${answer.stdout}`)) return null;
    throw new Error(`gh api ${path} failed`);
  };
  try {
    if (read("fleet/deploy-hub.sh") !== null) return { fleet: true, appSpecs: [] };
    const appSpec = read(".do/app.yaml");
    return { fleet: false, appSpecs: appSpec === null ? [] : [appSpec] };
  } catch {
    return null;
  }
}

/** What the checkout at `dir` deploys on merge, or null when it isn't a git checkout. */
function localSpec(dir) {
  const top = run("git", ["-C", dir, "rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return null;
  const root = top.stdout.trim();
  if (NodeFS.existsSync(NodePath.join(root, "fleet", "deploy-hub.sh")))
    return { fleet: true, appSpecs: [] };
  const appSpecs = [];
  const doDir = NodePath.join(root, ".do");
  try {
    for (const name of NodeFS.readdirSync(doDir))
      if (/\.ya?ml$/.test(name))
        appSpecs.push(NodeFS.readFileSync(NodePath.join(doDir, name), "utf8"));
  } catch {
    // no .do folder in this checkout
  }
  // The default branch's spec counts too, when this checkout is on another branch.
  const shown = run("git", ["-C", root, "show", "origin/HEAD:.do/app.yaml"]);
  if (shown.status === 0) appSpecs.push(shown.stdout);
  return { fleet: false, appSpecs };
}

const expandHome = (path) => path.replace(/^~(?=$|\/)/, NodeOS.homedir());

/** #79: true / false, or undefined when it couldn't be told, for a `gh pr merge` target. */
export function resolveMergeDeploys(merge, cwd) {
  if (merge?.repo) return mergeDeploys(remoteSpec(merge.repo));
  const dir = NodePath.resolve(cwd || process.cwd(), expandHome(merge?.dir ?? "."));
  return mergeDeploys(localSpec(dir));
}

/** #79: records whether a merge deploys, and says so in the reason if it's stopped. */
export function describeMerge(finding, deploys) {
  finding.deploys = deploys;
  if (deploys === true)
    finding.what = "merging a pull request into a repo that deploys on merge (gh pr merge)";
  if (deploys === undefined)
    finding.what =
      "merging a pull request (gh pr merge; couldn't tell whether this repo deploys on merge)";
  return finding;
}

const REASONS = {
  "force-push":
    "Blocked: git push --force is never allowed for agents. Pull (or rebase onto) the remote, then push normally; if the history really must be rewritten, ask Rigo.",
  "mark-done":
    "Blocked: agents never mark a Work Item Done. Stop at test (items status <#n> test) with test cards; the hub marks it Done once it passed and its release is live. Don't ask Rigo to mark it Done.",
  destructive:
    "Blocked: this throws away work (git clean, git checkout -- ., git restore ., git branch -D). Commit or stash it with a unique tag instead; if it really must go, ask Rigo.",
  spoke:
    "Blocked: only Rigo's own T3 window tells the hub what he typed or answered, and the machine's key isn't for agents to read or use. Ask on his Needs you list; he presses the button or types it himself.",
  approve:
    "Blocked: only Rigo approves or declines a release batch, on the hub's Deploys view. Propose it (items release propose) and tell him it's waiting; with the rolling release, passed items are already on it and he presses Deploy. A release of only plumbing items the auditor confirmed is approved by the hub itself (#209): it wakes you.",
};

/** The approved release batch this chat can deploy under, from its Work Items (GET view). */
export function batchCleared(view, batchId) {
  const running = (view?.deploys ?? []).find((deploy) => deploy.status === "running");
  return (
    (view?.batches ?? []).find(
      (batch) =>
        batch.status === "approved" &&
        (!batchId ||
          batch.id === batchId ||
          String(batch.number) === String(batchId).replace(/^#/, "")) &&
        // Two releases never run at once: while one runs, only its own batch is cleared.
        (running ? batch.deploy === running.id : !batch.deploy),
    ) ?? null
  );
}

/**
 * #84: the batch this chat may release as a release helper: one its dev thread handed it (the
 * hub's `releaseHandoffs`), still usable, and named by the command. A release script or deploy
 * start must name the batch (`--batch <id>`); a fleet/main push must push the batch's release
 * branch or commit. Anything else (no batch, another batch) is refused.
 */
export function handedCleared(view, finding) {
  const handoffs = (view?.releaseHandoffs ?? []).filter((handoff) => handoff.usable);
  if (handoffs.length === 0) return null;
  if (finding?.source !== undefined) {
    const source = String(finding.source ?? "").replace(/^refs\/heads\//, "");
    if (!source) return null;
    return (
      handoffs.find(
        (handoff) =>
          handoff.release &&
          (source === handoff.release.branch ||
            (/^[0-9a-f]{7,40}$/.test(source) && handoff.release.commit.startsWith(source))),
      ) ?? null
    );
  }
  const named = String(finding?.batch ?? "").replace(/^#/, "");
  if (!named) return null;
  return (
    handoffs.find((handoff) => handoff.id === named || String(handoff.number) === named) ?? null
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
  // #79: a merge into a repo whose merges deploy nothing needs no batch.
  if (finding.merge && finding.deploys === false) return true;
  if (!view) return undefined;
  if (ROLE_RULES.has(finding.rule)) return roleCleared(finding, view);
  if (finding.rule === "secrets") return false;
  // The developer agent's own sandbox app (named in the command) needs no release batch.
  if (
    finding.rule === "release" &&
    finding.sandbox === true &&
    view.agentMode === "developer" &&
    view.hubFlags?.sandboxApps
  )
    return true;
  if (finding.rule === "reinstall")
    return batchCleared(view) !== null || recentlyDeployed(view, nowMs);
  // #84: or the batch named is one a dev thread handed this chat as its release helper.
  return batchCleared(view, finding.batch) !== null || handedCleared(view, finding) !== null;
}

/**
 * Whether this chat's role allows an environment or data-loss finding. Only the developer agent (or its helper) may: any environment
 * change, and data loss only in a sandbox the command names.
 */
export function roleCleared(finding, view) {
  if (view.agentMode !== "developer") return false;
  return finding.rule === "environment" || finding.sandbox === true;
}

const ROLE_RULES = new Set(["environment", "data"]);
const GATED = new Set(["release", "reinstall", "secrets", ...ROLE_RULES]);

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
  // Unreachable hub: blocked too, since a printed key can't be taken back.
  if (stopped.rule === "secrets")
    return `Blocked: ${stopped.what} would put keys into this chat's transcript, where they are saved (#212). Show names and lengths instead: \`compgen -e\` lists the variable names, \`echo \${#NAME}\` gives a length, \`printenv NAME\` prints one value whose name doesn't end in TOKEN, KEY or SECRET, and \`secrets_check.py check\` checks Doppler. Use a secret by passing it straight to the command that needs it, never by printing it.`;
  if (ROLE_RULES.has(stopped.rule)) {
    if (answer(stopped) === undefined)
      return `Blocked: ${stopped.what} is checked against your agent's role (#211), and the hub couldn't be reached to check. Wait for the hub to come back.`;
    if (stopped.rule === "environment")
      return `Blocked: ${stopped.what}. Making or removing an environment is the developer agent's job, for its repo's one sandbox (#211). The front-end agent works on production data and the maintenance agent proves its changes in CI; neither adds environments. If this repo needs one, ask Rigo on the item: it costs money.`;
    return `Blocked: ${stopped.what}. Production data only ever changes additively (#211): no drops, truncates, or deletes and updates without a WHERE, and every migration goes through db-change-reviewer. Only the developer agent runs this, and only against its repo's sandbox, named in the command (its sandbox database or connection string). Otherwise ask Rigo on the item.`;
  }
  if (answer(stopped) === undefined)
    return `Blocked: ${stopped.what} needs a release batch Rigo approved, and the hub couldn't be reached to check. Wait for the hub to come back; only Rigo can override (it's logged), so tell him what's waiting.`;
  if (stopped.rule === "reinstall")
    return "Blocked: reinstalling or rolling back the fleet client is allowed only while this chat has an approved release batch, or within an hour after one deploys. `fleet/install-client.sh --check` and `--skills-only` always run.";
  return `Blocked: ${stopped.what} needs Rigo's approval, and this chat has no release batch he approved. Releases go out in batches: run \`node ~/.claude/skills/dev-desk/desk.mjs items release propose --items <n,n> "<summary>"\`, tell Rigo it's waiting on the Deploys view, and deploy only after he approves (items deploy start, then the script with --batch <id>). With the rolling release (items release show prints Next: Release <#>) there is nothing to propose: passed items join by themselves and it ships when he presses Deploy. A batch belongs to the dev thread that proposed it; a helper deploys only the batch its dev thread handed it (items release hand), naming it with --batch <id>.`;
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
    // A chat whose items moved away holds none of their releases: the new chat does.
    if (answer.status === 200 && answer.body?.notice) return { batches: [], deploys: [] };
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
  const blocked = findings.some((finding) => finding.block);
  if (!blocked)
    for (const finding of findings)
      if (finding.merge) describeMerge(finding, resolveMergeDeploys(finding.merge, event.cwd));
  const gated =
    !blocked && findings.some((f) => GATED.has(f.rule) && !(f.merge && f.deploys === false));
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
